import type { ReactNode } from "react";
import { InAppHeader } from "@/components/layout/InAppHeader";

export default function AppGroupLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <InAppHeader />
      <main className="flex-1 p-6 pb-24 lg:p-10 lg:pb-24">{children}</main>
    </div>
  );
}
