"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { toast } from "sonner";
import type { RiskLevel, ShipmentDto } from "@clearport/contracts";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { WorkspaceAuthGate } from "@/components/auth/WorkspaceAuthGate";
import { PageHeader, RiskBadge } from "@/components/shared/RiskBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSessionStore } from "@/stores/use-session-store";

function defaultShortDate(daysFromNow: number): string {
  return new Date(Date.now() + daysFromNow * 86_400_000).toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
  });
}

function makeDefaultShipmentForm() {
  return {
    shipmentReference: "",
    buyer: "",
    product: "",
    port: "Chattogram",
    eta: defaultShortDate(4),
    lcExpiry: defaultShortDate(12),
    valueUsd: "75000",
    freeStorageDays: "4",
  };
}

export default function ShipmentsPage() {
  const { user, loaded: initialized } = useSessionStore();
  const [q, setQ] = useState("");
  const [portFilter, setPortFilter] = useState("");
  const [riskFilter, setRiskFilter] = useState<"" | RiskLevel>("");
  const [page, setPage] = useState(1);
  const [shipments, setShipments] = useState<ShipmentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(makeDefaultShipmentForm);

  const pageSize = 10;

  useEffect(() => {
    setPage(1);
  }, [q, portFilter, riskFilter]);

  useEffect(() => {
    if (!initialized) return;
    if (!user) {
      setNeedsAuth(true);
      setLoading(false);
      return;
    }

    let active = true;
    setNeedsAuth(false);
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (portFilter) params.set("port", portFilter);
    if (riskFilter) params.set("risk", riskFilter);
    params.set("page", String(page));
    params.set("limit", String(pageSize));

    const timer = setTimeout(() => {
      apiRequest<{ shipments: ShipmentDto[] }>(`/shipments?${params.toString()}`)
        .then((res) => {
          if (active) {
            setShipments(res.shipments);
            setLoading(false);
          }
        })
        .catch((err: unknown) => {
          if (!active) return;
          if (err instanceof ApiClientError && err.status === 401) {
            setNeedsAuth(true);
          }
          setLoading(false);
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [q, portFilter, riskFilter, page, user, initialized]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const parsedValue = Number(form.valueUsd);
      const parsedFreeDays = Number(form.freeStorageDays);
      const res = await apiRequest<{ shipment: ShipmentDto }>("/shipments", {
        method: "POST",
        body: JSON.stringify({
          shipmentReference: form.shipmentReference.trim().toUpperCase(),
          buyer: form.buyer.trim(),
          product: form.product.trim(),
          port: form.port,
          eta: form.eta.trim(),
          lcExpiry: form.lcExpiry.trim(),
          valueUsd: Number.isFinite(parsedValue) && form.valueUsd.trim() !== "" ? parsedValue : 50000,
          freeStorageDays:
            Number.isInteger(parsedFreeDays) && form.freeStorageDays.trim() !== ""
              ? parsedFreeDays
              : 4,
        }),
      });
      setShipments((prev) => [res.shipment, ...prev]);
      setShowCreate(false);
      setForm(makeDefaultShipmentForm());
      toast.success(`Shipment ${res.shipment.shipmentReference} created.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create shipment.");
    } finally {
      setSaving(false);
    }
  };

  if (!initialized) {
    return <div className="font-mono text-sm text-muted-foreground">Loading shipments…</div>;
  }

  if (needsAuth) {
    return (
      <WorkspaceAuthGate
        title="Shipments Ledger"
        description="Sign in or launch the 1-click demo workspace to view, filter, and create tenant-isolated shipments."
      />
    );
  }

  return (
    <div>
      <PageHeader kicker="All shipments" title="Shipments">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="shipments-search"
            name="search"
            aria-label="Search shipments"
            placeholder="Search buyer, port, product…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-56"
          />
          <select
            id="shipments-port-filter"
            name="port"
            aria-label="Filter by port"
            value={portFilter}
            onChange={(e) => setPortFilter(e.target.value)}
            className="h-9 rounded-md border bg-background px-2.5 text-sm"
          >
            <option value="">All ports</option>
            <option value="Chattogram">Chattogram</option>
            <option value="Mongla">Mongla</option>
            <option value="Dhaka Airport">Dhaka Airport</option>
          </select>
          <select
            id="shipments-risk-filter"
            name="risk"
            aria-label="Filter by risk"
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value as "" | RiskLevel)}
            className="h-9 rounded-md border bg-background px-2.5 text-sm"
          >
            <option value="">All risks</option>
            <option value="high">High risk</option>
            <option value="medium">Medium risk</option>
            <option value="low">Low risk</option>
          </select>
          {user && (
            <Button type="button" onClick={() => setShowCreate((v) => !v)}>
              {showCreate ? <X className="mr-1.5 size-4" /> : <Plus className="mr-1.5 size-4" />}
              {showCreate ? "Cancel" : "New shipment"}
            </Button>
          )}
        </div>
      </PageHeader>

      {showCreate && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="mb-6 grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div>
            <Label htmlFor="shp-ref">Shipment Ref</Label>
            <Input
              id="shp-ref"
              required
              placeholder="SHP-3001"
              value={form.shipmentReference}
              onChange={(e) => setForm((p) => ({ ...p, shipmentReference: e.target.value }))}
              className="mt-1 font-mono"
            />
          </div>
          <div>
            <Label htmlFor="shp-buyer">Buyer</Label>
            <Input
              id="shp-buyer"
              required
              placeholder="Nordic Knitwear AB"
              value={form.buyer}
              onChange={(e) => setForm((p) => ({ ...p, buyer: e.target.value }))}
              className="mt-1"
            />
          </div>
          <div>
            <Label htmlFor="shp-product">Product</Label>
            <Input
              id="shp-product"
              required
              placeholder="Men's Cotton Polo Shirts"
              value={form.product}
              onChange={(e) => setForm((p) => ({ ...p, product: e.target.value }))}
              className="mt-1"
            />
          </div>
          <div>
            <Label htmlFor="shp-port">Port</Label>
            <select
              id="shp-port"
              value={form.port}
              onChange={(e) => setForm((p) => ({ ...p, port: e.target.value }))}
              className="mt-1 flex h-9 w-full rounded-md border bg-background px-3 py-1 text-sm"
            >
              <option value="Chattogram">Chattogram</option>
              <option value="Mongla">Mongla</option>
              <option value="Dhaka Airport">Dhaka Airport</option>
            </select>
          </div>
          <div>
            <Label htmlFor="shp-eta">Vessel ETA</Label>
            <Input
              id="shp-eta"
              required
              value={form.eta}
              onChange={(e) => setForm((p) => ({ ...p, eta: e.target.value }))}
              className="mt-1"
            />
          </div>
          <div>
            <Label htmlFor="shp-lc">L/C Expiry</Label>
            <Input
              id="shp-lc"
              required
              value={form.lcExpiry}
              onChange={(e) => setForm((p) => ({ ...p, lcExpiry: e.target.value }))}
              className="mt-1"
            />
          </div>
          <div>
            <Label htmlFor="shp-val">Value (USD)</Label>
            <Input
              id="shp-val"
              type="number"
              min={0}
              required
              value={form.valueUsd}
              onChange={(e) => setForm((p) => ({ ...p, valueUsd: e.target.value }))}
              className="mt-1 font-mono"
            />
          </div>
          <div>
            <Label htmlFor="shp-free">Free Storage (days)</Label>
            <Input
              id="shp-free"
              type="number"
              min={0}
              max={30}
              required
              value={form.freeStorageDays}
              onChange={(e) => setForm((p) => ({ ...p, freeStorageDays: e.target.value }))}
              className="mt-1 font-mono"
            />
          </div>
          <div className="flex items-end sm:col-span-2 lg:col-span-4">
            <Button type="submit" className="w-full sm:w-auto" disabled={saving}>
              {saving ? "Saving…" : "Save shipment"}
            </Button>
          </div>
        </form>
      )}

      <div className="grid gap-3">
        {shipments.map((s) => {
          const isPending = s.docsSummary.toLowerCase().includes("pending");
          const href = isPending
            ? `/audit/new?shipment=${encodeURIComponent(s.id)}`
            : `/audit/${encodeURIComponent(s.id)}`;
          return (
            <Link
              key={s.id}
              href={href}
              className="grid items-center gap-2 rounded-lg border bg-card p-4 transition-colors hover:border-accent md:grid-cols-6"
            >
              <span className="whitespace-nowrap font-mono">{s.id}</span>
              <span className="md:col-span-2">
                {s.product}
                <br />
                <span className="text-sm text-muted-foreground">{s.buyer}</span>
              </span>
              <span className="text-sm">
                {s.port} · ETA {s.eta}
              </span>
              <span className="text-sm">
                {s.docsSummary}
                {isPending && (
                  <span className="ml-1.5 font-mono text-xs text-accent">→ Start audit</span>
                )}
              </span>
              <RiskBadge risk={s.risk} label={`${s.risk} · ${s.demurrageProbability}%`} />
            </Link>
          );
        })}
        {!loading && shipments.length === 0 && (
          <div className="rounded-lg border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">
            No shipments match your filters. Try clearing filters or clicking &quot;New shipment&quot; above.
          </div>
        )}
      </div>

      {/* Pagination Bar */}
      {(page > 1 || shipments.length === pageSize) && (
        <div className="mt-5 flex items-center justify-between border-t pt-4">
          <span className="font-mono text-xs text-muted-foreground">Page {page}</span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="mr-1 size-3.5" /> Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={shipments.length < pageSize}
              onClick={() => setPage((p) => p + 1)}
            >
              Next <ChevronRight className="ml-1 size-3.5" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
