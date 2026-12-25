import { createRequire } from "node:module";
import zlib from "node:zlib";

type PdfParseConstructor = new (opts: { data: Uint8Array }) => {
  getText(): Promise<{ text: string; total?: number; pages?: unknown[] }>;
  destroy(): Promise<void>;
};

let cachedPdfParse: PdfParseConstructor | null = null;

function ensurePdfDomPolyfills(): void {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.DOMMatrix === "undefined") {
    g.DOMMatrix = class DOMMatrix {
      a = 1;
      b = 0;
      c = 0;
      d = 1;
      e = 0;
      f = 0;
      constructor(init?: number[] | string) {
        if (Array.isArray(init) && init.length >= 6) {
          [this.a, this.b, this.c, this.d, this.e, this.f] = init as [
            number,
            number,
            number,
            number,
            number,
            number,
          ];
        }
      }
      multiplySelf() {
        return this;
      }
      preMultiplySelf() {
        return this;
      }
      translateSelf() {
        return this;
      }
      scaleSelf() {
        return this;
      }
      invertSelf() {
        return this;
      }
    };
  }
  if (typeof g.ImageData === "undefined") {
    g.ImageData = class ImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        this.data = new Uint8ClampedArray(Math.max(0, width * height * 4));
      }
    };
  }
  if (typeof g.Path2D === "undefined") {
    g.Path2D = class Path2D {
      addPath() {}
    };
  }
}

function getPdfParseClass(): PdfParseConstructor {
  if (!cachedPdfParse) {
    ensurePdfDomPolyfills();
    const require = createRequire(import.meta.url);
    const mod = require("pdf-parse") as { PDFParse: PdfParseConstructor };
    cachedPdfParse = mod.PDFParse;
  }
  return cachedPdfParse;
}

export interface ExtractedUploadedDoc {
  fileName: string;
  mimeType: string;
  pages: number;
  needsOcr: boolean;
  extractedText: string;
  detectedDocType: string;
  parsedFields: ParsedTradePacketFields;
}

export interface ParsedTradePacketFields {
  lcField45A?: string;
  invoiceDescription?: string;
  packingListGrossWeightKg?: number;
  billOfLadingGrossWeightKg?: number;
  lcLatestShipmentDate?: string;
  blOnBoardDate?: string;
  declaredHsCodes: string[];
  buyer?: string;
  product?: string;
  port?: string;
  shipmentReference?: string;
  valueUsd?: number;
  isPortOrCustomsCircular?: boolean;
}

export interface DeterministicAuditDiscrepancy {
  severity: "high" | "medium" | "low";
  document: string;
  rule: string;
  field: string;
  found: string;
  expected: string;
  fix: string;
}

export interface DeterministicHsItem {
  item: string;
  declared: string;
  suggested: string;
  status: "OK" | "Reclassify";
  ruling: string;
}

export interface DeterministicAuditResult {
  lcField45A: string;
  invoiceDescription: string;
  correctedInvoiceDescription: string;
  discrepancies: DeterministicAuditDiscrepancy[];
  hsClassifications: DeterministicHsItem[];
}

function sanitizeExtractedPdfText(raw: string): { text: string; needsOcr: boolean } {
  // Strip PDF font-encoding control characters (common in Unicode Bangla PDFs) while preserving newlines/tabs
  const stripped = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  const cleaned = stripped.replace(/\s+/g, " ").trim();
  if (cleaned.length < 20) {
    return { text: "", needsOcr: true };
  }
  const symbolNoise = (cleaned.match(/[$<>{}\\|~^`[\]]/g) ?? []).length;
  const noiseRatio = symbolNoise / cleaned.length;
  const readableWords = (cleaned.match(/[A-Za-z\u0980-\u09FF]{2,}/g) ?? []).length;
  if (noiseRatio > 0.08 || readableWords < 4) {
    return { text: "", needsOcr: true };
  }
  return { text: stripped.trim().slice(0, 60_000), needsOcr: false };
}

/**
 * Extracts embedded JPEG images (DCTDecode streams) from scanned image-only PDFs
 * without requiring native canvas/poppler binaries on serverless runtimes.
 */
function extractEmbeddedJpegsFromPdf(buffer: Buffer, maxImages = 2): Buffer[] {
  const images: Buffer[] = [];
  const soi = Buffer.from([0xff, 0xd8, 0xff]);
  const eoi = Buffer.from([0xff, 0xd9]);
  const endstreamMarker = Buffer.from("endstream");

  let searchFrom = 0;
  while (images.length < maxImages && searchFrom < buffer.length) {
    const start = buffer.indexOf(soi, searchFrom);
    if (start === -1) break;

    const streamEnd = buffer.indexOf(endstreamMarker, start + 3);
    const searchLimit = streamEnd !== -1 ? streamEnd : buffer.length;
    const end = buffer.lastIndexOf(eoi, searchLimit);
    if (end <= start) {
      searchFrom = start + 3;
      continue;
    }

    const jpeg = buffer.subarray(start, end + 2);
    // Skip tiny logos/thumbnails (< 4 KB) and overly large images (> 3.5 MB)
    if (jpeg.length >= 4_000 && jpeg.length <= 3_500_000) {
      images.push(Buffer.from(jpeg));
    }
    searchFrom = end + 2;
  }
  return images;
}

/**
 * Minimal dependency-free DOCX (OOXML ZIP) word/document.xml text extractor
 * using Node's built-in zlib so no extra npm dependencies are required.
 */
function extractDocxText(buffer: Buffer): string {
  const targetName = "word/document.xml";
  let offset = 0;
  while (offset + 30 <= buffer.length) {
    // Local file header signature: 0x04034b50
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;
    const compressionMethod = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const fileNameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buffer.subarray(nameStart, nameStart + fileNameLen).toString("utf8");
    const dataStart = nameStart + fileNameLen + extraLen;
    if (name === targetName && compressedSize > 0 && dataStart + compressedSize <= buffer.length) {
      const slice = buffer.subarray(dataStart, dataStart + compressedSize);
      const xmlBuf = compressionMethod === 8 ? zlib.inflateRawSync(slice) : slice;
      const xml = xmlBuf.toString("utf8");
      return xml
        .replace(/<\/w:p>/g, "\n")
        .replace(/<\/w:tr>/g, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/[ \t]+/g, " ")
        .replace(/\n\s+/g, "\n")
        .trim()
        .slice(0, 60_000);
    }
    if (compressedSize === 0) break;
    offset = dataStart + compressedSize;
  }
  return "";
}

export function detectDocumentType(fileName: string, text: string): string {
  const name = fileName.toLowerCase();
  const header = text.slice(0, 380).toLowerCase();
  const full = `${name} ${text.slice(0, 2500)}`.toLowerCase();

  // 1. Check explicit filename prefix or document header first (avoids false positives from "L/C Reference" inside invoices/B/Ls)
  if (/^coo[_-]|certificate\s+of\s+origin/i.test(name) || /certificate\s+of\s+origin/i.test(header)) {
    return "Certificate of Origin";
  }
  if (/^(?:bl|awb)[_-]|bill[_ -]of[_ -]lading/i.test(name) || /bill\s+of\s+lading|air\s+waybill/i.test(header)) {
    return "Bill of Lading";
  }
  if (/^pl[_-]|packing[_ -]list/i.test(name) || /packing\s+list/i.test(header)) {
    return "Packing List";
  }
  if (/^ci[_-]|commercial[_ -]invoice/i.test(name) || /commercial\s+invoice|proforma\s+invoice/i.test(header)) {
    return "Commercial Invoice";
  }
  if (/^lc[_-]|mt\s*700|letter[_ -]of[_ -]credit/i.test(name) || /mt\s*700|documentary\s+credit|letter\s+of\s+credit|:45a:/i.test(header)) {
    return "SWIFT MT700 Letter of Credit";
  }
  if (
    /^(?:cpa|mpa|ppa|nbr|epb)[_-]/i.test(name) ||
    /chattogram port authority|mongla port|payra port|national board of revenue|customs act|sro|circular/i.test(
      full,
    )
  ) {
    return "Bangladesh Port / Customs Circular";
  }

  // 2. Fallback body scan
  if (/shipped on board|ocean vessel|port of discharge/i.test(full)) return "Bill of Lading";
  if (/export promotion bureau|gsp form|rex/i.test(full)) return "Certificate of Origin";
  if (/net weight|gross weight|carton range/i.test(full)) return "Packing List";
  if (/:45a:|field 45a|irrevocable credit/i.test(full)) return "SWIFT MT700 Letter of Credit";
  return "Commercial Invoice";
}

function parseWeightKg(text: string): number | undefined {
  const m = text.match(/gross\s*weight[^0-9]{0,25}([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:kg|kgs)?/i);
  if (!m?.[1]) return undefined;
  const val = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(val) && val > 0 ? val : undefined;
}

function extractLineAfterLabel(text: string, patterns: RegExp[]): string | undefined {
  for (const re of patterns) {
    const m = text.match(re);
    const val = m?.[1]?.replace(/\s+/g, " ").trim();
    if (val && val.length >= 4) {
      return val.slice(0, 320);
    }
  }
  return undefined;
}

export function parseFieldsFromPacketFiles(
  files: Array<{ documentType: string; fileName: string; extractedText?: string }>,
): ParsedTradePacketFields {
  const hsSet = new Set<string>();
  let lcField45A: string | undefined;
  let invoiceDescription: string | undefined;
  let packingListGrossWeightKg: number | undefined;
  let billOfLadingGrossWeightKg: number | undefined;
  let lcLatestShipmentDate: string | undefined;
  let blOnBoardDate: string | undefined;
  let buyer: string | undefined;
  let product: string | undefined;
  let port: string | undefined;
  let shipmentReference: string | undefined;
  let valueUsd: number | undefined;
  let circularCount = 0;

  for (const f of files) {
    const text = (f.extractedText ?? "").trim();
    if (!text) continue;

    const kind = `${f.documentType} ${f.fileName}`.toLowerCase();

    for (const m of text.matchAll(/\b(\d{4}\.\d{2}\.\d{2})\b/g)) {
      if (m[1]) hsSet.add(m[1]);
    }

    if (!shipmentReference) {
      const refM = text.match(/\b(SHP-[A-Z0-9-]{3,16})\b/i);
      if (refM?.[1]) shipmentReference = refM[1].toUpperCase();
    }
    if (!buyer) {
      buyer = extractLineAfterLabel(text, [
        /(?:Applicant|Consignee|Buyer|Importer)\s*[:\-]\s*([^\n\r;]{3,100})/i,
      ]);
    }
    if (!port) {
      if (/mongla/i.test(text)) port = "Mongla";
      else if (/dhaka\s*(?:airport|hsia)|hazrat\s*shahjalal/i.test(text)) port = "Dhaka Airport";
      else if (/chattogram|chittagong/i.test(text)) port = "Chattogram";
    }
    if (!valueUsd) {
      const valM = text.match(
        /(?:Total\s*(?:FOB|CIF|Invoice)?\s*(?:Value|Amount)|Credit\s*Amount|:32B:)[^0-9]{0,20}(?:USD|US\$|\$)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
      );
      if (valM?.[1]) {
        const parsedVal = Number(valM[1].replace(/,/g, ""));
        if (Number.isFinite(parsedVal) && parsedVal >= 100) valueUsd = Math.round(parsedVal);
      }
    }

    if (/letter of credit|mt700|\blc\b|lc_/i.test(kind) || /:45a:/i.test(text)) {
      lcField45A =
        lcField45A ??
        extractLineAfterLabel(text, [
          /:45A:\s*(?:Description of Goods(?: and\/or Services)?\s*[:\-]?\s*)?([^\n\r]{6,280})/i,
          /Field\s*45A[^:\n\r]*[:\-]\s*([^\n\r]{6,280})/i,
          /Description of Goods\s*[:\-]\s*([^\n\r]{6,280})/i,
        ]);
      lcLatestShipmentDate =
        lcLatestShipmentDate ??
        extractLineAfterLabel(text, [
          /:44C:\s*(?:Latest Date of Shipment\s*[:\-]?\s*)?([^\n\r]{4,40})/i,
          /Latest\s*(?:Date of\s*)?Shipment\s*[:\-]\s*([^\n\r]{4,40})/i,
        ]);
    }

    if (/commercial invoice|invoice|\bci[_-]/i.test(kind)) {
      invoiceDescription =
        invoiceDescription ??
        extractLineAfterLabel(text, [
          /(?:Goods\s*Description|Description\s*of\s*Goods|Item\s*Description|Product\s*Description)\s*[:\-]\s*([^\n\r]{6,280})/i,
        ]);
    }

    if (/packing list|\bpl[_-]/i.test(kind)) {
      packingListGrossWeightKg = packingListGrossWeightKg ?? parseWeightKg(text);
    }

    if (/bill of lading|\bbl[_-]/i.test(kind)) {
      billOfLadingGrossWeightKg = billOfLadingGrossWeightKg ?? parseWeightKg(text);
      blOnBoardDate =
        blOnBoardDate ??
        extractLineAfterLabel(text, [
          /(?:Shipped\s*on\s*Board\s*Date|On[\s-]*Board\s*Date|Date\s*of\s*Issue)\s*[:\-]\s*([^\n\r]{4,40})/i,
        ]);
    }

    if (/circular|port|customs|sro|nbr|cpa|mpa|ppa|epb/i.test(kind)) {
      circularCount += 1;
    }
  }

  product = product ?? lcField45A ?? invoiceDescription;

  return {
    lcField45A,
    invoiceDescription,
    packingListGrossWeightKg,
    billOfLadingGrossWeightKg,
    lcLatestShipmentDate,
    blOnBoardDate,
    declaredHsCodes: Array.from(hsSet),
    buyer,
    product,
    port,
    shipmentReference,
    valueUsd,
    isPortOrCustomsCircular:
      circularCount > 0 && circularCount === files.length && !lcField45A && !invoiceDescription,
  };
}

export async function extractUploadedDocument(
  file: {
    buffer: Buffer;
    originalname: string;
    mimetype: string;
  },
  opts?: {
    ocrImage?: (base64DataUrl: string) => Promise<string>;
  },
): Promise<ExtractedUploadedDoc> {
  let extractedText = "";
  let pages = 1;
  let needsOcr = false;

  const lowerName = file.originalname.toLowerCase();
  const isPdf = file.mimetype === "application/pdf" || lowerName.endsWith(".pdf");
  const isDocx =
    file.mimetype === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    lowerName.endsWith(".docx");
  const isImage =
    file.mimetype.startsWith("image/") ||
    /\.(png|jpe?g|webp)$/i.test(lowerName);

  if (isImage) {
    const mime = file.mimetype.startsWith("image/") ? file.mimetype : "image/jpeg";
    if (opts?.ocrImage && file.buffer.length <= 4_000_000) {
      const dataUrl = `data:${mime};base64,${file.buffer.toString("base64")}`;
      extractedText = (await opts.ocrImage(dataUrl)).trim().slice(0, 60_000);
    }
    needsOcr = extractedText.length < 15;
  } else if (isPdf) {
    const PDFParse = getPdfParseClass();
    let parser: InstanceType<PdfParseConstructor> | null = null;
    try {
      parser = new PDFParse({ data: new Uint8Array(file.buffer) });
      const parsed = await parser.getText();
      const rawText = (parsed.text ?? "").replace(/--\s*\d+\s*of\s*\d+\s*--/g, "").trim();
      const sanitized = sanitizeExtractedPdfText(rawText);
      extractedText = sanitized.text;
      needsOcr = sanitized.needsOcr;
      pages = parsed.total ?? parsed.pages?.length ?? 1;
    } finally {
      await parser?.destroy().catch(() => {});
    }

    // If scanned / legacy-Bangla PDF has no readable text, try Vision OCR on embedded JPEG pages
    if (needsOcr && opts?.ocrImage) {
      const jpegs = extractEmbeddedJpegsFromPdf(file.buffer, 2);
      const ocrParts: string[] = [];
      for (const jpeg of jpegs) {
        const dataUrl = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
        const pageText = (await opts.ocrImage(dataUrl)).trim();
        if (pageText) ocrParts.push(pageText);
      }
      if (ocrParts.length > 0) {
        extractedText = ocrParts.join("\n\n").slice(0, 60_000);
        needsOcr = false;
      }
    }
  } else if (isDocx) {
    extractedText = extractDocxText(file.buffer);
    needsOcr = extractedText.length < 20;
  } else {
    extractedText = file.buffer.toString("utf8").trim().slice(0, 60_000);
    needsOcr = extractedText.length < 10;
  }

  const detectedDocType = detectDocumentType(file.originalname, extractedText);
  const parsedFields = parseFieldsFromPacketFiles([
    { documentType: detectedDocType, fileName: file.originalname, extractedText },
  ]);

  return {
    fileName: file.originalname,
    mimeType: file.mimetype,
    pages,
    needsOcr,
    extractedText,
    detectedDocType,
    parsedFields,
  };
}

export function deduplicateDiscrepancies<
  T extends { document?: string; field?: string; rule?: string; severity?: string },
>(items: T[]): T[] {
  const rank: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const byKey = new Map<string, T>();
  for (const item of items) {
    const fieldNorm = (item.field ?? "field").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const isGoodsDesc = /description|45a|goods/.test(fieldNorm);
    const key = isGoodsDesc
      ? "goods-description-45a"
      : `${(item.document ?? "").toLowerCase().trim()}::${fieldNorm}`;
    const existing = byKey.get(key);
    if (
      !existing ||
      (rank[item.severity ?? "medium"] ?? 1) > (rank[existing.severity ?? "medium"] ?? 1)
    ) {
      byKey.set(key, item);
    }
  }
  return Array.from(byKey.values());
}

function classifyHsDeterministic(text: string, declaredCodes: string[]): DeterministicHsItem[] {
  const lower = text.toLowerCase();
  const items: DeterministicHsItem[] = [];

  if (/polo\s*shirt|collared\s*knit|knitted.*shirt/i.test(lower)) {
    const declared = declaredCodes.find((c) => c.startsWith("61")) ?? "6109.10.00";
    const ok = declared === "6105.10.00";
    items.push({
      item: "Men's 100% cotton knitted polo shirts",
      declared,
      suggested: "6105.10.00",
      status: ok ? "OK" : "Reclassify",
      ruling:
        "NBR Tariff Ruling 2024/117 & WCO HS Heading 6105 — collared knitted cotton shirts with placket fall under 6105.10.00 (not T-shirts 6109.10.00).",
    });
  } else if (/denim|trouser|jeans/i.test(lower)) {
    const declared = declaredCodes.find((c) => c.startsWith("62")) ?? "6203.42.00";
    const ok = declared === "6203.42.00";
    items.push({
      item: "Men's cotton denim trousers",
      declared,
      suggested: "6203.42.00",
      status: ok ? "OK" : "Reclassify",
      ruling: "Bangladesh Customs Tariff 2026-27 Heading 6203.42.00 — woven cotton trousers.",
    });
  } else if (/leather\s*wallet|cowhide\s*wallet|leather\s*goods/i.test(lower)) {
    const declared = declaredCodes.find((c) => c.startsWith("42")) ?? "4202.31.00";
    const ok = declared === "4202.31.00";
    items.push({
      item: "Cowhide leather wallets",
      declared,
      suggested: "4202.31.00",
      status: ok ? "OK" : "Reclassify",
      ruling: "Bangladesh Customs Tariff Heading 4202.31.00 — articles normally carried in pocket with outer surface of leather.",
    });
  } else if (/bedsheet|home\s*textile|linen/i.test(lower)) {
    const declared = declaredCodes.find((c) => c.startsWith("63")) ?? "6302.31.00";
    items.push({
      item: "Woven cotton bedsheets",
      declared,
      suggested: "6302.31.00",
      status: declared === "6302.31.00" ? "OK" : "Reclassify",
      ruling: "Bangladesh Customs Tariff Heading 6302.31.00 — bed linen of cotton.",
    });
  } else if (/jute|hessian|sacking/i.test(lower)) {
    const declared = declaredCodes.find((c) => c.startsWith("53") || c.startsWith("63")) ?? "6305.10.00";
    items.push({
      item: "Jute sacks and bags",
      declared,
      suggested: "6305.10.00",
      status: declared === "6305.10.00" ? "OK" : "Reclassify",
      ruling: "Bangladesh Customs Tariff Heading 6305.10.00 — sacks and bags of jute.",
    });
  } else if (declaredCodes.length > 0) {
    for (const code of declaredCodes.slice(0, 4)) {
      items.push({
        item: "Declared tariff line item",
        declared: code,
        suggested: code,
        status: "OK",
        ruling: "Matches declared 8-digit Bangladesh Customs Tariff format; verify NBR schedule notes.",
      });
    }
  } else {
    items.push({
      item: "General trade commodity",
      declared: "Not declared",
      suggested: "Verify 8-digit NBR HS",
      status: "Reclassify",
      ruling: "No 8-digit HS code was explicitly detected in the uploaded text; declare per Bangladesh Customs Tariff 2026-27.",
    });
  }

  return items;
}

function tryParseDateMs(raw?: string): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/(\d+)(st|nd|rd|th)/i, "$1").trim();
  const parsed = Date.parse(cleaned);
  return Number.isNaN(parsed) ? null : parsed;
}

export function runDeterministicDocumentAudit(params: {
  shipmentProduct: string;
  lcField45a: string;
  invoiceDescription: string;
  documentContext: string;
}): DeterministicAuditResult {
  const text = params.documentContext || `${params.lcField45a}\n${params.invoiceDescription}`;

  // Split combined "[DocumentType - FileName]\n..." sections cleanly so L/C and Invoice fields don't cross-match
  const sectionFiles: Array<{ documentType: string; fileName: string; extractedText: string }> = [];
  const sectionRegex = /\[([^\]\n-]+?)\s*-\s*([^\]\n]+?)\]\n([\s\S]*?)(?=\n\n\[[^\]\n]+? - [^\]\n]+?\]\n|$)/g;
  for (const m of text.matchAll(sectionRegex)) {
    sectionFiles.push({
      documentType: (m[1] ?? "").trim(),
      fileName: (m[2] ?? "").trim(),
      extractedText: (m[3] ?? "").trim(),
    });
  }
  const parsed =
    sectionFiles.length > 0
      ? parseFieldsFromPacketFiles(sectionFiles)
      : parseFieldsFromPacketFiles([
          { documentType: "SWIFT MT700 Letter of Credit", fileName: "lc.txt", extractedText: text },
        ]);

  const lc45a = parsed.lcField45A ?? params.lcField45a;
  const invDesc = parsed.invoiceDescription ?? params.invoiceDescription;
  const discrepancies: DeterministicAuditDiscrepancy[] = [];

  if (
    lc45a &&
    invDesc &&
    lc45a.trim().toLowerCase() !== invDesc.trim().toLowerCase() &&
    !/not extracted|pending/i.test(lc45a)
  ) {
    discrepancies.push({
      severity: "high",
      document: "Commercial Invoice",
      rule: "UCP 600 Art. 18(c)",
      field: "Goods description (Field 45A)",
      found: invDesc,
      expected: lc45a,
      fix: "Update the Commercial Invoice goods description to correspond strictly with L/C Field 45A wording.",
    });
  }

  // Check Packing List vs B/L gross weight mismatch
  const plWeight = parsed.packingListGrossWeightKg;
  const blWeight = parsed.billOfLadingGrossWeightKg;
  if (plWeight && blWeight && Math.abs(plWeight - blWeight) >= 1) {
    discrepancies.push({
      severity: "high",
      document: "Packing List",
      rule: "UCP 600 Art. 14(d)",
      field: "Gross weight",
      found: `${plWeight.toLocaleString("en-US")} kg`,
      expected: `${blWeight.toLocaleString("en-US")} kg (Bill of Lading)`,
      fix: "Reconcile Packing List gross weight with the carrier Bill of Lading before bank presentation.",
    });
  }

  // Check L/C Field 44C latest shipment date vs B/L on-board date
  const latestMs = tryParseDateMs(parsed.lcLatestShipmentDate);
  const onBoardMs = tryParseDateMs(parsed.blOnBoardDate);
  if (latestMs && onBoardMs && onBoardMs > latestMs) {
    discrepancies.push({
      severity: "medium",
      document: "Bill of Lading",
      rule: "UCP 600 Art. 20(a)(ii)",
      field: "Shipped on board date",
      found: parsed.blOnBoardDate ?? "After cutoff",
      expected: `On or before ${parsed.lcLatestShipmentDate} (Field 44C)`,
      fix: "Request an L/C Field 44C shipment date amendment from the issuing bank or verify carrier on-board endorsement.",
    });
  }

  const hsClassifications = classifyHsDeterministic(
    text.length > 20 ? text : params.shipmentProduct,
    parsed.declaredHsCodes,
  );

  for (const hs of hsClassifications) {
    if (hs.status === "Reclassify" && hs.declared !== "Not declared") {
      discrepancies.push({
        severity: "medium",
        document: "Commercial Invoice",
        rule: "Bangladesh NBR Customs Tariff 2026-27",
        field: "8-digit HS Code",
        found: hs.declared,
        expected: hs.suggested,
        fix: `Reclassify '${hs.item}' from ${hs.declared} to ${hs.suggested} to avoid Chattogram Custom House assessment hold.`,
      });
    }
  }

  return {
    lcField45A: lc45a || params.shipmentProduct.toUpperCase(),
    invoiceDescription: invDesc || params.shipmentProduct,
    correctedInvoiceDescription: lc45a || params.shipmentProduct.toUpperCase(),
    discrepancies: deduplicateDiscrepancies(discrepancies),
    hsClassifications,
  };
}
