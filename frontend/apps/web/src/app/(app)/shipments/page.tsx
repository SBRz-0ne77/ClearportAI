"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import type { ShipmentDto } from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { PageHeader, RiskBadge } from "@/components/shared/RiskBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSessionStore } from "@/stores/use-session-store";

export default function ShipmentsPage() {
  const user = useSessionStore((s) => s.user);
  const [q, setQ] = useState("");
  const [shipments, setShipments] = useState<ShipmentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    shipmentReference: "",
    buyer: "",
    product: "",
    port: "Chattogram",
    eta: "Dec 20",
    lcExpiry: "Dec 28",
    valueUsd: "75000",
    freeStorageDays: "4",
  });

  const loadShipments = (search: string) => {
    const qs = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : "";
    return apiRequest<{ shipments: ShipmentDto[] }>(`/shipments${qs}`);
  };

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      loadShipments(q)
        .then((res) => {
          if (active) {
            setShipments(res.shipments);
            setLoading(false);
          }
        })
        .catch(() => {
          if (active) setLoading(false);
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [q, user?.id]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{ shipment: ShipmentDto }>("/shipments", {
        method: "POST",
        body: JSON.stringify({
          shipmentReference: form.shipmentReference.trim().toUpperCase(),
          buyer: form.buyer.trim(),
          product: form.product.trim(),
          port: form.port,
          eta: form.eta.trim(),
          lcExpiry: form.lcExpiry.trim(),
          valueUsd: Number(form.valueUsd) || 50000,
          freeStorageDays: Number(form.freeStorageDays) || 4,
        }),
      });
      setShipments((prev) => [res.shipment, ...prev]);
      setShowCreate(false);
      setForm({
        shipmentReference: "",
        buyer: "",
        product: "",
        port: "Chattogram",
        eta: "Dec 20",
        lcExpiry: "Dec 28",
        valueUsd: "75000",
        freeStorageDays: "4",
      });
      toast.success(`Shipment ${res.shipment.shipmentReference} created.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create shipment.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader kicker="All shipments" title="Shipments">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Search buyer, port, product…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-64"
          />
          {user && (
            <Button type="button" onClick={() => setShowCreate((v) => !v)}>
              {showCreate ? <X className="mr-1.5 size-4" /> : <Plus className="mr-1.5 size-4" />}
              {showCreate ? "Cancel" : "New shipment"}
            </Button>
          )}
        </div>
      </PageHeader>

      {showCreate && (
        <form onSubmit={(e) => void handleCreate(e)} className="mb-6 grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="shp-ref">Shipment Ref</Label>
            <Input
              id="shp-ref"
              required
              placeholder="SHP-2501"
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
              placeholder="NordicWear GmbH"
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
              required
              value={form.valueUsd}
              onChange={(e) => setForm((p) => ({ ...p, valueUsd: e.target.value }))}
              className="mt-1 font-mono"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={saving}>
              {saving ? "Saving…" : "Save shipment"}
            </Button>
          </div>
        </form>
      )}

      <div className="grid gap-3">
        {shipments.map((s) => (
          <Link
            key={s.id}
            href={`/audit/${s.id}`}
            className="grid items-center gap-2 rounded-lg border bg-card p-4 transition-colors hover:border-accent md:grid-cols-6"
          >
            <span className="font-mono">{s.id}</span>
            <span className="md:col-span-2">
              {s.product}
              <br />
              <span className="text-sm text-muted-foreground">{s.buyer}</span>
            </span>
            <span className="text-sm">
              {s.port} · ETA {s.eta}
            </span>
            <span className="text-sm">{s.docsSummary}</span>
            <RiskBadge risk={s.risk} label={`${s.risk} · ${s.demurrageProbability}%`} />
          </Link>
        ))}
        {!loading && shipments.length === 0 && (
          <div className="rounded-lg border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">
            No shipments found yet. {user ? 'Click "New shipment" above or upload a document in Document Audit.' : "Sign in to create shipments."}
          </div>
        )}
      </div>
    </div>
  );
}
