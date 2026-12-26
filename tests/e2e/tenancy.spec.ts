// =============================================================
// Multi-tenancy: workspace creation, switching, cross-tenant
// isolation, privacy-first super-admin, suspension, admin
// boundaries, join policies, group-invite auto-join, and
// per-tenant .ics calendar feed isolation/revocation.
// =============================================================

import type { Page } from "@playwright/test";
import {
  PASSWORD,
  WORKER_ORIGIN,
  dbQuery,
  expect,
  getGroupId,
  getId,
  login,
  resetDb,
  test,
  unique,
  userId,
} from "./helpers";

const BIO_PROJECT = "Protein Folding Benchmark";
const BIO_TASK = "Run pLDDT calibration scripts";
const BIO_SUB = "AlphaFold Variant Analysis";
const DEFAULT_TASK = "Train centralised CNN baseline";

test.beforeEach(async () => {
  await resetDb();
});

const toast = (page: Page, kind: "success" | "error") => page.locator(`[data-toast="${kind}"]`);

async function registerAndVerify(page: Page, email: string, password = "longpass123") {
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Join Tester");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
  await dbQuery("update users set email_verified_at = ? where email = ?", [Math.floor(Date.now() / 1000), email]);
}

test.describe("workspace creation and switching", () => {
  test("self-serve /workspaces/new validates slugs and makes the creator admin", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/workspaces/new");

    // Invalid slug
    await page.getByLabel("Workspace name").fill("Bad Slug Lab");
    await page.getByLabel("Workspace URL").fill("Bad_Slug!");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByText("Use 3–50 lowercase letters, numbers, or single hyphens")).toBeVisible();

    // Reserved slug
    await page.getByLabel("Workspace URL").fill("admin");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByText(/reserved/i)).toBeVisible();

    // Duplicate slug
    await page.getByLabel("Workspace URL").fill("bio-lab");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByText(/already taken|already in use|already exists/i)).toBeVisible();

    // Valid creation
    const slug = unique("quantum").replace(/[^a-z0-9-]/g, "").slice(0, 40);
    await page.getByLabel("Workspace name").fill("Quantum Computing Lab");
    await page.getByLabel("Workspace URL").fill(slug);
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page).toHaveURL(new RegExp(`/t/${slug}/dashboard$`));
    await expect(page.getByTestId("lab-name").first()).toHaveText("Quantum Computing Lab");

    // Creator is admin in the new workspace
    const [m] = await dbQuery(
      "select tm.role from tenant_memberships tm join tenants t on t.id = tm.tenant_id where t.slug = ? and tm.user_id = ?",
      [slug, userId("admin")],
    );
    expect(m.role).toBe("admin");

    // WorkspaceSwitcher sets last-tenant cookie
    await expect.poll(async () => {
      const cookies = await page.context().cookies();
      return cookies.find((c) => c.name === "last-tenant")?.value;
    }).toBe(slug);
  });

  test("dual@lab.test switches between workspaces with different roles, accents, and last-tenant memory", async ({ page }) => {
    await login(page, "dual@lab.test"); // lands on /workspaces
    await expect(page).toHaveURL(/\/workspaces$/);
    await expect(page.getByRole("heading", { name: "ResearchHub" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "BioAI Lab" })).toBeVisible();

    // Open default (Researcher, accent-indigo)
    await page.locator('a[href="/t/default/dashboard"]').click();
    await expect(page).toHaveURL(/\/t\/default\/dashboard$/);
    await expect(page.locator("html")).toHaveClass(/accent-indigo/);
    await expect(page.locator("aside").getByRole("link", { name: /My account/ }).getByText("researcher")).toBeVisible();

    // Switch to bio-lab via sidebar switcher (Supervisor, accent-emerald)
    await page.locator("details summary", { hasText: "Workspace: ResearchHub" }).click();
    await page.locator('aside a[href="/t/bio-lab/dashboard"]').click();
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);
    await expect(page.locator("html")).toHaveClass(/accent-emerald/);
    await expect(page.locator("aside").getByRole("link", { name: /My account/ }).getByText("supervisor")).toBeVisible();

    // Wait for last-tenant cookie update, then "/" redirects back to bio-lab
    await expect.poll(async () => {
      const cookies = await page.context().cookies();
      return cookies.find((c) => c.name === "last-tenant")?.value;
    }).toBe("bio-lab");
    await page.goto("/");
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);
  });
});

test.describe("cross-tenant isolation and privacy-first super-admin", () => {
  test("super-admin cannot access bio-lab tenant pages or APIs without membership", async ({ page }) => {
    const [bioVersion] = await dbQuery("select id from manuscript_versions where file_name = 'bio-alphafold-v1.pdf'");
    const bioProjectId = await getId("projects", "title", BIO_PROJECT);
    const bioTaskId = await getId("tasks", "title", BIO_TASK);
    const bioSubId = await getId("submissions", "title", BIO_SUB);

    await login(page, "admin@lab.test");
    // Privacy-first: even Platform Super-Admin is forbidden from bio-lab pages
    await page.goto("/t/bio-lab/dashboard");
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(page.getByRole("heading", { name: "No access" })).toBeVisible();

    // APIs under /api/t/bio-lab/* return 403
    for (const url of [
      "/api/t/bio-lab/search?q=Protein",
      "/api/t/bio-lab/live?scopes=notifications",
      "/api/t/bio-lab/reports/all/tasks",
      `/api/t/bio-lab/files/${bioVersion.id}`,
    ]) {
      expect((await page.request.get(url)).status(), url).toBe(403);
    }

    // Probing bio-lab IDs under /t/default/* shows 404 (not-found page may stream with HTTP 200)
    await page.goto(`/t/default/projects/${bioProjectId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    await page.goto(`/t/default/tasks/${bioTaskId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    await page.goto(`/t/default/submissions/${bioSubId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    expect((await page.request.get(`/api/t/default/files/${bioVersion.id}`)).status()).toBe(404);
    const searchJson = await (await page.request.get("/api/t/default/search?q=AlphaFold")).json();
    expect(searchJson.results).toEqual([]);
  });

  test("dual member cannot open bio-lab IDs under /t/default/*", async ({ page }) => {
    const bioProjectId = await getId("projects", "title", BIO_PROJECT);
    const bioTaskId = await getId("tasks", "title", BIO_TASK);
    const bioSubId = await getId("submissions", "title", BIO_SUB);

    await login(page, "dual@lab.test");
    await page.goto(`/t/default/projects/${bioProjectId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    await page.goto(`/t/default/tasks/${bioTaskId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    await page.goto(`/t/default/submissions/${bioSubId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();

    // Same IDs open cleanly under /t/bio-lab/*
    expect((await page.goto(`/t/bio-lab/projects/${bioProjectId}`))!.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: BIO_PROJECT })).toBeVisible();
  });

  test("bio-admin cannot open /platform or /t/default/dashboard", async ({ page }) => {
    await login(page, "bio-admin@bio.test");
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);

    await page.goto("/platform");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto("/platform/users");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto("/t/default/dashboard");
    await expect(page).toHaveURL(/\/forbidden$/);
  });
});

test.describe("platform super-admin and tenant-admin boundaries", () => {
  test("suspending bio-lab blocks pages, APIs, and joins until reactivated", async ({ page, browser }) => {
    await login(page, "admin@lab.test");
    await page.goto("/platform/tenants");
    const row = page.getByRole("row", { name: /BioAI Lab/ });
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Suspend" }).click();
    await expect(row.getByText("suspended")).toBeVisible();

    // bio-res is redirected to /t/bio-lab/suspended and APIs return 403
    const bioCtx = await browser.newContext({ baseURL: WORKER_ORIGIN });
    const bioPage = await bioCtx.newPage();
    await bioPage.goto("/login");
    await bioPage.getByLabel("Email").fill("bio-res@bio.test");
    await bioPage.getByLabel("Password").fill(PASSWORD);
    await bioPage.getByRole("button", { name: "Log in" }).click();
    await bioPage.waitForURL((u) => u.pathname !== "/login");
    await bioPage.goto("/t/bio-lab/dashboard");
    await expect(bioPage).toHaveURL(/\/t\/bio-lab\/suspended$/);
    await expect(bioPage.getByRole("heading", { name: "BioAI Lab is suspended" })).toBeVisible();
    expect((await bioPage.request.get("/api/t/bio-lab/search?q=Protein")).status()).toBe(403);

    // /join/bio-lab refuses new joins while suspended
    await bioPage.goto("/join/bio-lab");
    await expect(bioPage.getByText(/currently suspended/i)).toBeVisible();

    // Reactivate restores access
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Reactivate" }).click();
    await expect(row.getByText("active")).toBeVisible();

    await bioPage.goto("/t/bio-lab/dashboard");
    await expect(bioPage).toHaveURL(/\/t\/bio-lab\/dashboard$/);
    expect((await bioPage.request.get("/api/t/bio-lab/search?q=Protein")).status()).toBe(200);
    await bioCtx.close();
  });

  test("bio-admin manages workspace members without global account controls or self-removal", async ({ page }) => {
    await login(page, "bio-admin@bio.test");
    await page.goto("/t/bio-lab/admin/users");

    // No global password reset / 2FA reset / mark verified controls
    await expect(page.getByRole("button", { name: "Reset password" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Reset 2FA|Reset two-step/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Mark verified" })).toHaveCount(0);

    // Cannot demote/disable/remove self (last admin)
    const selfRow = page.getByRole("row", { name: /Bio Admin/ });
    await expect(selfRow.getByText("(you)")).toBeVisible();
    await expect(selfRow.getByRole("button", { name: "Disable" })).toHaveCount(0);
    await expect(selfRow.getByRole("button", { name: "Remove" })).toHaveCount(0);

    // Invite a member
    const invitee = `${unique("colleague")}@bio.test`;
    await page.getByLabel("Invite by email").fill(invitee);
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(toast(page, "success")).toBeVisible();
    await expect(page.getByText(invitee, { exact: true })).toBeVisible();

    // Change role
    const resRow = page.getByRole("row", { name: /Nadia Chowdhury/ });
    await resRow.getByLabel("Role for Nadia Chowdhury").selectOption("supervisor");
    await resRow.getByRole("button", { name: "Save" }).click();
    await expect(toast(page, "success")).toBeVisible();
    const [m] = await dbQuery(
      "select role from tenant_memberships where tenant_id = 'tenant-bio-lab' and user_id = ?",
      [userId("bio-res")],
    );
    expect(m.role).toBe("supervisor");

    // Per-tenant disable & re-enable
    page.once("dialog", (d) => d.accept());
    await resRow.getByRole("button", { name: "Disable" }).click();
    await expect(resRow.getByText("Disabled", { exact: true })).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await resRow.getByRole("button", { name: "Enable" }).click();
    await expect(resRow.getByText("Disabled", { exact: true })).toHaveCount(0);
  });
});

test.describe("join policies and group-invite auto-join", () => {
  test("/join/default is open and /join/bio-lab enforces domains unless invited to a group", async ({ page }) => {
    // 1. Open join on default + blocked on bio-lab (non-bio.test)
    const outsideEmail = `${unique("ext")}@example.org`;
    await registerAndVerify(page, outsideEmail);
    await page.goto("/join/default");
    await page.getByRole("button", { name: "Join ResearchHub" }).click();
    await expect(page).toHaveURL(/\/t\/default\/dashboard$/);

    await page.goto("/join/bio-lab");
    await expect(page.getByText(/doesn't match this workspace's allowed domains/)).toBeVisible();

    // 2. Bio supervisor invites outsideEmail to Genomics Group -> /join/bio-lab now allowed!
    await page.context().clearCookies();
    await login(page, "bio-sup@bio.test");
    await page.goto(`/t/bio-lab/groups/${await getGroupId("Genomics Group")}`);
    await page.getByRole("button", { name: "Invite member" }).click();
    await page.getByLabel("Email address").fill(outsideEmail);
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(toast(page, "success")).toBeVisible();

    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email").fill(outsideEmail);
    await page.getByLabel("Password").fill("longpass123");
    await page.getByRole("button", { name: "Log in" }).click();
    await page.waitForURL((u) => u.pathname !== "/login");
    await page.goto("/join/bio-lab");
    await page.getByRole("button", { name: "Join BioAI Lab" }).click();
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);

    // 3. @bio.test user joins bio-lab directly without invite
    await page.context().clearCookies();
    const bioEmail = `${unique("scientist")}@bio.test`;
    await registerAndVerify(page, bioEmail);
    await page.goto("/join/bio-lab");
    await page.getByRole("button", { name: "Join BioAI Lab" }).click();
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);
  });

  test("accepting a group invite on /workspaces auto-joins as researcher and never re-enables disabled members", async ({ page }) => {
    const email = `${unique("autojoin")}@example.org`;
    await registerAndVerify(page, email);

    // Invite to Genomics Group (bio-lab)
    await page.context().clearCookies();
    await login(page, "bio-sup@bio.test");
    const genomicsId = await getGroupId("Genomics Group");
    await page.goto(`/t/bio-lab/groups/${genomicsId}`);
    await page.getByRole("button", { name: "Invite member" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(toast(page, "success")).toBeVisible();

    // Accept on /workspaces -> creates researcher membership in bio-lab
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("longpass123");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).toHaveURL(/\/workspaces$/);
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(page).toHaveURL(new RegExp(`/t/bio-lab/groups/${genomicsId}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Genomics Group" })).toBeVisible();

    const [createdUser] = await dbQuery("select id from users where email = ?", [email]);
    const [m] = await dbQuery(
      "select role, disabled from tenant_memberships where tenant_id = 'tenant-bio-lab' and user_id = ?",
      [String(createdUser.id)],
    );
    expect(m).toMatchObject({ role: "researcher", disabled: 0 });

    // Disabled membership + pending group invite: accepting must NOT re-enable the member
    await dbQuery(
      "update tenant_memberships set disabled = 1 where tenant_id = 'tenant-bio-lab' and user_id = ?",
      [String(createdUser.id)],
    );
    await dbQuery("delete from group_members where group_id = ? and user_id = ?", [genomicsId, String(createdUser.id)]);
    await dbQuery(
      "insert into group_invites (id, tenant_id, group_id, email, invited_by_id, status, created_at) values (?, 'tenant-bio-lab', ?, ?, ?, 'pending', ?)",
      [`inv-${Date.now()}`, genomicsId, email, userId("bio-sup"), Math.floor(Date.now() / 1000)],
    );

    await page.goto("/workspaces");
    await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page, "error")).toBeVisible();
    const [stillDisabled] = await dbQuery(
      "select disabled from tenant_memberships where tenant_id = 'tenant-bio-lab' and user_id = ?",
      [String(createdUser.id)],
    );
    expect(Number(stillDisabled.disabled)).toBe(1);
  });
});

test.describe("per-tenant calendar feeds", () => {
  test("feeds are tenant-isolated and disabling in one tenant revokes only that feed", async ({ page }) => {
    await login(page, "dual@lab.test");

    // Create default feed
    await page.goto("/t/default/calendar");
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const defaultUrl = await page.getByLabel(/Your calendar link/).inputValue();

    // Create bio-lab feed
    await page.goto("/t/bio-lab/calendar");
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const bioUrl = await page.getByLabel(/Your calendar link/).inputValue();
    expect(bioUrl).not.toBe(defaultUrl);

    // Fetch unauthenticated: each contains only its tenant's events
    await page.context().clearCookies();
    const defaultIcs = (await (await page.request.get(defaultUrl)).text()).replace(/\r\n /g, "");
    const bioIcs = (await (await page.request.get(bioUrl)).text()).replace(/\r\n /g, "");
    expect(defaultIcs).not.toContain("Nature Methods");
    expect(defaultIcs).not.toContain(BIO_TASK);
    expect(defaultIcs).not.toContain(DEFAULT_TASK); // not dual's task, check default URL/venue
    expect(defaultIcs).toContain("ICCIT");
    expect(bioIcs).toContain("Nature Methods");
    expect(bioIcs).toContain("Audit protein variant test set");
    expect(bioIcs).not.toContain("ICCIT");

    // bio-admin disables dual@lab.test in bio-lab
    await login(page, "bio-admin@bio.test");
    await page.goto("/t/bio-lab/admin/users");
    const dualRow = page.getByRole("row", { name: /Farhan Karim/ });
    page.once("dialog", (d) => d.accept());
    await dualRow.getByRole("button", { name: "Disable" }).click();
    await expect(dualRow.getByText("Disabled", { exact: true })).toBeVisible();

    // bio-lab feed is revoked (404), default feed remains active (200)
    expect((await page.request.get(bioUrl)).status()).toBe(404);
    expect((await page.request.get(defaultUrl)).status()).toBe(200);
  });
});
