import type { ReactNode } from "react";
import { InAppHeader } from "@/components/layout/InAppHeader";

export default function AppGroupLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <InAppHeader />
      <main className="flex-1 p-6 lg:p-10">{children}</main>
    </div>
  );
}
