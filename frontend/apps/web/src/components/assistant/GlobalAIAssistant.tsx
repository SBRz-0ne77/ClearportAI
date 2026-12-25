"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  Bot,
  Calculator,
  FileCheck2,
  FileText,
  Gauge,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  RotateCcw,
  ScanBarcode,
  SendHorizonal,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { AgentId, AgentMetaDto, AiChatAttachment, AiChatMessage } from "@clearport/contracts";
import { extractDocumentFile, streamAiChat } from "@/lib/api-client";
import { useAssistantStore } from "@/stores/use-assistant-store";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const AGENTS: AgentMetaDto[] = [
  {
    id: "lc-auditor",
    name: "L/C Auditor",
    shortName: "L/C Auditor",
    role: "Checks invoices, packing lists and B/Ls against your Letter of Credit and UCP 600.",
    prompts: [
      'My L/C Field 45A says "MEN\'S 100% COTTON KNITTED POLO SHIRTS" but the invoice says "Mens cotton polo shirts, knitted". Will the bank reject it? Rewrite the invoice line.',
      "Packing list gross weight is 4,820 kg but the B/L shows 4,280 kg. Which UCP 600 article applies and what should I fix?",
      "চট্টগ্রাম বন্দর থেকে গার্মেন্টস রপ্তানির জন্য কোন কোন কাগজপত্র ও UCP 600 নিয়ম মানতে হয়?",
    ],
  },
  {
    id: "hs-classifier",
    name: "HS Tariff Classifier",
    shortName: "HS Tariff",
    role: "Finds the right 8-digit Bangladesh HS code and flags customs hold risks.",
    prompts: [
      "Classify men's collared knitted cotton polo shirts. We declared 6109.10.00 — is that a risk at Chattogram?",
      "What HS code should I use for leather wallets made from cowhide?",
    ],
  },
  {
    id: "port-forecaster",
    name: "Port Delay Forecaster",
    shortName: "Port Delay",
    role: "Estimates demurrage and late-shipment risk at Chattogram, Mongla and Dhaka Airport.",
    prompts: [
      "Vessel ETA in 3 days at Chattogram outer anchorage, yard congestion 38,000 TEUs, 4-day free time, L/C latest shipment in 7 days. What's the demurrage probability?",
      "Is Mongla a safer port than Chattogram this week for a 40ft container?",
    ],
  },
  {
    id: "cost-optimizer",
    name: "Cost Optimizer",
    shortName: "Optimizer",
    role: "Compares amendments, re-routing and haulage options and writes a decision summary.",
    prompts: [
      "Compare paying a $120 L/C amendment fee and delaying 4 days vs expedited covered-van drayage to Chattogram ICD. Write a decision summary for my head of supply chain.",
      "Should I consolidate two partial shipments into one container to save cost?",
    ],
  },
];

const agentIcons: Record<AgentId, typeof FileCheck2> = {
  "lc-auditor": FileCheck2,
  "hs-classifier": ScanBarcode,
  "port-forecaster": Gauge,
  "cost-optimizer": Calculator,
};

function getRouteContext(pathname: string): { label: string; defaultAgent: AgentId; shipmentId?: string } {
  if (pathname === "/") return { label: "ClearPort AI Overview", defaultAgent: "lc-auditor" };
  if (pathname.startsWith("/dashboard")) return { label: "Operations Dashboard", defaultAgent: "lc-auditor" };
  if (pathname.startsWith("/audit/new")) return { label: "New Document Audit", defaultAgent: "lc-auditor" };
  if (pathname.startsWith("/audit/")) {
    const id = pathname.replace("/audit/", "");
    return { label: `Audit ${id} · UCP 600 & HS`, defaultAgent: "lc-auditor", shipmentId: id };
  }
  if (pathname.startsWith("/forecast")) return { label: "Port Delay Forecast · Chattogram", defaultAgent: "port-forecaster" };
  if (pathname.startsWith("/optimize")) return { label: "Cost Optimizer · SHP-2411", defaultAgent: "cost-optimizer", shipmentId: "SHP-2411" };
  if (pathname.startsWith("/shipments")) return { label: "Shipments Ledger", defaultAgent: "lc-auditor" };
  return { label: "ClearPort Workspace", defaultAgent: "lc-auditor" };
}

export function GlobalAIAssistant() {
  const pathname = usePathname();
  const routeCtx = getRouteContext(pathname);

  const {
    isOpen,
    expanded,
    activeAgent,
    userPinnedAgent,
    customContext,
    shipmentId,
    pendingPrompt,
    threads,
    open,
    close,
    toggle,
    toggleExpanded,
    setActiveAgent,
    clearCustomContext,
    consumePendingPrompt,
    setThread,
    resetThread,
  } = useAssistantStore();

  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [extractingPdf, setExtractingPdf] = useState(false);
  const [attachments, setAttachments] = useState<AiChatAttachment[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const agent = AGENTS.find((a) => a.id === activeAgent) ?? AGENTS[0]!;
  const Icon = agentIcons[agent.id];
  const messages = threads[agent.id] ?? [];

  // Auto-align recommended agent on navigation if user didn't explicitly pin one
  useEffect(() => {
    if (!userPinnedAgent) {
      setActiveAgent(routeCtx.defaultAgent, false);
    }
    clearCustomContext();
  }, [pathname, routeCtx.defaultAgent, userPinnedAgent, setActiveAgent, clearCustomContext]);

  // Global Cmd/Ctrl+K shortcut & Escape close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        toggle();
      } else if (e.key === "Escape" && isOpen) {
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, toggle, close]);

  // Consume any contextual prefill prompt
  useEffect(() => {
    if (pendingPrompt) {
      setInput(pendingPrompt);
      consumePendingPrompt();
      inputRef.current?.focus();
    }
  }, [pendingPrompt, consumePendingPrompt]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages, isOpen]);

  async function handleAttachFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const selected = Array.from(fileList).slice(0, Math.max(0, 5 - attachments.length));
    if (selected.length === 0) {
      toast.info("Maximum 5 documents can be attached per chat.");
      return;
    }

    setExtractingPdf(true);
    try {
      const added: AiChatAttachment[] = [];
      for (const file of selected) {
        try {
          const extracted = await extractDocumentFile(file);
          added.push({
            fileName: extracted.fileName,
            documentType: extracted.detectedDocType,
            extractedText: extracted.extractedText,
            pages: extracted.pages,
            needsOcr: extracted.needsOcr,
          });
          if (extracted.needsOcr) {
            toast.warning(`"${extracted.fileName}" looks scanned (no selectable text layer). You can still paste key text in chat.`);
          } else {
            toast.success(`Attached "${extracted.fileName}" (${extracted.extractedText.length.toLocaleString()} chars extracted).`);
          }
        } catch (err) {
          toast.error(err instanceof Error ? err.message : `Failed to read "${file.name}".`);
        }
      }
      if (added.length > 0) {
        setAttachments((prev) => [...prev, ...added].slice(0, 5));
        inputRef.current?.focus();
      }
    } finally {
      setExtractingPdf(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || busy || extractingPdf) return;
    const promptBody =
      trimmed ||
      `Audit my attached PDF document${attachments.length > 1 ? "s" : ""} (${attachments
        .map((a) => a.fileName)
        .join(", ")}) for UCP 600 discrepancies, Bangladesh NBR 8-digit HS codes, missing fields, and actionable fixes.`;
    const displayContent =
      attachments.length > 0 && !promptBody.includes("📎")
        ? `📎 ${attachments.map((a) => a.fileName).join(", ")}\n${promptBody}`
        : promptBody;

    const next: AiChatMessage[] = [...messages, { role: "user", content: displayContent }];
    setThread(agent.id, [...next, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);

    try {
      await streamAiChat(
        {
          agentId: agent.id,
          messages: next,
          attachments: attachments.length > 0 ? attachments : undefined,
          context: {
            route: pathname,
            shipmentId: shipmentId ?? routeCtx.shipmentId,
            label: customContext ?? routeCtx.label,
          },
        },
        (accumulated) => {
          setThread(agent.id, [...next, { role: "assistant", content: accumulated }]);
        },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not reach Express AI Gateway.";
      setThread(agent.id, [...next, { role: "assistant", content: `_${msg}_` }]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  return (
    <>
      {/* Always-on floating bottom-right ClearPort AI launcher pill across every page (z-30 sits cleanly under mobile sidebar backdrop z-40) */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => open()}
          aria-label="Open ClearPort AI Assistant"
          className="group fixed bottom-5 right-5 z-30 flex items-center gap-2.5 rounded-full border border-accent/40 bg-ink px-4 py-3 text-sm font-medium text-ink-foreground shadow-signal transition-all hover:scale-[1.02] hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="relative flex size-7 items-center justify-center rounded-full bg-accent text-accent-foreground">
            <Bot className="size-4" />
            <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-success ring-2 ring-ink" />
          </span>
          <span className="font-display font-semibold tracking-tight">ClearPort AI</span>
          <span className="hidden rounded bg-ink-foreground/10 px-1.5 py-0.5 font-mono text-[10px] text-ink-foreground/75 sm:inline">
            ⌘K
          </span>
        </button>
      )}

      {/* Persistent Floating / Expandable Maritime Drawer */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="ClearPort AI Assistant"
          className={cn(
            "fixed z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl transition-all",
            expanded
              ? "bottom-3 right-3 top-3 w-[min(560px,calc(100vw-1.5rem))]"
              : "bottom-5 right-5 h-[min(640px,calc(100vh-3rem))] w-[min(430px,calc(100vw-1.5rem))]",
          )}
        >
          {/* Header */}
          <div className="bg-ink-gradient px-4 py-3 text-ink-foreground">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-accent/20 text-accent">
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 font-display text-sm font-semibold">
                    ClearPort AI
                    <span className="inline-block size-1.5 rounded-full bg-success" />
                  </p>
                  <p className="truncate text-[11px] opacity-75">{agent.name} · Always-on trade co-pilot</p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 text-ink-foreground/80 hover:bg-ink-foreground/10 hover:text-ink-foreground"
                  aria-label={expanded ? "Compact assistant panel" : "Expand assistant panel"}
                  title={expanded ? "Compact panel" : "Expand panel"}
                  onClick={toggleExpanded}
                >
                  {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 text-ink-foreground/80 hover:bg-ink-foreground/10 hover:text-ink-foreground"
                  aria-label="Start new conversation"
                  title="New conversation"
                  onClick={() => {
                    resetThread(agent.id);
                    setAttachments([]);
                  }}
                  disabled={busy}
                >
                  <RotateCcw className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 text-ink-foreground/80 hover:bg-ink-foreground/10 hover:text-ink-foreground"
                  aria-label="Close ClearPort AI Assistant"
                  title="Close (Esc)"
                  onClick={close}
                >
                  <X className="size-4" />
                </Button>
              </div>
            </div>

            {/* 4-Agent Switcher Pills (2x2 grid on narrow mobile screens so Optimizer tab is never clipped) */}
            <div className="mt-3 grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
              {AGENTS.map((a) => {
                const TabIcon = agentIcons[a.id];
                const active = a.id === agent.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setActiveAgent(a.id, true)}
                    className={cn(
                      "flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors sm:justify-start sm:py-1",
                      active
                        ? "bg-accent text-accent-foreground"
                        : "bg-ink-foreground/10 text-ink-foreground/80 hover:bg-ink-foreground/15 hover:text-ink-foreground",
                    )}
                  >
                    <TabIcon className="size-3 shrink-0" />
                    <span className="truncate">{a.shortName}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Context Strip (shown only when a specific shipment or custom context is active) */}
          {customContext && (
            <div className="flex items-center justify-between gap-2 border-b bg-muted/50 px-3.5 py-1.5 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 truncate font-mono text-[11px] text-muted-foreground">
                <Sparkles className="size-3 shrink-0 text-accent" />
                <span className="truncate">{customContext}</span>
              </span>
              <button
                type="button"
                onClick={clearCustomContext}
                className="shrink-0 text-[11px] text-muted-foreground hover:text-foreground hover:underline"
              >
                Clear
              </button>
            </div>
          )}

          {/* Messages */}
          <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
            {messages.length === 0 && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{agent.role}</p>
                <p className="pt-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  Quick prompts
                </p>
                {agent.prompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void send(p)}
                    className="block w-full rounded-md border bg-background/60 p-2.5 text-left text-xs leading-relaxed transition-colors hover:border-accent hover:bg-muted"
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}
            {messages.map((m, i) =>
              m.role === "user" ? (
                <div
                  key={i}
                  className="ml-auto max-w-[85%] rounded-lg bg-primary px-3.5 py-2 text-xs leading-relaxed text-primary-foreground"
                >
                  {m.content}
                </div>
              ) : (
                <div
                  key={i}
                  className="prose prose-sm max-w-none rounded-lg border bg-background/60 p-3 text-xs leading-relaxed [&_h3]:mt-2 [&_h3]:text-xs [&_h3]:font-semibold [&_li]:ml-4 [&_ol]:list-decimal [&_p]:my-1.5 [&_table]:my-2 [&_table]:w-full [&_table]:text-[11px] [&_td]:border [&_td]:p-1.5 [&_th]:border [&_th]:bg-muted/60 [&_th]:p-1.5 [&_ul]:list-disc"
                >
                  {m.content ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                  ) : (
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin text-accent" /> {agent.name} is analyzing…
                    </span>
                  )}
                </div>
              ),
            )}
            <div ref={endRef} />
          </div>

          {/* Input */}
          <form
            className="border-t bg-card p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <input
              ref={fileInputRef}
              id="clearport-ai-pdf-upload"
              name="chatPdfAttachment"
              type="file"
              accept=".pdf,.docx,.txt,application/pdf,text/plain"
              multiple
              className="hidden"
              onChange={(e) => void handleAttachFiles(e.target.files)}
            />

            {attachments.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                {attachments.map((att, idx) => (
                  <span
                    key={`${att.fileName}-${idx}`}
                    className={cn(
                      "inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]",
                      att.needsOcr
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        : "border-accent/35 bg-accent/10 text-foreground",
                    )}
                    title={
                      att.needsOcr
                        ? `${att.fileName} — scanned PDF (no text layer extracted)`
                        : `${att.fileName} · ${att.documentType ?? "Document"} · ${att.extractedText.length.toLocaleString()} chars`
                    }
                  >
                    {att.needsOcr ? (
                      <AlertTriangle className="size-3 shrink-0 text-amber-500" />
                    ) : (
                      <FileText className="size-3 shrink-0 text-accent" />
                    )}
                    <span className="max-w-[160px] truncate font-medium">{att.fileName}</span>
                    <span className="font-mono text-[10px] opacity-70">
                      {att.needsOcr ? "OCR needed" : `${att.pages ?? 1}p`}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${att.fileName}`}
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded p-0.5 hover:bg-foreground/10"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                {!busy && (
                  <button
                    type="button"
                    onClick={() => void send("")}
                    className="rounded-md bg-accent px-2 py-1 text-[11px] font-medium text-accent-foreground transition-opacity hover:opacity-90"
                  >
                    Audit PDF now
                  </button>
                )}
              </div>
            )}

            <div className="flex items-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Attach PDF for audit"
                title="Attach personal PDF, DOCX, or TXT (max 4.2 MB)"
                className="size-11 shrink-0"
                disabled={busy || extractingPdf || attachments.length >= 5}
                onClick={() => fileInputRef.current?.click()}
              >
                {extractingPdf ? (
                  <Loader2 className="size-4 animate-spin text-accent" />
                ) : (
                  <Paperclip className="size-4" />
                )}
              </Button>
              <Textarea
                id="clearport-ai-prompt"
                name="prompt"
                aria-label={`Message ${agent.name}`}
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                rows={2}
                placeholder={
                  attachments.length > 0
                    ? `Ask ${agent.name} about your attached PDF, or press Enter to audit…`
                    : `Ask ${agent.name} or attach a personal PDF…`
                }
                className="min-h-0 resize-none text-xs"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
              />
              <Button
                type="submit"
                size="icon"
                aria-label="Send message"
                title="Send message"
                className="size-11 shrink-0"
                disabled={busy || extractingPdf || (!input.trim() && attachments.length === 0)}
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <SendHorizonal className="size-4" />}
              </Button>
            </div>
            <p className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-muted-foreground">
              <span>ClearPort AI · Attach PDF/DOCX/TXT to audit directly</span>
              {attachments.length > 0 && <span>{attachments.length}/5 attached</span>}
            </p>
          </form>
        </div>
      )}
    </>
  );
}
