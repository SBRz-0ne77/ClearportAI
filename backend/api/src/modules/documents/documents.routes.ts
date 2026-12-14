import crypto from "node:crypto";
import { createRequire } from "node:module";
import { Router } from "express";
import multer from "multer";
import { presignDocumentSchema } from "@clearport/contracts";
import { env } from "../../config/env.js";
import { s3Adapter } from "../../integrations/s3.adapter.js";
import { badRequest, notFound } from "../../lib/http-error.js";
import { logger } from "../../lib/logger.js";
import { sendSuccess } from "../../lib/response.js";
import { resolveReadOrgId } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

const require = createRequire(import.meta.url);
const { PDFParse } = require("pdf-parse") as {
  PDFParse: new (opts: { data: Uint8Array }) => {
    getText(): Promise<{ text: string; total?: number; pages?: unknown[] }>;
    destroy(): Promise<void>;
  };
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

function sanitizeExtractedPdfText(raw: string): { text: string; needsOcr: boolean } {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length < 25) {
    return { text: "", needsOcr: true };
  }
  // Detect legacy non-Unicode Bangla (Bijoy/SutonnyMJ) or corrupted OCR layers
  // by checking the ratio of unusual symbol characters vs readable letters/spaces.
  const symbolNoise = (cleaned.match(/[$<>{}\\|~^`[\]]/g) ?? []).length;
  const noiseRatio = symbolNoise / cleaned.length;
  const readableWords = (cleaned.match(/[A-Za-z\u0980-\u09FF]{3,}/g) ?? []).length;
  if (noiseRatio > 0.04 || readableWords < 5) {
    return { text: "", needsOcr: true };
  }
  return { text: raw.trim().slice(0, 50_000), needsOcr: false };
}

export const documentsRouter = Router();

documentsRouter.post("/extract", upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) {
    throw badRequest("No file uploaded. Attach a PDF or text file in the 'file' field.");
  }

  let extractedText = "";
  let pages = 1;
  let needsOcr = false;
  const isPdf =
    file.mimetype === "application/pdf" || file.originalname.toLowerCase().endsWith(".pdf");

  if (isPdf) {
    let parser: InstanceType<typeof PDFParse> | null = null;
    try {
      parser = new PDFParse({ data: new Uint8Array(file.buffer) });
      const parsed = await parser.getText();
      const rawText = (parsed.text ?? "").replace(/--\s*\d+\s*of\s*\d+\s*--/g, "").trim();
      const sanitized = sanitizeExtractedPdfText(rawText);
      extractedText = sanitized.text;
      needsOcr = sanitized.needsOcr;
      pages = parsed.total ?? parsed.pages?.length ?? 1;
    } catch (err) {
      logger.warn({ err, fileName: file.originalname }, "PDF parse failed");
      throw badRequest("Could not parse PDF file. Ensure it is a valid, unencrypted PDF.");
    } finally {
      await parser?.destroy().catch(() => {});
    }
  } else {
    extractedText = file.buffer.toString("utf8").trim().slice(0, 50_000);
  }

  sendSuccess(req, res, {
    fileName: file.originalname,
    mimeType: file.mimetype,
    pages,
    needsOcr,
    extractedText,
  });
});

documentsRouter.post("/presign", validateBody(presignDocumentSchema), async (req, res) => {
  const orgId = await resolveReadOrgId(req);
  if (!orgId) throw notFound("Organization not found.");
  const { shipmentId, documentType, fileName, mimeType, fileSizeBytes } = req.body;
  const safeName = (fileName as string).replace(/[^a-zA-Z0-9._-]/g, "_");
  const keyPrefix = crypto.randomUUID().slice(0, 8);
  const storageKey = `${orgId}/${shipmentId}/doc-${keyPrefix}-${safeName}`;

  const doc = await tradeRepo.createDocument({
    organizationId: orgId,
    shipmentIdOrRef: shipmentId,
    documentType,
    fileName: safeName,
    mimeType,
    fileSizeBytes,
    storageBucket: env.S3_BUCKET,
    storageKey,
  });

  if (!doc) {
    throw notFound(`Shipment '${shipmentId}' not found.`);
  }

  const presignedPutUrl = await s3Adapter.createPresignedPutUrl({
    storageKey,
    mimeType,
    expiresInSeconds: 300,
  });

  sendSuccess(
    req,
    res,
    {
      document: doc,
      upload: {
        bucket: env.S3_BUCKET,
        region: env.S3_REGION,
        storageKey,
        presignedPutUrl,
        expiresInSeconds: 300,
      },
    },
    201,
  );
});

documentsRouter.post("/:id/complete", async (req, res) => {
  const orgId = await resolveReadOrgId(req);
  if (!orgId) throw notFound("Document not found");
  const existing = await tradeRepo.getDocument(orgId, req.params.id ?? "");
  if (!existing) {
    throw notFound("Document not found");
  }

  const existsInS3 = await s3Adapter.verifyObjectExists(existing.storageKey);
  if (!existsInS3) {
    throw badRequest("Uploaded object not found in S3 storage.");
  }

  const doc = await tradeRepo.markDocumentCompleted(orgId, existing.id);
  sendSuccess(req, res, { document: doc });
});
