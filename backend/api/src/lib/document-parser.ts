import { createRequire } from "node:module";
import zlib from "node:zlib";

type PdfParseConstructor = {
  new (opts: { data: Uint8Array }): {
    getText(): Promise<{ text: string; total?: number; pages?: unknown[] }>;
    destroy(): Promise<void>;
  };
  setWorker?: (workerSrc: string) => void;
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
    try {
      const workerMod = require("pdf-parse/worker") as { getData?: () => string };
      if (typeof mod.PDFParse.setWorker === "function" && typeof workerMod.getData === "function") {
        mod.PDFParse.setWorker(workerMod.getData());
      }
    } catch {
      // Ignore if inline worker helper is unavailable
    }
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
  parserUsed: "pdf-parse" | "pure-node-pdf" | "docx-xml" | "utf8";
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
  // Strip non-printable ASCII control bytes (preserving \t, \n, \r) and Unicode replacement chars
  const withoutControl = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uFFFD]/g, "");
  const cleaned = withoutControl.replace(/\s+/g, " ").trim();
  if (cleaned.length < 20) {
    return { text: "", needsOcr: true };
  }
  const symbolNoise = (cleaned.match(/[$<>{}\\|~^`[\]]/g) ?? []).length;
  const noiseRatio = symbolNoise / cleaned.length;
  const nonSpace = cleaned.replace(/\s+/g, "");
  const alphaNumCount = (nonSpace.match(/[A-Za-z0-9\u0980-\u09FF]/g) ?? []).length;
  const alphaRatio = alphaNumCount / Math.max(1, nonSpace.length);
  const readableWords = (cleaned.match(/[A-Za-z\u0980-\u09FF]{2,}/g) ?? []).length;
  if (noiseRatio > 0.08 || alphaRatio < 0.35 || readableWords < 4) {
    return { text: "", needsOcr: true };
  }
  return { text: withoutControl.trim().slice(0, 60_000), needsOcr: false };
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

/**
 * Zero-dependency pure-Node PDF text extractor fallback.
 * Decompresses /FlateDecode content streams via built-in zlib and parses PDF
 * BT...ET text operators (Tj, TJ, ', "), literal strings, and UTF-16BE/ASCII hex strings.
 * Prevents 400 crashes on Vercel Serverless when pdfjs-dist worker files are not traced.
 */
function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (next === "\r" || next === "\n") {
      if (next === "\r" && raw[i + 1] === "\n") i++;
    } else if (next >= "0" && next <= "7") {
      let oct = next;
      for (let k = 0; k < 2 && i + 1 < raw.length; k++) {
        const d = raw[i + 1]!;
        if (d >= "0" && d <= "7") {
          oct += d;
          i++;
        } else {
          break;
        }
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += next;
    }
  }
  return out;
}

function decodePdfHexString(hex: string): string {
  const cleaned = hex.replace(/\s+/g, "");
  if (cleaned.length < 2) return "";
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes = Buffer.from(padded, "hex");
  // UTF-16BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
    }
    return out;
  }
  return bytes.toString("latin1");
}

function decodeUtf16BeHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length < 2) return "";
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  let out = "";
  if (padded.length >= 4 && padded.length % 4 === 0) {
    for (let i = 0; i < padded.length; i += 4) {
      out += String.fromCharCode(parseInt(padded.slice(i, i + 4), 16));
    }
    return out;
  }
  for (let i = 0; i < padded.length; i += 2) {
    out += String.fromCharCode(parseInt(padded.slice(i, i + 2), 16));
  }
  return out;
}

function parseToUnicodeCMap(cmapText: string, target: Map<string, string>): void {
  for (const block of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    const body = block[1] ?? "";
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const src = m[1]!.toUpperCase();
      const dst = decodeUtf16BeHex(m[2]!);
      if (dst) target.set(src, dst);
    }
  }
  for (const block of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1] ?? "";
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const start = parseInt(m[1]!, 16);
      const end = parseInt(m[2]!, 16);
      const hexLen = m[1]!.length;
      const dstBase = parseInt(m[3]!, 16);
      if (end >= start && end - start <= 1024) {
        for (let code = start; code <= end; code++) {
          const src = code.toString(16).toUpperCase().padStart(hexLen, "0");
          target.set(src, String.fromCharCode(dstBase + (code - start)));
        }
      }
    }
  }
}

function decodeHexWithCMap(hexRaw: string, cmap: Map<string, string>): string {
  const hex = hexRaw.replace(/\s+/g, "").toUpperCase();
  if (cmap.size > 0 && hex.length >= 2) {
    // Try 4-hex-digit (2-byte CID) mapping first, then 2-hex-digit
    if (hex.length % 4 === 0) {
      let mapped = "";
      let hits = 0;
      for (let i = 0; i < hex.length; i += 4) {
        const key = hex.slice(i, i + 4);
        const val = cmap.get(key);
        if (val !== undefined) {
          mapped += val;
          hits++;
        } else {
          const code = parseInt(key, 16);
          if (code === 32) mapped += " ";
        }
      }
      if (hits > 0) return mapped;
    }
    if (hex.length % 2 === 0) {
      let mapped = "";
      let hits = 0;
      for (let i = 0; i < hex.length; i += 2) {
        const key = hex.slice(i, i + 2);
        const val = cmap.get(key);
        if (val !== undefined) {
          mapped += val;
          hits++;
        } else {
          const code = parseInt(key, 16);
          if (code >= 32 && code <= 126) mapped += String.fromCharCode(code);
        }
      }
      if (hits > 0) return mapped;
    }
  }
  return decodePdfHexString(hexRaw);
}

function extractTextOperatorsFromStream(content: string, cmap: Map<string, string>): string {
  const lines: string[] = [];
  const btRegex = /BT([\s\S]*?)ET/g;
  for (const block of content.matchAll(btRegex)) {
    const body = block[1] ?? "";
    const parts: string[] = [];
    // Parse TJ arrays: [(abc) -20 (def)] TJ
    const opRegex = /\[([\s\S]*?)\]\s*TJ|\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")|<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|")/g;
    for (const m of body.matchAll(opRegex)) {
      if (m[1] !== undefined) {
        const arrBody = m[1];
        const innerRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
        let seg = "";
        for (const im of arrBody.matchAll(innerRegex)) {
          if (im[1] !== undefined) seg += decodePdfLiteralString(im[1]);
          else if (im[2] !== undefined) seg += decodeHexWithCMap(im[2], cmap);
          else if (im[3] !== undefined && Number(im[3]) <= -180) seg += " ";
        }
        if (seg.trim()) parts.push(seg);
      } else if (m[2] !== undefined) {
        const dec = decodePdfLiteralString(m[2]);
        if (dec.trim()) parts.push(dec);
      } else if (m[3] !== undefined) {
        const dec = decodeHexWithCMap(m[3], cmap);
        if (dec.trim()) parts.push(dec);
      }
    }
    if (parts.length > 0) {
      lines.push(parts.join(" ").replace(/[ \t]+/g, " ").trim());
    }
  }
  return lines.join("\n");
}

function decodeAscii85(input: Buffer): Buffer {
  const bytes: number[] = [];
  let tuple: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    // Ignore ASCII whitespace
    if (ch <= 32) continue;
    // End-of-data marker ~>
    if (ch === 126 && input[i + 1] === 62) break;
    // 'z' shortcut represents 4 zero bytes
    if (ch === 122 && tuple.length === 0) {
      bytes.push(0, 0, 0, 0);
      continue;
    }
    if (ch < 33 || ch > 117) continue;
    tuple.push(ch - 33);
    if (tuple.length === 5) {
      let val = 0;
      for (const d of tuple) val = val * 85 + d;
      bytes.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
      tuple = [];
    }
  }
  if (tuple.length > 1) {
    const padCount = 5 - tuple.length;
    for (let i = 0; i < padCount; i++) tuple.push(84);
    let val = 0;
    for (const d of tuple) val = val * 85 + d;
    const outCount = 4 - padCount;
    if (outCount >= 1) bytes.push((val >>> 24) & 0xff);
    if (outCount >= 2) bytes.push((val >>> 16) & 0xff);
    if (outCount >= 3) bytes.push((val >>> 8) & 0xff);
  }
  return Buffer.from(bytes);
}

function decodeAsciiHex(input: Buffer): Buffer {
  const hex = input.toString("ascii").replace(/[^0-9A-Fa-f]/g, "");
  const padded = hex.length % 2 === 1 ? `${hex}0` : hex;
  return Buffer.from(padded, "hex");
}

function isReadablePdfLine(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 2) return false;
  // Reject lines with high ratio of non-printable/control or high-byte binary noise
  let printable = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 32 && code <= 126) || (code >= 0x0980 && code <= 0x09ff)) {
      printable++;
    }
  }
  return printable / trimmed.length >= 0.85;
}

export function extractPdfTextPureNode(buffer: Buffer): { text: string; pages: number } {
  const latin = buffer.toString("latin1");
  const pageMatches = latin.match(/\/Type\s*\/Page\b(?!s)/g);
  const pages = Math.max(1, pageMatches?.length ?? 1);
  const cmap = new Map<string, string>();
  const textStreams: string[] = [];

  let cursor = 0;
  const streamToken = Buffer.from("stream");
  const endStreamToken = Buffer.from("endstream");

  while (cursor < buffer.length) {
    const sIdx = buffer.indexOf(streamToken, cursor);
    if (sIdx === -1) break;
    // Ensure 'stream' is not part of 'endstream'
    if (sIdx >= 3 && buffer.subarray(sIdx - 3, sIdx).toString("ascii") === "end") {
      cursor = sIdx + streamToken.length;
      continue;
    }
    let dataStart = sIdx + streamToken.length;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;

    const eIdx = buffer.indexOf(endStreamToken, dataStart);
    if (eIdx === -1) break;

    const rawSlice = buffer.subarray(dataStart, eIdx);
    const dictWindow = latin.slice(Math.max(0, sIdx - 400), sIdx);

    // Skip image/XObject binary streams (JPEG/JBIG2/CCITT scans)
    const isBinaryImage =
      /\/Subtype\s*\/Image\b|\/DCTDecode\b|\/JPXDecode\b|\/CCITTFaxDecode\b|\/JBIG2Decode\b/.test(
        dictWindow,
      );

    if (!isBinaryImage) {
      const hasAscii85 = /\/ASCII85Decode\b/.test(dictWindow);
      const hasAsciiHex = /\/ASCIIHexDecode\b/.test(dictWindow);
      const hasFlate = /\/FlateDecode\b/.test(dictWindow);

      let working: Buffer | null = rawSlice;
      if (hasAscii85 && working) {
        try {
          working = decodeAscii85(working);
        } catch {
          working = null;
        }
      }
      if (hasAsciiHex && working) {
        try {
          working = decodeAsciiHex(working);
        } catch {
          working = null;
        }
      }
      if (hasFlate && working) {
        try {
          working = zlib.inflateSync(working);
        } catch {
          try {
            working = zlib.inflateRawSync(working);
          } catch {
            working = null;
          }
        }
      }

      if (working) {
        const decodedText = working.toString("latin1");
        if (decodedText.includes("beginbfchar") || decodedText.includes("beginbfrange")) {
          parseToUnicodeCMap(decodedText, cmap);
        }
        if (decodedText.includes("BT") && decodedText.includes("ET")) {
          textStreams.push(decodedText);
        }
      }
    }

    cursor = eIdx + endStreamToken.length;
  }

  const chunks: string[] = [];
  for (const decodedText of textStreams) {
    const extracted = extractTextOperatorsFromStream(decodedText, cmap)
      .split("\n")
      .filter(isReadablePdfLine)
      .join("\n");
    if (extracted.trim()) chunks.push(extracted);
  }

  return {
    text: chunks.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    pages,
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
  let parserUsed: ExtractedUploadedDoc["parserUsed"] = "utf8";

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
    parserUsed = "utf8";
  } else if (isPdf) {
    // Check PDF header magic bytes to catch genuinely invalid/corrupted files early
    const header = file.buffer.subarray(0, 16).toString("ascii");
    if (!header.includes("%PDF-")) {
      throw new Error("File does not start with a valid %PDF header.");
    }
    if (file.buffer.toString("latin1").includes("/Encrypt")) {
      throw new Error("PDF is password-protected or encrypted. Upload an unlocked copy.");
    }

    let pdfParseSucceeded = false;
    let parser: InstanceType<PdfParseConstructor> | null = null;
    try {
      const PDFParse = getPdfParseClass();
      parser = new PDFParse({ data: new Uint8Array(file.buffer) });
      const parsed = await parser.getText();
      const rawText = (parsed.text ?? "").replace(/--\s*\d+\s*of\s*\d+\s*--/g, "").trim();
      const sanitized = sanitizeExtractedPdfText(rawText);
      extractedText = sanitized.text;
      needsOcr = sanitized.needsOcr;
      pages = parsed.total ?? parsed.pages?.length ?? 1;
      parserUsed = "pdf-parse";
      pdfParseSucceeded = true;
    } catch {
      // Fallback for Vercel Serverless / Linux runtimes where pdfjs-dist worker fails to load
      pdfParseSucceeded = false;
    } finally {
      await parser?.destroy().catch(() => {});
    }

    if (!pdfParseSucceeded) {
      const pure = extractPdfTextPureNode(file.buffer);
      const sanitized = sanitizeExtractedPdfText(pure.text);
      extractedText = sanitized.text;
      needsOcr = sanitized.needsOcr;
      pages = pure.pages;
      parserUsed = "pure-node-pdf";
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
    parserUsed = "docx-xml";
  } else {
    extractedText = file.buffer.toString("utf8").trim().slice(0, 60_000);
    needsOcr = extractedText.length < 10;
    parserUsed = "utf8";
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
    parserUsed,
    parsedFields,
  };
}

export function computeShipmentDemurrageProbability(
  port: string,
  risk: "high" | "medium" | "low",
): number {
  const lower = port.toLowerCase();
  if (lower.includes("dhaka") || lower.includes("airport") || lower.includes("hsia")) {
    return risk === "high" ? 46 : risk === "medium" ? 28 : 14;
  }
  if (lower.includes("mongla")) {
    return risk === "high" ? 58 : risk === "medium" ? 34 : 16;
  }
  // Chattogram Port default (highest yard congestion & 4-day free storage pressure)
  return risk === "high" ? 78 : risk === "medium" ? 48 : 22;
}

export function sanitizeDiscrepanciesForCompliance<
  T extends {
    document?: string;
    field?: string;
    rule?: string;
    severity?: string;
    fix?: string;
    found?: string;
    expected?: string;
  },
>(items: T[]): T[] {
  return items.map((item) => {
    const next = { ...item };
    const docAndField = `${next.document ?? ""} ${next.field ?? ""}`.toLowerCase();
    const isBlOrShipmentDate =
      /bill of lading|b\/l|on[- ]?board|shipment date|44c|latest.*ship/i.test(docAndField);

    // Fix UCP 600 Article 28 hallucination (Article 28 is Insurance, NOT Ocean Bill of Lading)
    if (isBlOrShipmentDate && next.rule && /art(?:icle)?\.?\s*28\b/i.test(next.rule)) {
      next.rule = "UCP 600 Art. 20(a)(ii) / Field 44C";
    }

    // Block illegal B/L backdating or non-actionable/fraudulent B/L date-change advice
    if (
      next.fix &&
      (/backdat/i.test(next.fix) ||
        (/amend.*bill of lading|alter.*on[- ]?board|change.*shipment date.*bill of lading|present a bill of lading with a shipped[- ]?on[- ]?board date on or before/i.test(
          next.fix,
        ) &&
          isBlOrShipmentDate))
    ) {
      next.fix =
        "Request a SWIFT MT707 L/C amendment extending Field 44C (Latest Date of Shipment) or obtain a written buyer discrepancy waiver (never backdate or alter a Bill of Lading on-board date).";
    }

    return next;
  });
}

export function deduplicateDiscrepancies<
  T extends { document?: string; field?: string; rule?: string; severity?: string },
>(items: T[]): T[] {
  const rank: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const byKey = new Map<string, T>();
  for (const item of items) {
    const fieldNorm = (item.field ?? "field").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const docNorm = (item.document ?? "").toLowerCase().trim();
    const isGoodsDesc = /description|45a|goods/.test(fieldNorm);
    const isGrossWeight = /gross\s*weight|weight/.test(fieldNorm);
    const isShipmentDate = /on board|shipment date|44c|latest ship/.test(fieldNorm);
    const isHsCode = /hs\s*code|tariff/.test(fieldNorm);
    const key = isGoodsDesc
      ? "goods-description-45a"
      : isGrossWeight
        ? "gross-weight-mismatch"
        : isShipmentDate
          ? "bl-shipment-date-44c"
          : isHsCode
            ? "hs-code-classification"
            : `${docNorm}::${fieldNorm}`;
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
