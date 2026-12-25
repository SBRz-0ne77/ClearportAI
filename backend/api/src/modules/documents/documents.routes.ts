import crypto from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { presignDocumentSchema } from "@clearport/contracts";
import { env } from "../../config/env.js";
import { internalAiAdapter } from "../../integrations/ai-service.adapter.js";
import { s3Adapter } from "../../integrations/s3.adapter.js";
import { extractUploadedDocument } from "../../lib/document-parser.js";
import { badRequest, notFound } from "../../lib/http-error.js";
import { logger } from "../../lib/logger.js";
import { sendSuccess } from "../../lib/response.js";
import { requireAuth, verifyCsrf } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

export const documentsRouter = Router();

documentsRouter.post("/extract", upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) {
    throw badRequest("No file uploaded. Attach a PDF, DOCX, TXT, or CSV file in the 'file' field.");
  }

  try {
    const result = await extractUploadedDocument(
      {
        buffer: file.buffer,
        originalname: file.originalname,
        mimetype: file.mimetype,
      },
      {
        ocrImage: (base64DataUrl) =>
          internalAiAdapter.ocrImageWithVision({
            base64DataUrl,
            fileName: file.originalname,
          }),
      },
    );
    sendSuccess(req, res, result);
  } catch (err) {
    logger.warn({ err, fileName: file.originalname }, "Document extraction failed");
    throw badRequest("Could not parse uploaded file. Ensure it is a valid, unencrypted PDF, DOCX, or text file.");
  }
});

documentsRouter.post(
  "/presign",
  requireAuth,
  verifyCsrf,
  validateBody(presignDocumentSchema),
  async (req, res) => {
    const orgId = req.sessionUser!.organizationId;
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
  },
);

documentsRouter.post("/:id/complete", requireAuth, verifyCsrf, async (req, res) => {
  const orgId = req.sessionUser!.organizationId;
  const docId = String(req.params.id ?? "");
  const existing = await tradeRepo.getDocument(orgId, docId);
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
