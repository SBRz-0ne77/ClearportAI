"use client";

import type { ReactNode } from "react";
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
import { useSidebarStore } from "@/stores/use-sidebar-store";
import { cn } from "@/lib/utils";

export const dashboardNav = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/audit/new", label: "Document Audit", icon: FileSearch },
  { href: "/forecast", label: "Port Forecast", icon: Gauge },
  { href: "/optimize", label: "Optimizer", icon: RouteIcon },
  { href: "/shipments", label: "Shipments", icon: Package },
] as const;

export function AppSidebarShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { isOpen, setIsOpen } = useSidebarStore();

  const isActive = (href: string) => {
    if (href === "/audit/new") return pathname.startsWith("/audit");
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <div className="flex min-h-screen bg-background">
      {/* Mobile backdrop when sidebar is expanded */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          aria-hidden="true"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Single Persistent Left-Side Dashboard Sidebar (sole Hide/Show icon lives here) */}
      <aside
        id="dashboard-left-sidebar"
        aria-label="Dashboard navigation"
        className={cn(
          "sticky top-0 z-50 flex h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width,padding] duration-200",
          isOpen ? "fixed inset-y-0 left-0 w-60 p-4 md:sticky" : "w-12 items-center px-1.5 py-4",
        )}
      >
        <div
          className={cn(
            "flex items-center",
            isOpen ? "mb-8 justify-between gap-2 px-2" : "justify-center",
          )}
        >
          {isOpen && (
            <Link
              href="/"
              className="flex items-center gap-2 font-display text-lg font-semibold text-sidebar-accent-foreground"
            >
              <Anchor className="size-5 shrink-0 text-sidebar-primary" />
              <span>ClearPort AI</span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            aria-expanded={isOpen}
            aria-controls="dashboard-left-sidebar"
            aria-label={isOpen ? "Hide Dashboard" : "Show Dashboard"}
            title={isOpen ? "Hide Dashboard" : "Show Dashboard"}
            className="rounded-md p-1.5 text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            {isOpen ? (
              <PanelLeftClose className="size-4" />
            ) : (
              <PanelLeftOpen className="size-4 text-sidebar-primary" />
            )}
          </button>
        </div>

        {isOpen && (
          <>
            <nav className="flex flex-col gap-1">
              {dashboardNav.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors hover:bg-sidebar-accent",
                    isActive(n.href) && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                  )}
                >
                  <n.icon className="size-4 shrink-0" />
                  <span>{n.label}</span>
                </Link>
              ))}
            </nav>

            <div className="mt-auto space-y-2">
              <Link
                href="/settings"
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-xs text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                  isActive("/settings") && "bg-sidebar-accent text-sidebar-accent-foreground",
                )}
              >
                <Settings className="size-3.5 shrink-0" />
                <span>Organization &amp; Audit</span>
              </Link>
              <div className="rounded-md border border-sidebar-border p-3 text-xs">
                <p className="font-mono uppercase tracking-wider text-sidebar-primary">ClearPort AI</p>
                <p className="mt-1 opacity-80">Maritime control room active.</p>
              </div>
            </div>
          </>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
