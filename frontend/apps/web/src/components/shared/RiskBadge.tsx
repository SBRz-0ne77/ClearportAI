import type { ReactNode } from "react";
import type { RiskLevel } from "@clearport/contracts";
import { cn } from "@/lib/utils";

export function RiskBadge({ risk, label }: { risk: RiskLevel; label?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-xs uppercase tracking-wide",
        risk === "high" && "bg-destructive/12 text-destructive",
        risk === "medium" && "bg-warning/20 text-foreground",
        risk === "low" && "bg-success/15 text-success",
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          risk === "high" ? "bg-destructive" : risk === "medium" ? "bg-warning" : "bg-success",
        )}
      />
      {label ?? risk}
    </span>
  );
}

export function PageHeader({
  kicker,
  title,
  children,
}: {
  kicker: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">{kicker}</p>
        <h1 className="mt-1 text-3xl font-semibold">{title}</h1>
      </div>
      {children}
    </div>
  );
}
