// Shared layout for global logged-in pages (/workspaces, /account, /verify-email, /forbidden).
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { logout } from "@/app/(auth)/actions";
import { Logo } from "@/components/logo";
import { ServiceWorker } from "@/components/service-worker";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { ToastProvider } from "@/components/toast";
import { Button } from "@/components/ui";
import { getPlatformSettingsCached, getPrimaryTenantCached } from "@/lib/tenant";
import { getTheme } from "@/lib/theme";

export default async function GlobalLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser({ allowPasswordChange: true, allowUnverified: true, allowTwoStepSetup: true });
  const [theme, settings] = await Promise.all([getTheme(), getPlatformSettingsCached()]);
  const primary = !settings.multiTenantEnabled ? await getPrimaryTenantCached() : null;

  return (
    <ToastProvider>
      <ServiceWorker />
      <div className="flex min-h-screen flex-col">
        <header className="border-b border-slate-200 bg-surface print:hidden">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-center gap-6">
              <Link href="/" className="shrink-0">
                <Logo withText />
              </Link>
              <nav aria-label="Global navigation" className="flex items-center gap-1 text-sm font-medium">
                {settings.multiTenantEnabled ? (
                  <Link href="/workspaces" className="rounded-md px-3 py-1.5 text-slate-700 hover:bg-slate-100 hover:text-slate-900">
                    Workspaces
                  </Link>
                ) : (
                  <Link
                    href={primary ? `/t/${primary.slug}/dashboard` : "/"}
                    className="rounded-md px-3 py-1.5 text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                  >
                    Dashboard
                  </Link>
                )}
                <Link href="/account" className="rounded-md px-3 py-1.5 text-slate-700 hover:bg-slate-100 hover:text-slate-900">
                  My account
                </Link>
                {user.isSuperAdmin && (
                  <Link href="/platform" className="rounded-md px-3 py-1.5 text-indigo-700 hover:bg-indigo-50">
                    Platform admin
                  </Link>
                )}
              </nav>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="hidden text-xs text-slate-500 sm:inline">{user.email}</span>
              <ThemeSwitcher current={theme} className="w-36" />
              <form action={logout}>
                <Button type="submit" variant="secondary" className="px-3 py-1.5 text-xs">
                  Log out
                </Button>
              </form>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">{children}</main>
      </div>
    </ToastProvider>
  );
}
