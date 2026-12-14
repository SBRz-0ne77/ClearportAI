"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, FileText, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import type { AuditResultDto, ShipmentDto } from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { PageHeader } from "@/components/shared/RiskBadge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useSessionStore } from "@/stores/use-session-store";

const docTypes = [
  "SWIFT MT700 Letter of Credit",
  "Commercial Invoice",
  "Packing List",
  "Bill of Lading",
  "Certificate of Origin",
];

const sampleNames = ["LC_NVK_2411.txt", "CI-2411.pdf", "PL-2411.pdf", "BL-MAEU-88213.pdf", "COO-EPB-2411.pdf"];

interface UploadedDocState {
  fileName: string;
  extractedText?: string;
}

export default function NewAuditPage() {
  const router = useRouter();
  const csrfToken = useSessionStore((s) => s.user?.csrfToken);
  const [shipments, setShipments] = useState<ShipmentDto[]>([]);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>("");
  const [files, setFiles] = useState<Record<string, UploadedDocState>>({});
  const [extractingDoc, setExtractingDoc] = useState<string | null>(null);
  const [auditState, setAuditState] = useState<{
    id: string;
    stepIndex: number;
    steps: string[];
  } | null>(null);

  useEffect(() => {
    apiRequest<{ shipments: ShipmentDto[] }>("/shipments?limit=20")
      .then((res) => {
        setShipments(res.shipments);
        if (res.shipments[0]) {
          setSelectedShipmentId(res.shipments[0].shipmentReference);
        }
      })
      .catch(() => undefined);
  }, []);

  const handleFileUpload = async (docType: string, file: File) => {
    setExtractingDoc(docType);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/v1/documents/extract", {
        method: "POST",
        credentials: "include",
        headers: csrfToken ? { "X-CSRF-Token": csrfToken } : undefined,
        body: form,
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: { fileName: string; extractedText: string; pages: number; needsOcr?: boolean };
        error?: { message?: string };
      };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error?.message ?? "Failed to extract document text");
      }
      setFiles((prev) => ({
        ...prev,
        [docType]: {
          fileName: json.data!.fileName,
          extractedText: json.data!.extractedText,
        },
      }));
      if (json.data.needsOcr) {
        toast.warning(
          `Loaded ${json.data.fileName} — scanned or legacy-encoded PDF detected (limited embedded text; full OCR runs on the AI service).`,
        );
      } else {
        toast.success(
          `Loaded ${json.data.fileName} (${json.data.pages} page${json.data.pages > 1 ? "s" : ""})`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read uploaded file.");
    } finally {
      setExtractingDoc(null);
    }
  };

  const loadSample = () => {
    setFiles(
      Object.fromEntries(
        docTypes.map((d, i) => [d, { fileName: sampleNames[i] ?? "sample.pdf" }]),
      ),
    );
  };

  const runAudit = async () => {
    try {
      const { audit } = await apiRequest<{ audit: AuditResultDto }>("/audits", {
        method: "POST",
        body: JSON.stringify({
          ...(selectedShipmentId ? { shipmentId: selectedShipmentId } : {}),
          useSamplePacket: Object.values(files).every((f) => !f.extractedText),
          files: Object.entries(files).map(([documentType, info]) => ({
            documentType,
            fileName: info.fileName,
            ...(info.extractedText ? { extractedText: info.extractedText } : {}),
          })),
        }),
      });

      setAuditState({ id: audit.id, stepIndex: audit.stepIndex, steps: audit.steps });

      const poll = async () => {
        for (;;) {
          await new Promise((r) => setTimeout(r, 900));
          const status = await apiRequest<{
            id: string;
            status: string;
            stepIndex: number;
            steps: string[];
          }>(`/audits/${audit.id}/status`);

          setAuditState({ id: status.id, stepIndex: status.stepIndex, steps: status.steps });
          if (status.status === "completed") {
            router.push(`/audit/${status.id}`);
            return;
          }
          if (status.status === "failed") {
            toast.error("Audit job failed.");
            setAuditState(null);
            return;
          }
        }
      };
      void poll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start audit.");
    }
  };

  const ready = Object.keys(files).length >= 1 && !extractingDoc;

  return (
    <div className="max-w-4xl">
      <PageHeader kicker="Document audit" title="Upload a shipment packet">
        <Button type="button" variant="outline" onClick={loadSample}>
          Load sample packet
        </Button>
      </PageHeader>

      {shipments.length > 0 && (
        <div className="mb-4 flex items-center gap-3">
          <label htmlFor="shipment-select" className="text-sm font-medium text-muted-foreground">
            Target shipment:
          </label>
          <select
            id="shipment-select"
            value={selectedShipmentId}
            onChange={(e) => setSelectedShipmentId(e.target.value)}
            className="rounded-md border bg-card px-3 py-1.5 text-sm"
          >
            {shipments.map((s) => (
              <option key={s.shipmentReference} value={s.shipmentReference}>
                {s.shipmentReference} — {s.buyer}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {docTypes.map((d) => (
          <label
            key={d}
            className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed bg-card p-4 transition-colors hover:border-accent"
          >
            <input
              type="file"
              accept=".pdf,.txt,.csv,.doc,.docx"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload(d, f);
              }}
            />
            {extractingDoc === d ? (
              <Loader2 className="size-5 shrink-0 animate-spin text-accent" />
            ) : files[d] ? (
              <FileText className="size-5 shrink-0 text-success" />
            ) : (
              <Upload className="size-5 shrink-0 text-muted-foreground" />
            )}
            <div className="min-w-0">
              <p className="text-sm font-medium">{d}</p>
              <p className="truncate font-mono text-xs text-muted-foreground">
                {extractingDoc === d
                  ? "Extracting PDF text…"
                  : (files[d]?.fileName ?? "Drop PDF or click to upload")}
              </p>
            </div>
          </label>
        ))}
      </div>

      {!auditState ? (
        <Button type="button" className="mt-6" size="lg" disabled={!ready} onClick={() => void runAudit()}>
          Run AI audit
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
