"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Anchor,
  FileSearch,
  Gauge,
  LayoutDashboard,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Route as RouteIcon,
  Settings,
} from "lucide-react";
import { useLocaleStore } from "@/stores/use-locale-store";
import { useSidebarStore } from "@/stores/use-sidebar-store";
import { cn } from "@/lib/utils";

export const dashboardNav = [
  { href: "/dashboard", label: "Dashboard", labelBn: "ড্যাশবোর্ড", icon: LayoutDashboard },
  { href: "/audit/new", label: "Document Audit", labelBn: "ডকুমেন্ট অডিট", icon: FileSearch },
  { href: "/forecast", label: "Port Forecast", labelBn: "বন্দর পূর্বাভাস", icon: Gauge },
  { href: "/optimize", label: "Optimizer", labelBn: "খরচ অপ্টিমাইজার", icon: RouteIcon },
  { href: "/shipments", label: "Shipments", labelBn: "শিপমেন্ট তালিকা", icon: Package },
] as const;

export function AppSidebarShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const locale = useLocaleStore((s) => s.locale);
  const { isOpen, mobileOpen, setIsOpen, setMobileOpen } = useSidebarStore();
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const effectiveExpanded = isMobile ? mobileOpen : isOpen;

  // Keep auth pages focused without workspace sidebar chrome
  if (pathname === "/login" || pathname === "/register") {
    return <div className="min-h-screen bg-background">{children}</div>;
  }

  const isActive = (href: string) => {
    if (href === "/audit/new") return pathname.startsWith("/audit");
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const handleToggle = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setMobileOpen(!mobileOpen);
    } else {
      setIsOpen(!isOpen);
    }
  };

  const closeMobileIfNeeded = () => {
    if (mobileOpen) setMobileOpen(false);
  };

  return (
    <div className="flex min-h-screen bg-background">
      {/* Mobile backdrop when drawer is open */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Single Persistent Left-Side Dashboard Sidebar (sole Hide/Show icon lives here).
          Desktop uses sticky full-height; Mobile defaults to compact rail (never covers screen on load). */}
      <aside
        id="dashboard-left-sidebar"
        aria-label="Dashboard navigation"
        className={cn(
          "sticky top-0 z-50 flex h-screen shrink-0 self-start flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width,padding] duration-200",
          mobileOpen
            ? "fixed inset-y-0 left-0 w-60 p-4 md:sticky"
            : isOpen
              ? "w-12 items-center px-1.5 py-4 md:w-60 md:items-stretch md:p-4"
              : "w-12 items-center px-1.5 py-4",
        )}
      >
        <div
          className={cn(
            "flex items-center",
            mobileOpen
              ? "mb-8 justify-between gap-2 px-2"
              : isOpen
                ? "justify-center md:mb-8 md:justify-between md:gap-2 md:px-2"
                : "justify-center",
          )}
        >
          <Link
            href="/"
            onClick={closeMobileIfNeeded}
            className={cn(
              "items-center gap-2 font-display text-lg font-semibold text-sidebar-accent-foreground",
              mobileOpen ? "flex" : isOpen ? "hidden md:flex" : "hidden",
            )}
          >
            <Anchor className="size-5 shrink-0 text-sidebar-primary" />
            <span>ClearPort AI</span>
          </Link>

          <button
            type="button"
            onClick={handleToggle}
            aria-expanded={effectiveExpanded}
            aria-controls="dashboard-left-sidebar"
            aria-label={effectiveExpanded ? "Hide Dashboard" : "Show Dashboard"}
            title={effectiveExpanded ? "Hide Dashboard" : "Show Dashboard"}
            className="rounded-md p-1.5 text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <PanelLeftClose
              className={cn(
                "size-4",
                mobileOpen ? "block" : isOpen ? "hidden md:block" : "hidden",
              )}
            />
            <PanelLeftOpen
              className={cn(
                "size-4 text-sidebar-primary",
                mobileOpen ? "hidden" : isOpen ? "block md:hidden" : "block",
              )}
            />
          </button>
        </div>

        {(isOpen || mobileOpen) && (
          <div
            className={cn(
              "flex-1 flex-col",
              mobileOpen ? "flex" : "hidden md:flex",
            )}
          >
            <nav className="flex flex-col gap-1">
              {dashboardNav.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  onClick={closeMobileIfNeeded}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors hover:bg-sidebar-accent",
                    isActive(n.href) && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                  )}
                >
                  <n.icon className="size-4 shrink-0" />
                  <span>{locale === "bn" ? n.labelBn : n.label}</span>
                </Link>
              ))}
            </nav>

            <div className="mt-auto space-y-2 pb-16 md:pb-0">
              <Link
                href="/settings"
                onClick={closeMobileIfNeeded}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-xs text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                  isActive("/settings") && "bg-sidebar-accent text-sidebar-accent-foreground",
                )}
              >
                <Settings className="size-3.5 shrink-0" />
                <span>{locale === "bn" ? "অর্গানাইজেশন ও সেফটি" : "Organization & Audit"}</span>
              </Link>
              <div className="rounded-md border border-sidebar-border p-3 text-xs">
                <p className="font-mono uppercase tracking-wider text-sidebar-primary">ClearPort AI</p>
                <p className="mt-1 opacity-80">Maritime control room active.</p>
              </div>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area (bottom clearance on mobile prevents floating ClearPort AI pill from overlapping cards) */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 md:pb-0">{children}</div>
    </div>
  );
}
