import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { presignDocumentSchema } from "@clearport/contracts";
import { env } from "../../config/env.js";
import { s3Adapter } from "../../integrations/s3.adapter.js";
import { extractUploadedDocument } from "../../lib/document-parser.js";
import { badRequest, HttpError, notFound } from "../../lib/http-error.js";
import { logger } from "../../lib/logger.js";
import { sendSuccess } from "../../lib/response.js";
import { requireAuth, verifyCsrf } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

const MAX_UPLOAD_BYTES = process.env.VERCEL ? 4 * 1024 * 1024 : 25 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

function handleSingleUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      const limitMb = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
      next(new HttpError(413, "PAYLOAD_TOO_LARGE", `Uploaded file exceeds the ${limitMb} MB size limit.`));
      return;
    }
    next(badRequest(err instanceof Error ? err.message : "Invalid multipart file upload."));
  });
}

export const documentsRouter = Router();

documentsRouter.post("/extract", handleSingleUpload, async (req, res) => {
  const file = req.file;
  if (!file) {
    throw badRequest("No file uploaded. Attach a PDF, DOCX, TXT, or CSV file in the 'file' field.");
  }

  try {
    const result = await extractUploadedDocument({
      buffer: file.buffer,
      originalname: file.originalname,
      mimetype: file.mimetype,
    });
    sendSuccess(req, res, result);
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown parsing error";
    logger.warn(
      { err, fileName: file.originalname, mimeType: file.mimetype, size: file.size, requestId: req.requestId },
      "Document extraction failed",
    );
    throw badRequest(
      reason.includes("password-protected") || reason.includes("%PDF")
        ? reason
        : `Could not parse '${file.originalname}'. Ensure it is a valid, unencrypted PDF, DOCX, or text file.`,
    );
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
