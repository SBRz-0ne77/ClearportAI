"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  FolderUp,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import type { AuditResultDto, ShipmentDto } from "@clearport/contracts";
import { API_BASE_URL, apiRequest } from "@/lib/api-client";
import { COMPETITION_PACKET_PRESETS } from "@/lib/competition-packets";
import { WorkspaceAuthGate } from "@/components/auth/WorkspaceAuthGate";
import { PageHeader } from "@/components/shared/RiskBadge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useSessionStore } from "@/stores/use-session-store";
import { cn } from "@/lib/utils";

const docTypes = [
  "SWIFT MT700 Letter of Credit",
  "Commercial Invoice",
  "Packing List",
  "Bill of Lading",
  "Certificate of Origin",
  "Bangladesh Port / Customs Circular",
];

const AUTO_CREATE_VALUE = "__AUTO_CREATE__";

interface UploadedDocState {
  fileName: string;
  extractedText: string;
  pages?: number;
  needsOcr?: boolean;
}

function NewAuditContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialShipmentParam = searchParams.get("shipment") ?? "";

  const { user, loaded: initialized } = useSessionStore();
  const csrfToken = user?.csrfToken;
  const [shipments, setShipments] = useState<ShipmentDto[]>([]);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>(
    initialShipmentParam || AUTO_CREATE_VALUE,
  );
  const [files, setFiles] = useState<Record<string, UploadedDocState>>({});
  const [extractingDoc, setExtractingDoc] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [auditState, setAuditState] = useState<{
    id: string;
    stepIndex: number;
    steps: string[];
  } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    apiRequest<{ shipments: ShipmentDto[] }>("/shipments?limit=50")
      .then((res) => {
        setShipments(res.shipments);
        if (initialShipmentParam) {
          setSelectedShipmentId(initialShipmentParam);
        } else if (res.shipments[0]) {
          setSelectedShipmentId(res.shipments[0].shipmentReference);
        } else {
          setSelectedShipmentId(AUTO_CREATE_VALUE);
        }
      })
      .catch(() => undefined);
  }, [user, initialShipmentParam]);

  const extractSingleFile = async (file: File, forcedDocType?: string) => {
    const label = forcedDocType ?? file.name;
    const maxSoftBytes = 4.2 * 1024 * 1024;
    if (file.size > maxSoftBytes) {
      toast.error(
        `'${file.name}' is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Please upload PDFs under 4.2 MB (Vercel serverless upload limit).`,
      );
      return;
    }

    setExtractingDoc(label);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${API_BASE_URL}/documents/extract`, {
        method: "POST",
        credentials: "include",
        headers: csrfToken ? { "X-CSRF-Token": csrfToken } : undefined,
        body: form,
      });

      const rawBody = await res.text();
      let json: {
        success?: boolean;
        data?: {
          fileName: string;
          extractedText: string;
          pages: number;
          needsOcr?: boolean;
          detectedDocType?: string;
        };
        error?: { message?: string };
      } | null = null;
      try {
        json = JSON.parse(rawBody);
      } catch {
        // Non-JSON response (e.g. Vercel 413 Payload Too Large or 504 Gateway Timeout)
        if (res.status === 413) {
          throw new Error(`'${file.name}' exceeded the server upload size limit (4.5 MB).`);
        }
        throw new Error(`Upload failed (HTTP ${res.status}): ${rawBody.slice(0, 140) || "Unexpected server response"}`);
      }

      if (!res.ok || !json?.success || !json.data) {
        throw new Error(json?.error?.message ?? `Failed to extract document text (HTTP ${res.status})`);
      }

      const targetSlot =
        forcedDocType ??
        (json.data.detectedDocType && docTypes.includes(json.data.detectedDocType)
          ? json.data.detectedDocType
          : "Commercial Invoice");

      setFiles((prev) => ({
        ...prev,
        [targetSlot]: {
          fileName: json.data!.fileName,
          extractedText: json.data!.extractedText,
          pages: json.data!.pages,
          needsOcr: json.data!.needsOcr,
        },
      }));

      if (json.data.needsOcr) {
        setPreviewDoc(targetSlot);
        toast.warning(
          `Loaded ${json.data.fileName} into ${targetSlot} — scanned/image PDF detected. You can paste or edit key text below before auditing.`,
        );
      } else {
        toast.success(
          `Extracted ${json.data.fileName} (${json.data.pages} page${json.data.pages > 1 ? "s" : ""}, ${json.data.extractedText.length.toLocaleString()} chars) → ${targetSlot}`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read uploaded file.");
    } finally {
      setExtractingDoc(null);
    }
  };

  const handleBulkFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList).slice(0, 6);
    for (const f of arr) {
      await extractSingleFile(f);
    }
  };

  const loadPreset = (presetId: string) => {
    const preset = COMPETITION_PACKET_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const next: Record<string, UploadedDocState> = {};
    for (const d of preset.documents) {
      next[d.documentType] = {
        fileName: d.fileName,
        extractedText: d.extractedText,
        pages: 1,
        needsOcr: false,
      };
    }
    setFiles(next);
    setSelectedShipmentId(AUTO_CREATE_VALUE);
    toast.success(`Loaded "${preset.label}" with full extracted SWIFT/Invoice/B/L text.`);
  };

  const runAudit = async () => {
    try {
      const autoCreate = selectedShipmentId === AUTO_CREATE_VALUE || !selectedShipmentId;
      const { audit } = await apiRequest<{ audit: AuditResultDto }>("/audits", {
        method: "POST",
        body: JSON.stringify({
          ...(autoCreate ? { autoCreateShipment: true } : { shipmentId: selectedShipmentId }),
          useSamplePacket: false,
          files: Object.entries(files).map(([documentType, info]) => ({
            documentType,
            fileName: info.fileName,
            ...(info.extractedText ? { extractedText: info.extractedText } : {}),
          })),
        }),
      });

      setAuditState({ id: audit.id, stepIndex: audit.stepIndex, steps: audit.steps });

      const poll = async () => {
        let consecutiveErrors = 0;
        for (let attempt = 0; attempt < 90; attempt++) {
          await new Promise((r) => setTimeout(r, 850));
          if (!mountedRef.current) return;
          try {
            const status = await apiRequest<{
              id: string;
              status: string;
              stepIndex: number;
              steps: string[];
            }>(`/audits/${encodeURIComponent(audit.id)}/status`);
            consecutiveErrors = 0;
            if (!mountedRef.current) return;
            setAuditState({ id: status.id, stepIndex: status.stepIndex, steps: status.steps });
            if (status.status === "completed") {
              router.push(`/audit/${encodeURIComponent(status.id)}`);
              return;
            }
            if (status.status === "failed") {
              toast.error("Audit job failed. Please retry.");
              setAuditState(null);
              return;
            }
          } catch (pollErr) {
            consecutiveErrors += 1;
            if (consecutiveErrors >= 3) {
              if (mountedRef.current) {
                toast.error(
                  pollErr instanceof Error ? pollErr.message : "Lost connection while checking audit status.",
                );
                setAuditState(null);
              }
              return;
            }
          }
        }
        if (mountedRef.current) {
          toast.error("Audit timed out. Check the audit status page.");
          setAuditState(null);
        }
      };
      void poll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start audit.");
    }
  };

  if (!initialized) {
    return <div className="font-mono text-sm text-muted-foreground">Loading document audit workspace…</div>;
  }

  if (!user) {
    return (
      <WorkspaceAuthGate
        title="Upload & Audit Trade Documents"
        description="Sign in or launch the 1-click demo workspace to drop PDFs, DOCX, or SWIFT MT700 packets and run live UCP 600 & Bangladesh NBR HS code audits."
      />
    );
  }

  const ready = Object.keys(files).length >= 1 && !extractingDoc;

  return (
    <div className="max-w-5xl">
      <PageHeader kicker="Dynamic Document Audit" title="Upload any shipment packet">
        {Object.keys(files).length > 0 && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setFiles({})}>
            <Trash2 className="mr-1.5 size-3.5" /> Clear files
          </Button>
        )}
      </PageHeader>

      {/* Competition Multi-Scenario Full-Text Demo Packets */}
      <div className="mb-6 rounded-xl border bg-card p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-accent" />
            <p className="text-sm font-semibold">Live Demo Packets (Full Real Trade Text)</p>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            Or drop your own PDF / DOCX / TXT below
          </span>
        </div>
        <div className="grid gap-2.5 md:grid-cols-3">
          {COMPETITION_PACKET_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => loadPreset(preset.id)}
              className="rounded-lg border bg-background/60 p-3 text-left transition-colors hover:border-accent hover:bg-muted/50"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">{preset.label}</span>
                <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 font-mono text-[10px] text-accent">
                  {preset.badge}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{preset.summary}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Multi-File Drag-and-Drop Auto-Classification Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) {
            void handleBulkFiles(e.dataTransfer.files);
          }
        }}
        className={cn(
          "mb-6 flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors",
          dragOver ? "border-accent bg-accent/10" : "border-border bg-card/60 hover:border-accent/60",
        )}
      >
        <FolderUp className="size-7 text-accent" />
        <p className="mt-2 text-sm font-medium">
          Drop multiple PDFs, DOCX, or TXT files here — ClearPort AI auto-classifies each slot
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Supports SWIFT MT700 L/C, Commercial Invoice, Packing List, Bill of Lading, Certificate of Origin, and official BD Port/NBR Circulars
        </p>
        <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-md border bg-background px-3.5 py-1.5 text-xs font-medium hover:border-accent">
          <Upload className="size-3.5" />
          <span>Select 1–6 files at once</span>
          <input
            type="file"
            multiple
            accept=".pdf,.txt,.csv,.docx,.json"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void handleBulkFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      {/* Target Shipment Selector (including Auto-Create from Dropped Docs) */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <label htmlFor="shipment-select" className="text-sm font-medium text-muted-foreground">
          Target shipment:
        </label>
        <select
          id="shipment-select"
          value={selectedShipmentId}
          onChange={(e) => setSelectedShipmentId(e.target.value)}
          className="rounded-md border bg-card px-3 py-1.5 text-sm"
        >
          <option value={AUTO_CREATE_VALUE}>
            ✨ Auto-create shipment from uploaded documents
          </option>
          {shipments.map((s) => (
            <option key={s.shipmentReference} value={s.shipmentReference}>
              {s.shipmentReference} — {s.buyer} ({s.port})
            </option>
          ))}
        </select>
      </div>

      {/* Individual Document Slots with Live Extracted Text Preview */}
      <div className="grid gap-3 sm:grid-cols-2">
        {docTypes.map((d) => {
          const doc = files[d];
          const isPreviewing = previewDoc === d;
          return (
            <div
              key={d}
              className="rounded-lg border border-dashed bg-card p-4 transition-colors hover:border-accent"
            >
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="file"
                  accept=".pdf,.txt,.csv,.docx,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void extractSingleFile(f, d);
                    e.target.value = "";
                  }}
                />
                {extractingDoc === d ? (
                  <Loader2 className="size-5 shrink-0 animate-spin text-accent" />
                ) : doc ? (
                  <FileText className="size-5 shrink-0 text-success" />
                ) : (
                  <Upload className="size-5 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{d}</p>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {extractingDoc === d
                      ? "Extracting document text…"
                      : doc
                        ? `${doc.fileName} · ${doc.extractedText.length.toLocaleString()} chars`
                        : "Drop PDF/DOCX/TXT or click to upload"}
                  </p>
                </div>
              </label>

              {doc && (
                <div className="mt-2.5 border-t pt-2">
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(isPreviewing ? null : d)}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-accent hover:underline"
                  >
                    {isPreviewing ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                    {isPreviewing ? "Hide extracted text" : "Verify extracted text"}
                  </button>
                  {isPreviewing && (
                    <textarea
                      aria-label={`Extracted text for ${d}`}
                      rows={5}
                      value={doc.extractedText}
                      placeholder="Scanned PDF detected with limited embedded text — paste key L/C Field 45A, invoice lines, or HS codes here if needed…"
                      onChange={(e) => {
                        const val = e.target.value;
                        setFiles((prev) => ({
                          ...prev,
                          [d]: { ...doc, extractedText: val, needsOcr: val.trim().length < 20 },
                        }));
                      }}
                      className="mt-2 w-full rounded border bg-muted/60 p-2 font-mono text-[11px] leading-relaxed text-foreground focus:border-accent focus:outline-none"
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {!auditState ? (
        <Button type="button" className="mt-6" size="lg" disabled={!ready} onClick={() => void runAudit()}>
          Run AI UCP 600 &amp; HS Audit ({Object.keys(files).length} file{Object.keys(files).length === 1 ? "" : "s"})
        </Button>
      ) : (
        <div className="mt-6 rounded-lg bg-ink-gradient p-6 text-ink-foreground">
          <Progress value={(auditState.stepIndex / auditState.steps.length) * 100} className="mb-4" />
          <ul className="space-y-2 font-mono text-sm">
            {auditState.steps.map((s, i) => (
              <li key={s} className="flex items-center gap-2">
                {i < auditState.stepIndex ? (
                  <Check className="size-4 text-success" />
                ) : i === auditState.stepIndex ? (
                  <Loader2 className="size-4 animate-spin text-accent" />
                ) : (
                  <span className="size-4" />
                )}
                {s}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function NewAuditPage() {
  return (
    <Suspense fallback={<div className="font-mono text-sm text-muted-foreground">Loading document audit…</div>}>
      <NewAuditContent />
    </Suspense>
  );
}
