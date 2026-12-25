import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AppSidebarShell } from "@/components/layout/AppSidebarShell";
import { GlobalAIAssistant } from "@/components/assistant/GlobalAIAssistant";
import { LandingNavBar } from "@/components/landing/LandingNavBar";
import { useSidebarStore } from "@/stores/use-sidebar-store";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

describe("ClearPort AI Shell & Persistent Assistant", () => {
  it("renders a single Hide/Show icon inside the left sidebar only and toggles cleanly", () => {
    render(
      <AppSidebarShell>
        <LandingNavBar />
      </AppSidebarShell>,
    );

    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Document Audit")).toBeInTheDocument();
    expect(screen.getByText("Port Forecast")).toBeInTheDocument();
    expect(screen.getByText("Optimizer")).toBeInTheDocument();
    expect(screen.getByText("Shipments")).toBeInTheDocument();
    expect(screen.queryByText("AI Agents")).not.toBeInTheDocument();

    const toggleButtons = screen.getAllByRole("button", { name: /^Hide Dashboard$/i });
    expect(toggleButtons).toHaveLength(1);
    expect(toggleButtons[0]).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(toggleButtons[0]!);
    const showButtons = screen.getAllByRole("button", { name: /^Show Dashboard$/i });
    expect(showButtons).toHaveLength(1);
    expect(showButtons[0]).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Document Audit")).not.toBeInTheDocument();
  });

  it("renders always-on ClearPort AI floating assistant launcher and opens 4-agent drawer", () => {
    render(<GlobalAIAssistant />);
    const launcher = screen.getByRole("button", { name: /Open ClearPort AI Assistant/i });
    expect(launcher).toBeInTheDocument();

    fireEvent.click(launcher);
    expect(screen.getByRole("dialog", { name: /ClearPort AI Assistant/i })).toBeInTheDocument();
    expect(screen.getByText("L/C Auditor")).toBeInTheDocument();
    expect(screen.getByText("HS Tariff")).toBeInTheDocument();
    expect(screen.getByText("Port Delay")).toBeInTheDocument();
    expect(screen.getByText("Optimizer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Attach PDF for audit/i })).toBeInTheDocument();
  });

  it("toggles English and Bangla localization cleanly in LandingNavBar and sidebar", () => {
    useSidebarStore.getState().setIsOpen(true);
    render(
      <AppSidebarShell>
        <LandingNavBar />
      </AppSidebarShell>,
    );

    const langBtn = screen.getByRole("button", { name: /Toggle language/i });
    expect(langBtn).toHaveTextContent("বাংলা");
    fireEvent.click(langBtn);
    expect(screen.getByText("ড্যাশবোর্ড")).toBeInTheDocument();
    expect(screen.getByText("ডকুমেন্ট অডিট")).toBeInTheDocument();
    expect(screen.getByText("লগইন / সাইন আপ")).toBeInTheDocument();
    fireEvent.click(langBtn);
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
  });
});
