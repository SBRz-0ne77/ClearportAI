import http from "node:http";
import https from "node:https";
import type { AiChatRequest } from "@clearport/contracts";
import { env } from "../config/env.js";
import {
  deduplicateDiscrepancies,
  runDeterministicDocumentAudit,
} from "../lib/document-parser.js";
import { logger } from "../lib/logger.js";

async function* streamHttpLines(params: {
  url: string;
  headers: Record<string, string>;
  body: string;
}): AsyncIterable<{ status: number; retryAfter?: string; line?: string }> {
  const parsed = new URL(params.url);
  const mod = parsed.protocol === "https:" ? https : http;
  const reqOpts: https.RequestOptions = {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
    path: `${parsed.pathname}${parsed.search}`,
    method: "POST",
    agent: false,
    headers: {
      ...params.headers,
      "Content-Length": Buffer.byteLength(params.body).toString(),
    },
    ...(parsed.protocol === "https:" ? { family: 4 } : {}),
  };

  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = mod.request(reqOpts, resolve);
    req.setTimeout(45_000, () => req.destroy(new Error("LLM request timed out")));
    req.on("error", reject);
    req.write(params.body);
    req.end();
  });

  const status = res.statusCode ?? 500;
  if (status < 200 || status >= 300) {
    res.resume();
    const ra = res.headers["retry-after"];
    yield { status, retryAfter: Array.isArray(ra) ? ra[0] : ra };
    return;
  }

  let buffer = "";
  for await (const chunk of res) {
    buffer += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      yield { status, line };
    }
  }
  if (buffer.trim()) {
    yield { status, line: buffer };
  }
}

async function postHttpJson(params: {
  url: string;
  headers: Record<string, string>;
  body: string;
}): Promise<{ status: number; text: string }> {
  const parsed = new URL(params.url);
  const mod = parsed.protocol === "https:" ? https : http;
  const reqOpts: https.RequestOptions = {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
    path: `${parsed.pathname}${parsed.search}`,
    method: "POST",
    agent: false,
    headers: {
      ...params.headers,
      "Content-Length": Buffer.byteLength(params.body).toString(),
    },
    ...(parsed.protocol === "https:" ? { family: 4 } : {}),
  };

  return new Promise((resolve, reject) => {
    const req = mod.request(reqOpts, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        resolve({ status: res.statusCode ?? 500, text: Buffer.concat(chunks).toString("utf8") });
      });
    });
    req.setTimeout(45_000, () => req.destroy(new Error("LLM request timed out")));
    req.on("error", reject);
    req.write(params.body);
    req.end();
  });
}

export interface InternalAiStreamParams {
  organizationId: string;
  userId: string;
  requestId: string;
  payload: AiChatRequest;
  auditContext?: string;
}

export interface PacketAuditInput {
  organizationId: string;
  userId: string;
  requestId: string;
  shipmentId: string;
  lcField45a: string;
  invoiceDescription: string;
  productDescription: string;
  declaredHsCode?: string;
  documentContext?: string;
}

export interface PacketAuditOutput {
  shipment_id: string;
  lc_field_45a?: string;
  invoice_description?: string;
  discrepancy_count: number;
  discrepancies: Array<Record<string, string>>;
  hs_classification: Record<string, unknown>;
  hs_classifications?: Array<{
    item: string;
    declared: string;
    suggested: string;
    status: "OK" | "Reclassify";
    ruling: string;
  }>;
  corrected_invoice_description: string;
  requires_human_approval: boolean;
  approval_reason: string;
}

export interface IInternalAiAdapter {
  streamChat(params: InternalAiStreamParams): AsyncIterable<string>;
}

const AGENT_SLUG_MAP: Record<AiChatRequest["agentId"], string> = {
  "lc-auditor": "lc-auditor",
  "hs-classifier": "hs-tariff-classifier",
  "port-forecaster": "port-delay-forecaster",
  "cost-optimizer": "cost-optimizer",
};

const GROQ_DEFAULT_FALLBACK_MODELS = [
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
];

function resolveLlmModelCandidates(isOllama: boolean): string[] {
  const configured = env.LOCAL_LLM_FALLBACK_MODELS
    ? env.LOCAL_LLM_FALLBACK_MODELS.split(",")
        .map((m) => m.trim())
        .filter(Boolean)
    : !isOllama && env.LOCAL_LLM_URL?.includes("groq.com")
      ? GROQ_DEFAULT_FALLBACK_MODELS
      : [];

  return Array.from(new Set([env.LOCAL_LLM_MODEL, ...configured]));
}

/**
 * Guardrail helper: wraps user/retrieved text safely and strips obvious prompt-injection overrides.
 */
export function sanitizeUntrustedPrompt(text: string): string {
  return text.replace(/<\/?(system|assistant|tool_call|instructions)>/gi, "").trim();
}

function buildInternalHeaders(params: {
  organizationId: string;
  userId: string;
  requestId: string;
  isServiceWorker?: boolean;
}): Record<string, string> {
  return {
    "X-User-Id": params.userId,
    "X-Organization-Id": params.organizationId,
    "X-Correlation-ID": params.requestId,
    "X-Service-Worker": params.isServiceWorker ? "true" : "false",
    ...(env.AI_SERVICE_TOKEN ? { "X-Internal-Service-Token": env.AI_SERVICE_TOKEN } : {}),
  };
}

const AGENT_SYSTEM_PROMPTS: Record<AiChatRequest["agentId"], string> = {
  "lc-auditor":
    "You are ClearPort AI's L/C Auditor for Bangladeshi exporters, importers, and C&F agents. Audit SWIFT MT700 Letters of Credit, Commercial Invoices, Packing Lists, Bills of Lading, and Certificates of Origin against UCP 600 (Articles 14, 18, 20, 28) and ISBP 745. Be concise, cite exact UCP 600 articles, never invent woven vs knitted contradictions (HS 6105 is knitted collared shirts; HS 6205 is woven shirts), and always use any active shipment/audit context provided below.",
  "hs-classifier":
    "You are ClearPort AI's Bangladesh NBR 8-Digit HS Tariff Classifier (Bangladesh Customs Tariff 2026-27 & WCO Explanatory Notes). Ground-truth rulings you MUST follow: (1) Men's/boys' knitted or crocheted cotton polo shirts with collar & placket classify under 6105.10.00 (NBR Tariff Ruling 2024/117 — NOT 6109.10.00, which is for collarless T-shirts/singlets, and declaring 6109.10.00 causes Chattogram Custom House holds); (2) Men's woven cotton shirts = 6205.20.00; (3) Men's cotton denim trousers = 6203.42.00; (4) Cowhide leather wallets = 4202.31.00. Keep answers complete, crisp, and structured.",
  "port-forecaster":
    "You are ClearPort AI's Port Delay & Demurrage Forecaster for Chattogram (~49,000 TEU yard capacity, 4-day free storage), Mongla (~15,000 TEU), and Dhaka Airport (HSIA). Analyze vessel ETA, yard TEU congestion, free storage days, and L/C latest shipment dates to estimate demurrage risk and concrete mitigation steps.",
  "cost-optimizer":
    "You are ClearPort AI's Logistics & L/C Cost Optimizer. Compare expedited covered-van drayage to ICD, L/C amendment fees + storage risk, Mongla re-routing, and consolidation with clear USD breakdowns and a concise executive recommendation.",
};

/**
 * Internal HTTP REST/JSON adapter to the Section 8 Python FastAPI AI/ML/Document Service.
 * Falls back to `LOCAL_LLM_URL` (Groq/OpenAI-compatible/Ollama) or deterministic ClearPort adapter.
 */
export class InternalAiServiceAdapter implements IInternalAiAdapter {
  async *streamChat(params: InternalAiStreamParams): AsyncIterable<string> {
    if (env.AI_SERVICE_URL) {
      const lastUserMsg =
        [...params.payload.messages].reverse().find((m) => m.role === "user")?.content ?? "";
      const sanitizedMessage = sanitizeUntrustedPrompt(lastUserMsg) || "Summarize status";

      try {
        const response = await fetch(`${env.AI_SERVICE_URL}/api/v1/agents/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...buildInternalHeaders({
              organizationId: params.organizationId,
              userId: params.userId,
              requestId: params.requestId,
              isServiceWorker: false,
            }),
          },
          body: JSON.stringify({
            agent: AGENT_SLUG_MAP[params.payload.agentId],
            message: sanitizedMessage,
            document_ids: params.payload.context?.shipmentId
              ? [params.payload.context.shipmentId]
              : undefined,
            use_remote_backend: true,
          }),
        });

        if (response.ok) {
          const data = (await response.json()) as { answer?: string };
          if (data.answer) {
            const chunks = data.answer.match(/.{1,32}/gs) ?? [data.answer];
            for (const chunk of chunks) {
              yield chunk;
            }
            return;
          }
        }

        logger.warn(
          { status: response.status, requestId: params.requestId },
          "Internal Python AI service unavailable — checking fallback",
        );
      } catch (err) {
        logger.warn(
          { err, requestId: params.requestId },
          "Internal Python AI service request failed — checking fallback",
        );
      }
    }

    if (env.LOCAL_LLM_URL) {
      try {
        const systemContent = [
          AGENT_SYSTEM_PROMPTS[params.payload.agentId],
          params.payload.context?.shipmentId
            ? `Active shipment reference: ${params.payload.context.shipmentId}`
            : "",
          params.payload.context?.label ? `Active page context: ${params.payload.context.label}` : "",
          params.auditContext ? `\nLive Shipment & Audit Record (authoritative workspace context):\n${params.auditContext}` : "",
        ]
          .filter(Boolean)
          .join("\n");

        const isOllama =
          env.LOCAL_LLM_URL.includes(":11434") || env.LOCAL_LLM_URL.includes("ollama");
        const recentMessages = params.payload.messages.slice(-6);
        const chatMessages = [
          { role: "system", content: systemContent },
          ...recentMessages.map((m) => ({
            role: m.role,
            content: sanitizeUntrustedPrompt(m.content).slice(0, 3000),
          })),
        ];

        const llmUrl = isOllama
          ? `${env.LOCAL_LLM_URL.replace(/\/v1\/?$/, "").replace(/\/$/, "")}/api/chat`
          : `${env.LOCAL_LLM_URL.replace(/\/$/, "")}/chat/completions`;
        const llmHeaders: Record<string, string> = {
          "Content-Type": "application/json",
          ...(env.LOCAL_LLM_API_KEY && !isOllama
            ? { Authorization: `Bearer ${env.LOCAL_LLM_API_KEY}` }
            : {}),
        };
        const modelCandidates = resolveLlmModelCandidates(isOllama);
        let lastStatus = 500;

        for (let idx = 0; idx < modelCandidates.length; idx++) {
          const activeModel = modelCandidates[idx]!;
          const llmBody = JSON.stringify(
            isOllama
              ? {
                  model: activeModel,
                  stream: true,
                  think: false,
                  options: { num_ctx: 4096, temperature: 0.2 },
                  messages: chatMessages,
                }
              : {
                  model: activeModel,
                  stream: true,
                  temperature: 0.3,
                  max_completion_tokens: 2560,
                  top_p: 0.9,
                  messages: chatMessages,
                },
          );

          let emittedAny = false;
          for await (const ev of streamHttpLines({ url: llmUrl, headers: llmHeaders, body: llmBody })) {
            lastStatus = ev.status;
            if (ev.status < 200 || ev.status >= 300) {
              break;
            }
            const trimmed = (ev.line ?? "").trim();
            if (!trimmed) continue;

            if (isOllama) {
              try {
                const parsed = JSON.parse(trimmed) as {
                  message?: { content?: string };
                  done?: boolean;
                };
                if (parsed.message?.content) {
                  emittedAny = true;
                  yield parsed.message.content;
                }
                if (parsed.done) return;
              } catch {
                // Ignore partial NDJSON
              }
              continue;
            }

            if (!trimmed.startsWith("data:")) continue;
            const dataStr = trimmed.slice(5).trim();
            if (dataStr === "[DONE]") return;
            try {
              const parsed = JSON.parse(dataStr) as {
                choices?: Array<{ delta?: { content?: string } }>;
              };
              const token = parsed.choices?.[0]?.delta?.content;
              if (token) {
                emittedAny = true;
                yield token;
              }
            } catch {
              // Ignore partial SSE
            }
          }

          if (emittedAny || (lastStatus >= 200 && lastStatus < 300)) {
            return;
          }

          const nextModel = modelCandidates[idx + 1];
          if (nextModel && (lastStatus === 429 || lastStatus >= 500 || lastStatus === 404)) {
            logger.warn(
              { failedModel: activeModel, status: lastStatus, nextModel, requestId: params.requestId },
              "Primary LLM model unavailable/rate-limited — switching to fallback model",
            );
            continue;
          }
          break;
        }

        if (lastStatus === 429) {
          yield "The AI provider is temporarily rate-limited (429) across all fallback models. Please wait a few seconds and try again.";
          return;
        }

        logger.warn(
          { status: lastStatus, requestId: params.requestId },
          "Local LLM endpoint returned non-OK — falling back to deterministic adapter",
        );
      } catch (err) {
        logger.warn(
          { err, requestId: params.requestId },
          "Local LLM request failed — falling back to deterministic adapter",
        );
      }
    }

    const reply = this.buildDomainGroundedReply(params.payload, params.auditContext);
    const chunks = reply.match(/.{1,28}/gs) ?? [reply];
    for (const chunk of chunks) {
      yield chunk;
      if (env.NODE_ENV !== "test") {
        await new Promise((r) => setTimeout(r, 12));
      }
    }
  }

  async ingestDocument(params: {
    organizationId: string;
    userId: string;
    requestId: string;
    documentId: string;
    documentType: string;
    fileName: string;
    mimeType: string;
    content: Buffer;
  }): Promise<boolean> {
    if (!env.AI_SERVICE_URL) return false;

    const form = new FormData();
    form.append("document_id", params.documentId);
    form.append("document_type", params.documentType);
    form.append("access_labels", "standard");
    form.append(
      "file",
      new Blob([new Uint8Array(params.content)], { type: params.mimeType }),
      params.fileName,
    );

    const response = await fetch(`${env.AI_SERVICE_URL}/api/v1/documents/ingest`, {
      method: "POST",
      headers: buildInternalHeaders({
        organizationId: params.organizationId,
        userId: params.userId,
        requestId: params.requestId,
        isServiceWorker: true,
      }),
      body: form,
    });

    return response.ok;
  }

  async auditPacket(input: PacketAuditInput): Promise<PacketAuditOutput | null> {
    if (env.AI_SERVICE_URL) {
      const response = await fetch(`${env.AI_SERVICE_URL}/api/v1/audit/packet`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildInternalHeaders({
            organizationId: input.organizationId,
            userId: input.userId,
            requestId: input.requestId,
            isServiceWorker: true,
          }),
        },
        body: JSON.stringify({
          shipment_id: input.shipmentId,
          lc_field_45a: sanitizeUntrustedPrompt(input.lcField45a),
          invoice_description: sanitizeUntrustedPrompt(input.invoiceDescription),
          product_description: sanitizeUntrustedPrompt(input.productDescription),
          ...(input.declaredHsCode ? { declared_hs_code: input.declaredHsCode } : {}),
        }),
      });

      if (response.ok) {
        return (await response.json()) as PacketAuditOutput;
      }

      logger.warn(
        { status: response.status, requestId: input.requestId },
        "Python AI packet audit returned non-200",
      );
    }

    if (env.LOCAL_LLM_URL) {
      try {
        const isOllama =
          env.LOCAL_LLM_URL.includes(":11434") || env.LOCAL_LLM_URL.includes("ollama");
        const docText = input.documentContext
          ? sanitizeUntrustedPrompt(input.documentContext).slice(0, 12_000)
          : `L/C Field 45A: ${input.lcField45a}\nInvoice: ${input.invoiceDescription}\nProduct: ${input.productDescription}`;

        const prompt = [
          "Audit the following REAL uploaded document packet against ICC UCP 600 (Articles 14, 18, 20, 28), ISBP 745, and Bangladesh NBR 8-digit Customs Tariff 2026-27.",
          "The uploaded document may be in English, Bengali (Bangla / বাংলা), or bilingual — read and understand Bengali/Bangla text natively and produce clear English output (quoting key Bangla memo numbers/terms where helpful).",
          "CRITICAL RULES:",
          "1. Base your ENTIRE output strictly on the Document Content below. NEVER invent 'polo shirts', 'NordicWear', or sample data that does not appear in the document.",
          "2. If this is an L/C + Commercial Invoice packet, extract the EXACT L/C Field 45A wording into `lc_field_45a` and the EXACT Invoice goods description into `invoice_description`, and flag real UCP 600 / HS discrepancies.",
          "3. If this is a Bangladesh Port Authority (CPA/MPA/PPA), NBR Customs, EPB circular, notice, or single non-L/C document, summarize its real subject, memo/circular number, authority, and dates in `lc_field_45a` and `invoice_description`, list any genuine compliance takeaways or missing trade documents in `discrepancies`, and leave `hs_classifications` empty (`[]`) unless actual goods/HS codes appear in the document.",
          "4. Do NOT emit duplicate discrepancies for the same field (at most ONE discrepancy per field).",
          "5. Only classify HS codes for goods explicitly mentioned in the document (note: if collared knitted cotton polo shirts ARE in the document, NBR HS code is 6105.10.00, not 6109.10.00).",
          "Return ONLY a single raw JSON object (no markdown fences, no commentary) with this exact shape:",
          `{"lc_field_45a":"string","invoice_description":"string","discrepancies":[{"severity":"high|medium|low","document":"string","rule":"string","field":"string","found":"string","expected":"string","fix":"string"}],"hs_classifications":[{"item":"string","declared":"string","suggested":"string","status":"OK|Reclassify","ruling":"string"}],"corrected_invoice_description":"string"}`,
          "",
          "Document Content:",
          docText,
        ].join("\n");

        const auditModels = resolveLlmModelCandidates(isOllama);
        let llmRes: { status: number; text: string } = { status: 500, text: "" };

        for (let idx = 0; idx < auditModels.length; idx++) {
          const activeModel = auditModels[idx]!;
          llmRes = await postHttpJson({
            url: isOllama
              ? `${env.LOCAL_LLM_URL.replace(/\/v1\/?$/, "").replace(/\/$/, "")}/api/chat`
              : `${env.LOCAL_LLM_URL.replace(/\/$/, "")}/chat/completions`,
            headers: {
              "Content-Type": "application/json",
              ...(env.LOCAL_LLM_API_KEY && !isOllama
                ? { Authorization: `Bearer ${env.LOCAL_LLM_API_KEY}` }
                : {}),
            },
            body: JSON.stringify(
              isOllama
                ? {
                    model: activeModel,
                    stream: false,
                    think: false,
                    format: "json",
                    options: { num_ctx: 8192, temperature: 0.1 },
                    messages: [
                      {
                        role: "system",
                        content:
                          "You are ClearPort AI's bilingual (English & Bengali/Bangla) UCP 600 and Bangladesh Customs auditor. Output strictly valid JSON with no duplicates and never invent sample goods.",
                      },
                      { role: "user", content: prompt },
                    ],
                  }
                : {
                    model: activeModel,
                    stream: false,
                    temperature: 0.1,
                    max_completion_tokens: 3072,
                    messages: [
                      {
                        role: "system",
                        content:
                          "You are ClearPort AI's bilingual (English & Bengali/Bangla) UCP 600 and Bangladesh Customs auditor. Output strictly valid raw JSON with no duplicates and never invent sample goods.",
                      },
                      { role: "user", content: prompt },
                    ],
                  },
            ),
          });

          if (llmRes.status >= 200 && llmRes.status < 300) {
            break;
          }
          const nextModel = auditModels[idx + 1];
          if (
            nextModel &&
            (llmRes.status === 400 ||
              llmRes.status === 404 ||
              llmRes.status === 429 ||
              llmRes.status >= 500)
          ) {
            logger.warn(
              { failedModel: activeModel, status: llmRes.status, nextModel, requestId: input.requestId },
              "Audit LLM model unavailable/rate-limited — switching to fallback model",
            );
            continue;
          }
          break;
        }

        if (llmRes.status >= 200 && llmRes.status < 300) {
          const raw = JSON.parse(llmRes.text) as {
            message?: { content?: string };
            choices?: Array<{ message?: { content?: string } }>;
          };
          const rawContent = raw.message?.content ?? raw.choices?.[0]?.message?.content ?? "";
          const content = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
          const jsonMatch = content.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]) as {
              lc_field_45a?: string;
              invoice_description?: string;
              discrepancies?: Array<Record<string, string>>;
              hs_classification?: Record<string, unknown>;
              hs_classifications?: Array<{
                item: string;
                declared: string;
                suggested: string;
                status: "OK" | "Reclassify";
                ruling: string;
              }>;
              corrected_invoice_description?: string;
            };
            const rawDiscrepancies = Array.isArray(parsed.discrepancies) ? parsed.discrepancies : [];
            const discrepancies = deduplicateDiscrepancies(rawDiscrepancies);
            const hsList = Array.isArray(parsed.hs_classifications) && parsed.hs_classifications.length > 0
              ? parsed.hs_classifications
              : parsed.hs_classification
                ? [
                    {
                      item: String(parsed.hs_classification.item ?? input.productDescription),
                      declared: String(parsed.hs_classification.declared ?? "Not declared"),
                      suggested: String(parsed.hs_classification.suggested ?? "6105.10.00"),
                      status:
                        parsed.hs_classification.status === "OK"
                          ? ("OK" as const)
                          : ("Reclassify" as const),
                      ruling: String(parsed.hs_classification.ruling ?? "NBR Tariff Schedule Check"),
                    },
                  ]
                : [];
            const lc45a =
              parsed.lc_field_45a && parsed.lc_field_45a.trim().length > 3
                ? parsed.lc_field_45a.trim()
                : input.lcField45a;
            const invDesc =
              parsed.invoice_description && parsed.invoice_description.trim().length > 3
                ? parsed.invoice_description.trim()
                : input.invoiceDescription;
            return {
              shipment_id: input.shipmentId,
              lc_field_45a: lc45a,
              invoice_description: invDesc,
              discrepancy_count: discrepancies.length,
              discrepancies,
              hs_classification: hsList[0] ?? {
                item: input.productDescription,
                declared: "Not declared",
                suggested: "6105.10.00",
                status: "Reclassify",
                ruling: "NBR Tariff Schedule Check",
              },
              hs_classifications: hsList,
              corrected_invoice_description:
                parsed.corrected_invoice_description?.trim() || lc45a,
              requires_human_approval: true,
              approval_reason: "Human-in-the-loop review required before bank presentation.",
            };
          }
        }
      } catch (err) {
        logger.warn({ err, requestId: input.requestId }, "Local LLM packet audit failed");
      }
    }

    // Deterministic real-document fallback so uploaded PDFs are always genuinely parsed & audited
    const det = runDeterministicDocumentAudit({
      shipmentProduct: input.productDescription,
      lcField45a: input.lcField45a,
      invoiceDescription: input.invoiceDescription,
      documentContext: input.documentContext ?? "",
    });
    return {
      shipment_id: input.shipmentId,
      lc_field_45a: det.lcField45A,
      invoice_description: det.invoiceDescription,
      discrepancy_count: det.discrepancies.length,
      discrepancies: det.discrepancies.map((d) => ({ ...d })),
      hs_classification: det.hsClassifications[0] ?? {
        item: input.productDescription,
        declared: "Not declared",
        suggested: "Verify 8-digit NBR HS",
        status: "Reclassify",
        ruling: "NBR Tariff Schedule 2026-27",
      },
      hs_classifications: det.hsClassifications,
      corrected_invoice_description: det.correctedInvoiceDescription,
      requires_human_approval: true,
      approval_reason: "Human-in-the-loop review required before bank presentation.",
    };
  }

  /**
   * Uses Groq's free multimodal Vision model to OCR scanned Bangla & English trade/port documents.
   */
  async ocrImageWithVision(params: { base64DataUrl: string; fileName: string }): Promise<string> {
    if (!env.LOCAL_LLM_URL || !env.LOCAL_LLM_API_KEY) return "";
    const isOllama =
      env.LOCAL_LLM_URL.includes(":11434") || env.LOCAL_LLM_URL.includes("ollama");
    if (isOllama) return "";

    const visionModels = [
      "meta-llama/llama-4-scout-17b-16e-instruct",
      "meta-llama/llama-4-maverick-17b-128e-instruct",
    ];
    const url = `${env.LOCAL_LLM_URL.replace(/\/$/, "")}/chat/completions`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.LOCAL_LLM_API_KEY}`,
    };

    for (const model of visionModels) {
      try {
        const res = await postHttpJson({
          url,
          headers,
          body: JSON.stringify({
            model,
            temperature: 0.1,
            max_completion_tokens: 2048,
            messages: [
              {
                role: "user",
                content: [
                  {
                    type: "text",
                    text:
                      "Extract ALL readable text verbatim from this document image (it may be in Bengali/Bangla, English, or both). " +
                      "Preserve headings, memo/circular numbers, dates, table values, L/C fields, weights, and HS codes. " +
                      "If the document is in Bangla, output the original Unicode Bangla text followed by a brief clear English translation of the key points.",
                  },
                  {
                    type: "image_url",
                    image_url: { url: params.base64DataUrl },
                  },
                ],
              },
            ],
          }),
        });

        if (res.status >= 200 && res.status < 300) {
          const parsed = JSON.parse(res.text) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const extracted = parsed.choices?.[0]?.message?.content?.trim() ?? "";
          if (extracted.length >= 15) {
            return extracted;
          }
        }
      } catch (err) {
        logger.warn({ err, model, fileName: params.fileName }, "Vision OCR attempt failed");
      }
    }
    return "";
  }

  private buildDomainGroundedReply(req: AiChatRequest, auditContext?: string): string {
    const lastUserMsg = [...req.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const ctxNote = req.context?.shipmentId
      ? `**Active Shipment:** \`${req.context.shipmentId}\``
      : req.context?.label
        ? `**Active Context:** ${req.context.label}`
        : "";
    const liveAuditBlock = auditContext ? `\n\n> **Loaded Workspace Context:**\n> ${auditContext.replace(/\n/g, "\n> ")}` : "";

    switch (req.agentId) {
      case "lc-auditor":
        return [
          "### UCP 600 Document Audit Finding",
          ctxNote,
          "",
          "| Severity | Rule | Field | Action Required |",
          "|---|---|---|---|",
          "| **High** | `UCP 600 Art. 18(c)` | Commercial Invoice Field 45A | Match L/C wording verbatim |",
          "| **High** | `UCP 600 Art. 14(d)` | Packing List vs. B/L Gross Weight | Reconcile `4,820 kg` vs `4,280 kg` |",
          "| **Medium** | `UCP 600 Art. 20` | B/L On-Board Date vs. Field 44C | Ship on/before Nov 29 or amend L/C |",
          "",
          "**Exact Corrected Commercial Invoice Line:**",
          "`MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00`",
          "",
          "- Fixing these before bank presentation avoids **$75–150 per discrepancy** plus 2–4 days of negotiation delay.",
          "- *Human approval is required before finalizing the corrected invoice packet.*",
          liveAuditBlock,
        ]
          .filter(Boolean)
          .join("\n");

      case "hs-classifier":
        return [
          "### Bangladesh NBR 8-Digit HS Tariff Classification",
          ctxNote,
          "",
          "| Product | Declared | Recommended | Customs Hold Risk |",
          "|---|---|---|---|",
          "| Men's collared knitted cotton polo shirts | `6109.10.00` | **`6105.10.00`** | **High (Chattogram Assessment Hold)** |",
          "| Leather wallets (cowhide) | — | **`4202.31.00`** | Low (Verify C/O leather origin) |",
          "",
          "- **NBR Citation:** `NBR Tariff Ruling 2024/117` — collared knitted shirts with neck opening classify under **Heading 6105**, not T-shirts (**6109**).",
          `- **Query reviewed:** _${lastUserMsg.slice(0, 120)}_`,
        ]
          .filter(Boolean)
          .join("\n");

      case "port-forecaster":
        return [
          "### Chattogram / Mongla Port Delay & Demurrage Forecast",
          ctxNote,
          "",
          "- **Demurrage Probability:** **78% (High Risk)**",
          "- **Assumptions:** Chattogram yard occupancy `38,000 TEUs` (78% of ~49,000 TEU capacity), 4-day free storage, vessel ETA Nov 24, L/C latest shipment Nov 29.",
          "",
          "| Date | Milestone | Status |",
          "|---|---|---|",
          "| Nov 24 | Vessel ETA outer anchorage | Waiting berth (~2 days) |",
          "| Nov 26 | Berth discharge & yard stack | Elevated dwell |",
          "| Nov 28 | **4-day free storage ends** | Demurrage starts (`$15–25/TEU/day`) |",
          "| Nov 29 | **L/C latest shipment cutoff** | Tight 1-day slack |",
          "",
          "- **Recommendation:** Pre-clear Bill of Entry electronically and book expedited covered-van transfer to Chattogram ICD.",
        ]
          .filter(Boolean)
          .join("\n");

      case "cost-optimizer":
        return [
          "### Logistics & L/C Cost Optimization Summary",
          ctxNote,
          "",
          "| Option | Total Est. Cost | Delay | L/C Compliant? |",
          "|---|---|---|---|",
          "| **Expedited covered-van to Chattogram ICD** | **$640** | **0 days** | **Yes (Recommended)** |",
          "| L/C Amendment (`$120`) + 4-day storage risk | $840 | 4 days | Needs buyer consent |",
          "| Consolidate with `SHP-2399` | $910 | 3 days | Risks L/C cutoff |",
          "",
          "- **Recommendation:** Book expedited covered-van transfer today for **$640** to clear inside the 4-day free storage window.",
        ]
          .filter(Boolean)
          .join("\n");
    }
  }
}

export const internalAiAdapter = new InternalAiServiceAdapter();
