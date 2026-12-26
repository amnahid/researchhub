"use server";

import { requireSuperAdmin } from "@/lib/auth";
import { emailMode } from "@/lib/config";
import { renderEmail, sendEmail } from "@/lib/email";
import type { FormState } from "@/lib/form-state";
import { rateLimit } from "@/lib/rate-limit";

export async function sendPlatformTestEmail(): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const limit = await rateLimit("testEmail", admin.id, admin.id);
  if (!limit.ok) return { message: limit.message };
  if (emailMode() === "off") return { message: "Email is not configured. See the setup checklist." };
  const result = await sendEmail(
    await renderEmail({
      tenantName: "ResearchHub",
      to: admin.email,
      subject: "Test email",
      heading: "Your email settings work",
      paragraphs: ["This is a test email sent from the Platform Admin page."],
    }),
  );
  if (!result.ok) return { message: `Sending failed: ${result.error.slice(0, 200)}` };
  return {
    success: emailMode() === "outbox" ? `Saved to the outbox for ${admin.email}` : `Test email sent to ${admin.email}`,
  };
}
