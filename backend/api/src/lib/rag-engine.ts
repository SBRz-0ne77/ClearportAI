import crypto from "node:crypto";
import { logger } from "./logger.js";
import { isDatabaseEnabled, prisma, withOrgContext } from "./prisma.js";
import { LATEST_PORT_SNAPSHOT } from "../repositories/store.js";

export interface RagRetrievedChunk {
  chunk_id: string;
  document_id: string;
  organization_id: string;
  document_type: string;
  page_number: number;
  text: string;
  score: number;
  access_labels: string[];
  metadata: Record<string, string>;
}

interface InMemoryRagChunk {
  id: string;
  organizationId: string;
  shipmentReference: string;
  documentType: string;
  fileName: string;
  chunkIndex: number;
  content: string;
  embedding: number[];
}

const EMBEDDING_DIM = 768;
const CHUNK_SIZE_CHARS = 1200;
const CHUNK_OVERLAP_CHARS = 180;

const inMemoryChunksByOrg = new Map<string, InMemoryRagChunk[]>();

const REFERENCE_TRADE_KNOWLEDGE: Array<{
  id: string;
  documentId: string;
  documentType: string;
  text: string;
  metadata: Record<string, string>;
}> = [
  {
    id: "ref-ucp600-art18",
    documentId: "ICC-UCP-600",
    documentType: "compliance_rule",
    text: "ICC UCP 600 Article 18(c): The description of the goods, services or performance in a commercial invoice must correspond with that appearing in the credit (SWIFT MT700 Field 45A). Word mismatches trigger bank discrepancy fees ($75–$150).",
    metadata: { authority: "ICC UCP 600", article: "18(c)", source: "ICC UCP 600 Art. 18(c)" },
  },
  {
    id: "ref-ucp600-art14",
    documentId: "ICC-UCP-600",
    documentType: "compliance_rule",
    text: "ICC UCP 600 Article 14(d): Data in a document must not conflict with data in that document, any other stipulated document (such as Packing List vs. Bill of Lading gross weight), or the Letter of Credit.",
    metadata: { authority: "ICC UCP 600", article: "14(d)", source: "ICC UCP 600 Art. 14(d)" },
  },
  {
    id: "ref-ucp600-art20",
    documentId: "ICC-UCP-600",
    documentType: "compliance_rule",
    text: "ICC UCP 600 Article 20: Ocean Bill of Lading shipped-on-board date must be on or before the Latest Date of Shipment in L/C Field 44C; otherwise the presentation is late and requires an L/C amendment.",
    metadata: { authority: "ICC UCP 600", article: "20", source: "ICC UCP 600 Art. 20" },
  },
  {
    id: "ref-ucp600-art10",
    documentId: "ICC-UCP-600",
    documentType: "compliance_rule",
    text: "ICC UCP 600 Article 10: A Letter of Credit can neither be amended nor cancelled without the agreement of the issuing bank, the confirming bank (if any), and the beneficiary. Formal amendments are transmitted via SWIFT MT707.",
    metadata: { authority: "ICC UCP 600", article: "10", source: "ICC UCP 600 Art. 10" },
  },
  {
    id: "ref-ucp600-art28",
    documentId: "ICC-UCP-600",
    documentType: "compliance_rule",
    text: "ICC UCP 600 Article 28: Governs insurance documents and coverage (minimum 110% of CIF/CIP value when unspecified). Article 28 applies strictly to marine/cargo insurance and never to Bills of Lading.",
    metadata: { authority: "ICC UCP 600", article: "28", source: "ICC UCP 600 Art. 28" },
  },
  {
    id: "ref-isbp821-desc",
    documentId: "ICC-ISBP-821",
    documentType: "compliance_rule",
    text: "ICC ISBP 821 (Paragraph C3-C5): Commercial invoice descriptions must reflect the exact goods actually shipped and correspond to L/C Field 45A; omitting material qualifiers such as '100% cotton' or 'knitted' creates a bank discrepancy.",
    metadata: { authority: "ICC ISBP 821", article: "C3-C5", source: "ICC ISBP 821 §C3-C5" },
  },
  {
    id: "ref-nbr-hs-6105",
    documentId: "NBR-TARIFF-2026",
    documentType: "hs_tariff_rule",
    text: "Bangladesh NBR Tariff Ruling 2024/117 (Schedule 2026-27): Men's or boys' knitted/crocheted cotton polo shirts with collar & placket classify under HS 6105.10.00 (NOT 6109.10.00, which covers collarless T-shirts/singlets). Declaring 6109.10.00 causes Chattogram Custom House holds.",
    metadata: { authority: "NBR Bangladesh Customs", hs_code: "6105.10.00", source: "NBR Ruling 2024/117" },
  },
  {
    id: "ref-nbr-hs-6109",
    documentId: "NBR-TARIFF-2026",
    documentType: "hs_tariff_rule",
    text: "Bangladesh Customs Tariff HS 6109.10.00: Collarless T-shirts, singlets, and other vests, knitted or crocheted, of cotton (without collar opening/placket).",
    metadata: { authority: "NBR Bangladesh Customs", hs_code: "6109.10.00", source: "NBR Schedule 6109.10.00" },
  },
  {
    id: "ref-nbr-hs-6203",
    documentId: "NBR-TARIFF-2026",
    documentType: "hs_tariff_rule",
    text: "Bangladesh Customs Tariff HS 6203.42.00: Men's or boys' woven cotton trousers, denim jeans, bib and brace overalls, breeches and shorts.",
    metadata: { authority: "NBR Bangladesh Customs", hs_code: "6203.42.00", source: "NBR Schedule 6203.42.00" },
  },
  {
    id: "ref-nbr-hs-6204",
    documentId: "NBR-TARIFF-2026",
    documentType: "hs_tariff_rule",
    text: "Bangladesh Customs Tariff HS 6204.62.00: Women's or girls' woven cotton trousers, denim jeans, breeches and shorts (Note: 6204.42.00 is women's cotton dresses, NOT trousers/jeans).",
    metadata: { authority: "NBR Bangladesh Customs", hs_code: "6204.62.00", source: "NBR Schedule 6204.62.00" },
  },
  {
    id: "ref-nbr-hs-6205",
    documentId: "NBR-TARIFF-2026",
    documentType: "hs_tariff_rule",
    text: "Bangladesh Customs Tariff HS 6205.20.00: Men's or boys' woven cotton shirts (non-knitted formal or casual button-down shirts).",
    metadata: { authority: "NBR Bangladesh Customs", hs_code: "6205.20.00", source: "NBR Schedule 6205.20.00" },
  },
  {
    id: "ref-nbr-hs-6302",
    documentId: "NBR-TARIFF-2026",
    documentType: "hs_tariff_rule",
    text: "Bangladesh Customs Tariff HS 6302.31.00: Woven cotton bed linen and bedsheets (home textiles exported from Bangladesh to EU/Japan/US).",
    metadata: { authority: "NBR Bangladesh Customs", hs_code: "6302.31.00", source: "NBR Schedule 6302.31.00" },
  },
  {
    id: "ref-nbr-hs-6305",
    documentId: "NBR-TARIFF-2026",
    documentType: "hs_tariff_rule",
    text: "Bangladesh Customs Tariff HS 6305.10.00: Sacks and bags of jute or other textile bast fibres of heading 5303.",
    metadata: { authority: "NBR Bangladesh Customs", hs_code: "6305.10.00", source: "NBR Schedule 6305.10.00" },
  },
  {
    id: "ref-nbr-hs-4202",
    documentId: "NBR-TARIFF-2026",
    documentType: "hs_tariff_rule",
    text: "Bangladesh Customs Tariff HS 4202.31.00: Cowhide leather wallets and pocket articles with outer surface of leather; verify EPB Certificate of Origin (REX/GSP) tannery provenance.",
    metadata: { authority: "NBR Bangladesh Customs", hs_code: "4202.31.00", source: "NBR Schedule 4202.31.00" },
  },
  {
    id: "ref-epb-export-docs",
    documentId: "EPB-BD-EXPORT-GUIDE",
    documentType: "export_checklist",
    text: "Bangladesh Garment Export Checklist (EPB / Bangladesh Bank / ASYCUDA): Required documents include ERC, Bangladesh Bank EXP Form, SWIFT MT700 L/C or Sales Contract, Commercial Invoice, Packing List, Ocean Bill of Lading or Air Waybill, Shipping Bill (ASYCUDA World), Utilization Declaration (UD from BGMEA/BKMEA for bonded raw materials), and EPB Certificate of Origin (EU REX statement for Germany/EU EBA duty-free access). চট্টগ্রাম বন্দর থেকে পোশাক রপ্তানির জন্য EXP, ERC, L/C, Commercial Invoice, Packing List, Bill of Lading, Shipping Bill, BGMEA/BKMEA UD এবং EPB Certificate of Origin (REX) প্রয়োজন।",
    metadata: { authority: "Export Promotion Bureau (EPB)", country: "Bangladesh", source: "EPB Bangladesh Export Checklist" },
  },
  {
    id: "ref-cpa-port-ops",
    documentId: "CPA-OPERATIONS",
    documentType: "port_advisory",
    text: `Chattogram Port Authority (CPA): Container yard capacity ~${LATEST_PORT_SNAPSHOT.yardCapacityTeu.toLocaleString("en-US")} TEUs, free storage window ${LATEST_PORT_SNAPSHOT.freeStorageDays} days, avg turnaround ${LATEST_PORT_SNAPSHOT.avgTurnaroundDays} days. Expedited covered-van ICD drayage helps avoid escalating demurrage slabs. Mongla Port (~15,000 TEUs) offers ~2.5-2.9d turnaround; Dhaka Airport (HSIA) offers ~1.2-1.5d clearance.`,
    metadata: { authority: "Chattogram Port Authority", port: "Chattogram", source: "CPA / MPA / HSIA Port Advisory" },
  },
];

/**
 * Deterministic 768-dimensional L2-normalized signed-hash embedding.
 * Matches DocumentChunk.embedding vector(768) in schema.prisma with zero model download latency.
 */
export function computeHashEmbedding768(text: string): number[] {
  const vec = new Float32Array(EMBEDDING_DIM);
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9.\u0980-\u09ff]+/)
    .filter((t) => t.length >= 2);

  for (const tok of tokens) {
    const digest = crypto.createHash("sha256").update(tok).digest();
    const idx = digest.readUInt32LE(0) % EMBEDDING_DIM;
    const sign = digest[4]! % 2 === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign;
  }

  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    normSq += vec[i]! * vec[i]!;
  }
  const norm = Math.sqrt(normSq);
  const out = new Array<number>(EMBEDDING_DIM);
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    out[i] = norm > 0 ? Number((vec[i]! / norm).toFixed(6)) : 0;
  }
  return out;
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return Math.max(0, Math.min(1, dot));
}

function lexicalOverlapScore(query: string, text: string): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9.\u0980-\u09ff]+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return 0.2;
  const hay = text.toLowerCase();
  let hits = 0;
  for (const tok of tokens) {
    if (hay.includes(tok)) hits += 1;
  }
  return hits / tokens.length;
}

export function chunkDocumentText(text: string): string[] {
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];
  if (cleaned.length <= CHUNK_SIZE_CHARS) return [cleaned];

  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length) {
    let end = Math.min(cleaned.length, start + CHUNK_SIZE_CHARS);
    if (end < cleaned.length) {
      const lastBreak = Math.max(cleaned.lastIndexOf("\n", end), cleaned.lastIndexOf(". ", end));
      if (lastBreak > start + 400) {
        end = lastBreak + 1;
      }
    }
    const piece = cleaned.slice(start, end).trim();
    if (piece.length > 0) chunks.push(piece);
    if (end >= cleaned.length) break;
    start = Math.max(end - CHUNK_OVERLAP_CHARS, start + 200);
  }
  return chunks;
}

function mapDocTypeToPrismaEnum(
  label: string,
):
  | "letter_of_credit"
  | "commercial_invoice"
  | "packing_list"
  | "bill_of_lading"
  | "certificate_of_origin"
  | "shipping_bill"
  | "other" {
  const l = label.toLowerCase();
  if (l.includes("letter of credit") || l.includes("mt700")) return "letter_of_credit";
  if (l.includes("invoice")) return "commercial_invoice";
  if (l.includes("packing")) return "packing_list";
  if (l.includes("bill of lading") || l.includes("waybill")) return "bill_of_lading";
  if (l.includes("origin")) return "certificate_of_origin";
  if (l.includes("shipping bill")) return "shipping_bill";
  return "other";
}

export const ragEngine = {
  /**
   * Chunks, embeds (768-dim), and persists uploaded packet documents into
   * PostgreSQL DocumentChunk (pgvector + RLS) or the tenant-scoped in-memory vector store.
   */
  async indexPacketDocuments(params: {
    organizationId: string;
    shipmentDbId?: string | null;
    shipmentReference: string;
    files: Array<{ documentType: string; fileName: string; extractedText?: string }>;
  }): Promise<{ indexedChunks: number }> {
    const validFiles = params.files.filter((f) => (f.extractedText ?? "").trim().length >= 10);
    if (validFiles.length === 0) return { indexedChunks: 0 };

    const shipmentDbId = params.shipmentDbId;
    if (!isDatabaseEnabled() || !shipmentDbId) {
      const existing = inMemoryChunksByOrg.get(params.organizationId) ?? [];
      // Replace previous chunks for the same shipmentReference so re-audits stay fresh
      const retained = existing.filter((c) => c.shipmentReference !== params.shipmentReference);
      let added = 0;

      for (const f of validFiles) {
        const textChunks = chunkDocumentText(f.extractedText ?? "");
        textChunks.forEach((piece, idx) => {
          const content = `[${f.documentType} · ${f.fileName} · ${params.shipmentReference}]\n${piece}`;
          retained.push({
            id: `${params.shipmentReference}-${f.fileName}-c${idx + 1}`,
            organizationId: params.organizationId,
            shipmentReference: params.shipmentReference,
            documentType: f.documentType,
            fileName: f.fileName,
            chunkIndex: idx + 1,
            content,
            embedding: computeHashEmbedding768(content),
          });
          added += 1;
        });
      }

      inMemoryChunksByOrg.set(params.organizationId, retained);
      return { indexedChunks: added };
    }

    // PostgreSQL + pgvector persistence under strict organization RLS
    let added = 0;
    try {
      await withOrgContext(params.organizationId, async (tx) => {
        for (const f of validFiles) {
          const safeName = f.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180);
          const docRow = await tx.tradeDocument.create({
            data: {
              organizationId: params.organizationId,
              shipmentId: shipmentDbId,
              documentType: mapDocTypeToPrismaEnum(f.documentType),
              fileName: safeName,
              mimeType: safeName.toLowerCase().endsWith(".pdf") ? "application/pdf" : "text/plain",
              fileSizeBytes: Buffer.byteLength(f.extractedText ?? "", "utf8"),
              storageKey: `${params.organizationId}/${params.shipmentReference}/rag-${crypto.randomUUID().slice(0, 8)}-${safeName}`,
              extractionStatus: "completed",
              metadata: {
                shipmentReference: params.shipmentReference,
                documentTypeLabel: f.documentType,
              },
            },
          });

          const textChunks = chunkDocumentText(f.extractedText ?? "");
          for (let idx = 0; idx < textChunks.length; idx++) {
            const content = `[${f.documentType} · ${f.fileName} · ${params.shipmentReference}]\n${textChunks[idx]}`;
            const chunkId = crypto.randomUUID();
            const vecLiteral = `[${computeHashEmbedding768(content).join(",")}]`;
            try {
              await tx.$executeRaw`
                INSERT INTO "DocumentChunk" ("id", "organizationId", "documentId", "chunkIndex", "content", "accessLabel", "embedding", "createdAt")
                VALUES (${chunkId}::uuid, ${params.organizationId}::uuid, ${docRow.id}::uuid, ${idx + 1}, ${content}, 'standard', ${vecLiteral}::vector, NOW())
              `;
            } catch {
              // Fallback without vector cast if pgvector extension is unavailable on target DB
              await tx.documentChunk.create({
                data: {
                  id: chunkId,
                  organizationId: params.organizationId,
                  documentId: docRow.id,
                  chunkIndex: idx + 1,
                  content,
                  accessLabel: "standard",
                },
              });
            }
            added += 1;
          }
        }
      });
    } catch (err) {
      logger.warn({ err, shipmentReference: params.shipmentReference }, "RAG chunk indexing failed; continuing audit");
    }

    return { indexedChunks: added };
  },

  /**
   * Hybrid semantic (768-dim cosine) + lexical tenant-scoped RAG retrieval across:
   * 1. Organization's uploaded DocumentChunk rows (pgvector / in-memory)
   * 2. Seeded Bangladesh NBR HsTariffRule table (PostgreSQL)
   * 3. Curated ICC UCP 600 & CPA trade reference knowledge
   */
  async retrieve(params: {
    organizationId?: string | null;
    query: string;
    topK?: number;
    shipmentReference?: string;
    documentIds?: string[] | null;
  }): Promise<RagRetrievedChunk[]> {
    const topK = Math.min(Math.max(params.topK ?? 5, 1), 15);
    const query = params.query.trim();
    const queryVec = computeHashEmbedding768(query);
    const orgId = params.organizationId ?? "public-reference";
    const candidates: RagRetrievedChunk[] = [];

    // 1. Tenant-scoped uploaded DocumentChunks (strictly isolated by organizationId!)
    if (params.organizationId) {
      // Include in-memory tenant chunks (used in dev mode and for standalone chat-attached personal PDFs)
      const orgChunks = inMemoryChunksByOrg.get(params.organizationId) ?? [];
      for (const c of orgChunks) {
        if (
          params.documentIds &&
          params.documentIds.length > 0 &&
          !params.documentIds.includes(c.shipmentReference) &&
          !params.documentIds.includes(c.fileName)
        ) {
          continue;
        }
        const sim = cosineSimilarity(queryVec, c.embedding);
        const lex = lexicalOverlapScore(query, c.content);
        const shipmentBoost =
          params.shipmentReference && c.shipmentReference === params.shipmentReference ? 0.25 : 0;
        const score = Number(Math.min(1, 0.45 * sim + 0.55 * lex + shipmentBoost).toFixed(4));
        candidates.push({
          chunk_id: c.id,
          document_id: c.shipmentReference,
          organization_id: params.organizationId,
          document_type: c.documentType,
          page_number: c.chunkIndex,
          text: c.content,
          score,
          access_labels: ["standard"],
          metadata: {
            source: `${c.documentType} - ${c.fileName} (Chunk ${c.chunkIndex})`,
            file_name: c.fileName,
            shipment_reference: c.shipmentReference,
          },
        });
      }

      if (isDatabaseEnabled()) {
        try {
          const rows = await withOrgContext(params.organizationId, async (tx) =>
            tx.documentChunk.findMany({
              where: { organizationId: params.organizationId! },
              include: { document: { include: { shipment: true } } },
              orderBy: { createdAt: "desc" },
              take: 80,
            }),
          );
          for (const row of rows) {
            const shpRef = row.document.shipment.shipmentReference;
            if (
              params.documentIds &&
              params.documentIds.length > 0 &&
              !params.documentIds.includes(shpRef) &&
              !params.documentIds.includes(row.document.fileName)
            ) {
              continue;
            }
            const chunkVec = computeHashEmbedding768(row.content);
            const sim = cosineSimilarity(queryVec, chunkVec);
            const lex = lexicalOverlapScore(query, row.content);
            const shipmentBoost = params.shipmentReference && shpRef === params.shipmentReference ? 0.25 : 0;
            const score = Number(Math.min(1, 0.45 * sim + 0.55 * lex + shipmentBoost).toFixed(4));
            candidates.push({
              chunk_id: row.id,
              document_id: shpRef,
              organization_id: params.organizationId,
              document_type: row.document.documentType,
              page_number: row.chunkIndex,
              text: row.content,
              score,
              access_labels: [row.accessLabel],
              metadata: {
                source: `${row.document.documentType} - ${row.document.fileName} (Chunk ${row.chunkIndex})`,
                file_name: row.document.fileName,
                shipment_reference: shpRef,
              },
            });
          }
        } catch (err) {
          logger.warn({ err }, "Database DocumentChunk retrieval failed; using reference fallback");
        }
      }
    }

    // 2. Seeded PostgreSQL HsTariffRule table (when DB enabled)
    if (isDatabaseEnabled()) {
      try {
        const rules = await prisma.hsTariffRule.findMany({ take: 50 });
        for (const r of rules) {
          const formattedCode =
            r.hsCode.length === 8
              ? `${r.hsCode.slice(0, 4)}.${r.hsCode.slice(4, 6)}.${r.hsCode.slice(6, 8)}`
              : r.hsCode;
          const text = `Bangladesh NBR HS ${formattedCode} (${r.scheduleVersion}): ${r.description}. ${r.technicalNotes ?? ""}`.trim();
          const lex = lexicalOverlapScore(query, text);
          const sim = cosineSimilarity(queryVec, computeHashEmbedding768(text));
          const score = Number(Math.min(1, 0.4 * sim + 0.6 * lex).toFixed(4));
          candidates.push({
            chunk_id: `hs-rule-${r.id}`,
            document_id: `NBR-${formattedCode}`,
            organization_id: orgId,
            document_type: "hs_tariff_rule",
            page_number: 1,
            text,
            score,
            access_labels: ["standard"],
            metadata: {
              source: `NBR Tariff ${formattedCode} (${r.scheduleVersion})`,
              hs_code: formattedCode,
            },
          });
        }
      } catch (err) {
        logger.warn({ err }, "HsTariffRule lookup failed");
      }
    }

    // 3. Authoritative ICC UCP 600, NBR & CPA Reference Knowledge
    for (const ref of REFERENCE_TRADE_KNOWLEDGE) {
      const lex = lexicalOverlapScore(query, ref.text);
      const sim = cosineSimilarity(queryVec, computeHashEmbedding768(ref.text));
      const score = Number(Math.min(1, 0.35 * sim + 0.65 * lex).toFixed(4));
      candidates.push({
        chunk_id: ref.id,
        document_id: ref.documentId,
        organization_id: orgId,
        document_type: ref.documentType,
        page_number: 1,
        text: ref.text,
        score,
        access_labels: ["standard"],
        metadata: ref.metadata,
      });
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates.slice(0, topK);
  },

  formatGroundedContext(chunks: RagRetrievedChunk[]): string {
    if (chunks.length === 0) return "";
    return chunks
      .map((c) => {
        const label = c.metadata.source ?? `${c.document_type} (${c.document_id})`;
        return `[Source: ${label} | relevance=${c.score}]\n${c.text.slice(0, 900)}`;
      })
      .join("\n\n");
  },

  async getStatus(organizationId: string): Promise<{
    backend: "pgvector" | "in-memory";
    embeddingDimension: number;
    indexedChunks: number;
    indexedDocuments: number;
    hsTariffRules: number;
    referenceKnowledgeChunks: number;
  }> {
    if (!isDatabaseEnabled()) {
      const orgChunks = inMemoryChunksByOrg.get(organizationId) ?? [];
      const docNames = new Set(orgChunks.map((c) => `${c.shipmentReference}:${c.fileName}`));
      return {
        backend: "in-memory",
        embeddingDimension: EMBEDDING_DIM,
        indexedChunks: orgChunks.length,
        indexedDocuments: docNames.size,
        hsTariffRules: 3,
        referenceKnowledgeChunks: REFERENCE_TRADE_KNOWLEDGE.length,
      };
    }

    const [indexedChunks, indexedDocuments, hsTariffRules] = await Promise.all([
      withOrgContext(organizationId, (tx) => tx.documentChunk.count({ where: { organizationId } })),
      withOrgContext(organizationId, (tx) => tx.tradeDocument.count({ where: { organizationId } })),
      prisma.hsTariffRule.count(),
    ]);

    return {
      backend: "pgvector",
      embeddingDimension: EMBEDDING_DIM,
      indexedChunks,
      indexedDocuments,
      hsTariffRules,
      referenceKnowledgeChunks: REFERENCE_TRADE_KNOWLEDGE.length,
    };
  },
};
