import crypto from "node:crypto";
import type {
  AuditResultDto,
  PortSnapshotDto,
  ShipmentDto,
  ShipmentQuery,
} from "@clearport/contracts";
import { isDatabaseEnabled, prisma, withOrgContext } from "../lib/prisma.js";
import {
  computeShipmentDemurrageProbability,
  parseFieldsFromPacketFiles,
} from "../lib/document-parser.js";
import { ragEngine } from "../lib/rag-engine.js";
import {
  AUDIT_PIPELINE_STEPS,
  LATEST_PORT_SNAPSHOT,
  store,
  type StoredDocument,
} from "./store.js";

function isField45ADiscrepancy(d: { field: string; rule: string; document: string }): boolean {
  const hay = `${d.field} ${d.rule} ${d.document}`.toLowerCase();
  return /45a|description|18\(c\)|goods/.test(hay);
}

function summarizeDocsAfterChange(
  discrepancies: Array<{ severity: string; resolved: boolean }>,
  humanApproved: boolean,
): { docsSummary: string; risk: "high" | "medium" | "low" } {
  const open = discrepancies.filter((d) => !d.resolved);
  const highCount = open.filter((d) => d.severity === "high").length;
  if (open.length === 0) {
    return {
      docsSummary: humanApproved ? "Approved · Clean" : "Clean packet",
      risk: "low",
    };
  }
  const label = `${open.length} ${open.length === 1 ? "issue" : "issues"}`;
  return {
    docsSummary: humanApproved ? `Approved · ${label}` : label,
    risk: highCount > 0 ? "high" : "medium",
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapShipmentRow(row: {
  id: string;
  organizationId: string;
  shipmentReference: string;
  buyer: string;
  product: string;
  port: string;
  eta: string;
  lcExpiry: string;
  docsSummary: string;
  risk: "high" | "medium" | "low";
  demurrageProbability: number;
  valueUsd: unknown;
  freeStorageDays: number;
  status: string;
  updatedAt: Date;
}): ShipmentDto {
  return {
    id: row.shipmentReference,
    organizationId: row.organizationId,
    shipmentReference: row.shipmentReference,
    buyer: row.buyer,
    product: row.product,
    port: row.port,
    eta: row.eta,
    lcExpiry: row.lcExpiry,
    docsSummary: row.docsSummary,
    risk: row.risk,
    demurrageProbability: row.demurrageProbability,
    valueUsd: Number(row.valueUsd),
    freeStorageDays: row.freeStorageDays,
    status: row.status,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const tradeRepo = {
  async listShipments(orgId: string, query: ShipmentQuery) {
    const { q, port, risk, page, limit } = query;
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      let items = Array.from(store.shipments.values()).filter((s) => s.organizationId === orgId);
      if (q) {
        const needle = q.toLowerCase();
        items = items.filter((s) =>
          `${s.id} ${s.buyer} ${s.product} ${s.port}`.toLowerCase().includes(needle),
        );
      }
      if (port) items = items.filter((s) => s.port.toLowerCase() === port.toLowerCase());
      if (risk) items = items.filter((s) => s.risk === risk);

      const total = items.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const start = (page - 1) * limit;
      return {
        shipments: items.slice(start, start + limit),
        meta: { page, limit, total, totalPages },
      };
    }

    return withOrgContext(orgId, async (tx) => {
      const where: Record<string, unknown> = { organizationId: orgId };
      if (port) where.port = { equals: port, mode: "insensitive" };
      if (risk) where.risk = risk;
      if (q) {
        where.OR = [
          { shipmentReference: { contains: q, mode: "insensitive" } },
          { buyer: { contains: q, mode: "insensitive" } },
          { product: { contains: q, mode: "insensitive" } },
          { port: { contains: q, mode: "insensitive" } },
        ];
      }

      const [total, rows] = await Promise.all([
        tx.shipment.count({ where }),
        tx.shipment.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * limit,
          take: limit,
        }),
      ]);

      return {
        shipments: rows.map(mapShipmentRow),
        meta: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      };
    });
  },

  async getShipment(orgId: string, idOrRef: string): Promise<(ShipmentDto & { dbId: string }) | null> {
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const s = store.shipments.get(idOrRef);
      if (!s || s.organizationId !== orgId) return null;
      return { ...s, dbId: s.id };
    }

    return withOrgContext(orgId, async (tx) => {
      const row = await tx.shipment.findFirst({
        where: {
          organizationId: orgId,
          OR: [
            ...(UUID_RE.test(idOrRef) ? [{ id: idOrRef }] : []),
            { shipmentReference: idOrRef.toUpperCase() },
            { shipmentReference: idOrRef },
          ],
        },
      });
      if (!row) return null;
      return { ...mapShipmentRow(row), dbId: row.id };
    });
  },

  async createShipment(
    orgId: string,
    input: {
      shipmentReference: string;
      buyer: string;
      product: string;
      port: string;
      eta: string;
      lcExpiry: string;
      valueUsd: number;
      freeStorageDays: number;
    },
  ): Promise<{ conflict?: boolean; shipment?: ShipmentDto }> {
    const ref = input.shipmentReference.toUpperCase();
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      if (store.shipments.has(ref)) return { conflict: true };
      const shipment: ShipmentDto = {
        id: ref,
        organizationId: orgId,
        shipmentReference: ref,
        buyer: input.buyer,
        product: input.product,
        port: input.port,
        eta: input.eta,
        lcExpiry: input.lcExpiry,
        docsSummary: "Pending audit",
        risk: "medium",
        demurrageProbability: computeShipmentDemurrageProbability(input.port, "medium"),
        valueUsd: input.valueUsd,
        freeStorageDays: input.freeStorageDays,
        status: "active",
        updatedAt: new Date().toISOString(),
      };
      store.shipments.set(shipment.id, shipment);
      return { shipment };
    }

    return withOrgContext(orgId, async (tx) => {
      const existing = await tx.shipment.findUnique({
        where: {
          organizationId_shipmentReference: { organizationId: orgId, shipmentReference: ref },
        },
      });
      if (existing) return { conflict: true };

      const row = await tx.shipment.create({
        data: {
          organizationId: orgId,
          shipmentReference: ref,
          buyer: input.buyer,
          product: input.product,
          port: input.port,
          eta: input.eta,
          lcExpiry: input.lcExpiry,
          docsSummary: "Pending audit",
          risk: "medium",
          demurrageProbability: computeShipmentDemurrageProbability(input.port, "medium"),
          valueUsd: input.valueUsd,
          freeStorageDays: input.freeStorageDays,
          status: "active",
        },
      });
      return { shipment: mapShipmentRow(row) };
    });
  },

  async createDocument(params: {
    organizationId: string;
    shipmentIdOrRef: string;
    documentType: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    storageBucket: string;
    storageKey: string;
  }): Promise<StoredDocument | null> {
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const docId = `doc-${crypto.randomUUID().slice(0, 8)}`;
      const doc: StoredDocument = {
        id: docId,
        organizationId: params.organizationId,
        shipmentId: params.shipmentIdOrRef,
        documentType: params.documentType,
        fileName: params.fileName,
        mimeType: params.mimeType,
        fileSizeBytes: params.fileSizeBytes,
        storageKey: params.storageKey,
        extractionStatus: "pending",
        createdAt: new Date().toISOString(),
      };
      store.documents.set(docId, doc);
      return doc;
    }

    const shipment = await this.getShipment(params.organizationId, params.shipmentIdOrRef);
    if (!shipment) return null;

    return withOrgContext(params.organizationId, async (tx) => {
      const row = await tx.tradeDocument.create({
        data: {
          organizationId: params.organizationId,
          shipmentId: shipment.dbId,
          documentType: params.documentType as
            | "letter_of_credit"
            | "commercial_invoice"
            | "packing_list"
            | "bill_of_lading"
            | "certificate_of_origin"
            | "shipping_bill"
            | "other",
          fileName: params.fileName,
          mimeType: params.mimeType,
          fileSizeBytes: params.fileSizeBytes,
          storageBucket: params.storageBucket,
          storageKey: params.storageKey,
          extractionStatus: "pending",
        },
      });

      return {
        id: row.id,
        organizationId: row.organizationId,
        shipmentId: shipment.shipmentReference,
        documentType: row.documentType,
        fileName: row.fileName,
        mimeType: row.mimeType,
        fileSizeBytes: row.fileSizeBytes,
        storageKey: row.storageKey,
        extractionStatus: row.extractionStatus,
        createdAt: row.createdAt.toISOString(),
      };
    });
  },

  async getDocument(orgId: string, docId: string): Promise<StoredDocument | null> {
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const doc = store.documents.get(docId);
      if (!doc || doc.organizationId !== orgId) return null;
      return doc;
    }

    if (!UUID_RE.test(docId)) return null;
    return withOrgContext(orgId, async (tx) => {
      const row = await tx.tradeDocument.findFirst({
        where: { id: docId, organizationId: orgId },
        include: { shipment: true },
      });
      if (!row) return null;
      return {
        id: row.id,
        organizationId: row.organizationId,
        shipmentId: row.shipment.shipmentReference,
        documentType: row.documentType,
        fileName: row.fileName,
        mimeType: row.mimeType,
        fileSizeBytes: row.fileSizeBytes,
        storageKey: row.storageKey,
        extractionStatus: row.extractionStatus,
        createdAt: row.createdAt.toISOString(),
      };
    });
  },

  async markDocumentCompleted(orgId: string, docId: string): Promise<StoredDocument | null> {
    if (!isDatabaseEnabled()) {
      const doc = store.documents.get(docId);
      if (!doc || doc.organizationId !== orgId) return null;
      doc.extractionStatus = "completed";
      return doc;
    }

    if (!UUID_RE.test(docId)) return null;
    return withOrgContext(orgId, async (tx) => {
      const row = await tx.tradeDocument.update({
        where: { id: docId },
        data: { extractionStatus: "completed" },
        include: { shipment: true },
      });
      return {
        id: row.id,
        organizationId: row.organizationId,
        shipmentId: row.shipment.shipmentReference,
        documentType: row.documentType,
        fileName: row.fileName,
        mimeType: row.mimeType,
        fileSizeBytes: row.fileSizeBytes,
        storageKey: row.storageKey,
        extractionStatus: row.extractionStatus,
        createdAt: row.createdAt.toISOString(),
      };
    });
  },

  async createOrQueueAudit(
    orgId: string,
    shipmentIdOrRef?: string,
    files?: Array<{ documentType: string; fileName: string; extractedText?: string }>,
    autoCreateShipment = false,
  ): Promise<{
    audit: AuditResultDto;
    dbAuditId: string;
    dbShipmentId: string;
    documentContext: string;
  } | null> {
    const packetFiles = files ?? [];
    const parsed = parseFieldsFromPacketFiles(packetFiles);
    const combinedText = packetFiles
      .map((f) => (f.extractedText ? `[${f.documentType} - ${f.fileName}]\n${f.extractedText}` : ""))
      .filter(Boolean)
      .join("\n\n");

    let shipment =
      !autoCreateShipment && shipmentIdOrRef
        ? await this.getShipment(orgId, shipmentIdOrRef)
        : null;

    if (!shipment && (autoCreateShipment || !shipmentIdOrRef)) {
      const candidateRef = parsed.shipmentReference
        ? `${parsed.shipmentReference}`
        : `SHP-${crypto.randomInt(3000, 9999)}`;
      const existingByRef = await this.getShipment(orgId, candidateRef);
      const finalRef = existingByRef ? `${candidateRef}-${crypto.randomInt(10, 99)}` : candidateRef;
      const cleanDocLabel = (packetFiles[0]?.fileName ?? "Trade Document Packet")
        .replace(/\.[a-z0-9]{2,5}$/i, "")
        .replace(/[_-]+/g, " ")
        .trim();
      const relDate = (offsetDays: number) =>
        new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString("en-US", {
          month: "short",
          day: "2-digit",
        });
      const createdShipment = await this.createShipment(orgId, {
        shipmentReference: finalRef,
        buyer: parsed.buyer ?? "Pending buyer extraction",
        product: (parsed.product ?? (cleanDocLabel || "Trade Document Packet")).slice(0, 180),
        port: parsed.port ?? "Chattogram",
        eta: parsed.blOnBoardDate ?? relDate(3),
        lcExpiry: parsed.lcLatestShipmentDate ?? relDate(8),
        valueUsd: parsed.valueUsd ?? 75000,
        freeStorageDays: 4,
      });
      if (createdShipment.shipment) {
        shipment = await this.getShipment(orgId, createdShipment.shipment.shipmentReference);
      }
    }

    if (!shipment) return null;

    // Index uploaded document text into tenant-scoped RAG store (pgvector DocumentChunk or in-memory)
    if (packetFiles.length > 0) {
      await ragEngine.indexPacketDocuments({
        organizationId: orgId,
        shipmentDbId: shipment.dbId,
        shipmentReference: shipment.shipmentReference,
        files: packetFiles,
      });
    }

    const initialLc45A =
      parsed.lcField45A ??
      (parsed.isPortOrCustomsCircular
        ? `Bangladesh Port / Customs Regulatory Review (${packetFiles[0]?.fileName ?? "Circular"})`
        : shipment.product.toUpperCase());
    const initialInvoiceDesc =
      parsed.invoiceDescription ??
      (parsed.isPortOrCustomsCircular
        ? `Regulatory Circular: ${packetFiles[0]?.fileName ?? "Document"}`
        : shipment.product);

    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const audit: AuditResultDto = {
        id: shipment.shipmentReference,
        shipmentId: shipment.shipmentReference,
        buyer: shipment.buyer,
        product: shipment.product,
        status: "processing",
        stepIndex: 0,
        steps: [...AUDIT_PIPELINE_STEPS],
        lcField45A: initialLc45A,
        invoiceDescription: initialInvoiceDesc,
        correctedInvoiceDescription: initialLc45A,
        correctedDraftApplied: false,
        humanApproved: false,
        auditDurationSeconds: 1,
        estimatedFeesAvoidedUsd: 0,
        discrepancies: [],
        hsCodes: [],
      };
      store.audits.set(audit.id, audit);
      return {
        audit,
        dbAuditId: audit.id,
        dbShipmentId: shipment.id,
        documentContext: combinedText,
      };
    }

    return withOrgContext(orgId, async (tx) => {
      const created = await tx.documentAudit.create({
        data: {
          organizationId: orgId,
          shipmentId: shipment!.dbId,
          status: "queued",
          lcField45A: initialLc45A,
          invoiceDescription: initialInvoiceDesc,
          correctedInvoiceDesc: initialLc45A,
        },
      });
      await tx.backgroundJob.create({
        data: {
          organizationId: orgId,
          queueName: "clearport-document-audit",
          jobType: "document_audit",
          status: "queued",
          payload: {
            auditId: created.id,
            shipmentId: shipment!.dbId,
            documentContext: combinedText,
          },
        },
      });

      const audit: AuditResultDto = {
        id: shipment!.shipmentReference,
        shipmentId: shipment!.shipmentReference,
        buyer: shipment!.buyer,
        product: shipment!.product,
        status: "processing",
        stepIndex: 0,
        steps: [...AUDIT_PIPELINE_STEPS],
        lcField45A: created.lcField45A,
        invoiceDescription: created.invoiceDescription,
        correctedInvoiceDescription: created.correctedInvoiceDesc,
        correctedDraftApplied: created.correctedDraftApplied,
        humanApproved: created.humanApproved,
        approvedAt: created.approvedAt?.toISOString(),
        auditDurationSeconds: created.auditDurationSeconds,
        estimatedFeesAvoidedUsd: created.estimatedFeesAvoidedUsd,
        discrepancies: [],
        hsCodes: [],
      };
      return {
        audit,
        dbAuditId: created.id,
        dbShipmentId: shipment!.dbId,
        documentContext: combinedText,
      };
    });
  },

  async getAudit(orgId: string, shipmentIdOrRef: string): Promise<AuditResultDto | null> {
    const shipment = await this.getShipment(orgId, shipmentIdOrRef);
    if (!shipment) return null;

    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      return store.audits.get(shipment.id) ?? null;
    }

    return withOrgContext(orgId, async (tx) => {
      const row = await tx.documentAudit.findFirst({
        where: { organizationId: orgId, shipmentId: shipment.dbId },
        orderBy: { createdAt: "desc" },
        include: { discrepancies: true, hsClassifications: true },
      });
      if (!row) return null;

      const statusMap: Record<string, AuditResultDto["status"]> = {
        queued: "queued",
        processing: "processing",
        completed: "completed",
        failed: "failed",
        needs_review: "completed",
      };
      const stepIndex =
        row.status === "completed" || row.status === "needs_review"
          ? AUDIT_PIPELINE_STEPS.length
          : row.status === "processing"
            ? 2
            : 0;

      return {
        id: shipment.shipmentReference,
        shipmentId: shipment.shipmentReference,
        buyer: shipment.buyer,
        product: shipment.product,
        status: statusMap[row.status] ?? "queued",
        stepIndex,
        steps: [...AUDIT_PIPELINE_STEPS],
        lcField45A: row.lcField45A,
        invoiceDescription: row.invoiceDescription,
        correctedInvoiceDescription: row.correctedInvoiceDesc,
        correctedDraftApplied: row.correctedDraftApplied,
        humanApproved: row.humanApproved,
        approvedAt: row.approvedAt?.toISOString(),
        auditDurationSeconds: row.auditDurationSeconds,
        estimatedFeesAvoidedUsd: row.estimatedFeesAvoidedUsd,
        discrepancies: row.discrepancies.map((d) => ({
          id: d.id,
          severity: d.severity,
          document: d.document,
          rule: d.rule,
          field: d.field,
          found: d.found,
          expected: d.expected,
          fix: d.fix,
          resolved: d.resolved,
        })),
        hsCodes: row.hsClassifications.map((h) => ({
          item: h.item,
          declared: h.declared,
          suggested: h.suggested,
          status: h.status === "OK" ? "OK" : "Reclassify",
          ruling: h.ruling,
        })),
      };
    });
  },

  async applyCorrectedDraft(orgId: string, shipmentIdOrRef: string): Promise<AuditResultDto | null> {
    if (!isDatabaseEnabled()) {
      const shipment = store.shipments.get(shipmentIdOrRef);
      if (!shipment || shipment.organizationId !== orgId) return null;
      const audit = store.audits.get(shipmentIdOrRef);
      if (!audit) return null;
      audit.correctedDraftApplied = true;
      let resolvedAny = false;
      for (const d of audit.discrepancies) {
        if (isField45ADiscrepancy(d)) {
          d.resolved = true;
          resolvedAny = true;
        }
      }
      if (!resolvedAny && audit.discrepancies[0]) {
        audit.discrepancies[0].resolved = true;
      }
      const sync = summarizeDocsAfterChange(audit.discrepancies, audit.humanApproved);
      shipment.docsSummary = sync.docsSummary;
      shipment.risk = sync.risk;
      shipment.demurrageProbability = computeShipmentDemurrageProbability(shipment.port, sync.risk);
      return audit;
    }

    const shipment = await this.getShipment(orgId, shipmentIdOrRef);
    if (!shipment) return null;

    await withOrgContext(orgId, async (tx) => {
      const latest = await tx.documentAudit.findFirst({
        where: { organizationId: orgId, shipmentId: shipment.dbId },
        orderBy: { createdAt: "desc" },
        include: { discrepancies: true },
      });
      if (!latest) return;
      await tx.documentAudit.update({
        where: { id: latest.id },
        data: { correctedDraftApplied: true },
      });

      const matchingIds = latest.discrepancies
        .filter((d) => isField45ADiscrepancy(d))
        .map((d) => d.id);
      const idsToResolve =
        matchingIds.length > 0
          ? matchingIds
          : latest.discrepancies[0]
            ? [latest.discrepancies[0].id]
            : [];

      if (idsToResolve.length > 0) {
        await tx.auditDiscrepancy.updateMany({
          where: { id: { in: idsToResolve } },
          data: { resolved: true },
        });
      }

      const updatedDiscrepancies = latest.discrepancies.map((d) => ({
        severity: d.severity,
        resolved: d.resolved || idsToResolve.includes(d.id),
      }));
      const sync = summarizeDocsAfterChange(updatedDiscrepancies, latest.humanApproved);
      await tx.shipment.update({
        where: { id: shipment.dbId },
        data: {
          docsSummary: sync.docsSummary,
          risk: sync.risk,
          demurrageProbability: computeShipmentDemurrageProbability(shipment.port, sync.risk),
        },
      });
    });

    return this.getAudit(orgId, shipmentIdOrRef);
  },

  async approveAudit(orgId: string, shipmentIdOrRef: string): Promise<AuditResultDto | null> {
    if (!isDatabaseEnabled()) {
      const shipment = store.shipments.get(shipmentIdOrRef);
      if (!shipment || shipment.organizationId !== orgId) return null;
      const audit = store.audits.get(shipmentIdOrRef);
      if (!audit) return null;
      audit.humanApproved = true;
      audit.approvedAt = new Date().toISOString();
      const sync = summarizeDocsAfterChange(audit.discrepancies, true);
      shipment.docsSummary = sync.docsSummary;
      shipment.risk = sync.risk;
      shipment.demurrageProbability = computeShipmentDemurrageProbability(shipment.port, sync.risk);
      return audit;
    }

    const shipment = await this.getShipment(orgId, shipmentIdOrRef);
    if (!shipment) return null;

    await withOrgContext(orgId, async (tx) => {
      const latest = await tx.documentAudit.findFirst({
        where: { organizationId: orgId, shipmentId: shipment.dbId },
        orderBy: { createdAt: "desc" },
        include: { discrepancies: true },
      });
      if (!latest) return;
      await tx.documentAudit.update({
        where: { id: latest.id },
        data: { humanApproved: true, approvedAt: new Date() },
      });
      const sync = summarizeDocsAfterChange(latest.discrepancies, true);
      await tx.shipment.update({
        where: { id: shipment.dbId },
        data: {
          docsSummary: sync.docsSummary,
          risk: sync.risk,
          demurrageProbability: computeShipmentDemurrageProbability(shipment.port, sync.risk),
        },
      });
    });

    return this.getAudit(orgId, shipmentIdOrRef);
  },

  async getDashboardMetrics(orgId: string): Promise<{
    discrepanciesCaught: number;
    feesSavedUsd: number;
    avgAuditSeconds: number | null;
  }> {
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const orgAudits = Array.from(store.audits.values()).filter((a) => {
        const s = store.shipments.get(a.shipmentId);
        return s?.organizationId === orgId;
      });
      const discrepanciesCaught = orgAudits.reduce((sum, a) => sum + a.discrepancies.length, 0);
      const feesSavedUsd = orgAudits.reduce((sum, a) => sum + a.estimatedFeesAvoidedUsd, 0);
      const avgAuditSeconds =
        orgAudits.length > 0
          ? Math.round(
              orgAudits.reduce((sum, a) => sum + a.auditDurationSeconds, 0) / orgAudits.length,
            )
          : null;
      return { discrepanciesCaught, feesSavedUsd, avgAuditSeconds };
    }

    return withOrgContext(orgId, async (tx) => {
      const [discrepanciesCaught, audits] = await Promise.all([
        tx.auditDiscrepancy.count({
          where: { audit: { organizationId: orgId } },
        }),
        tx.documentAudit.findMany({
          where: { organizationId: orgId },
          select: {
            status: true,
            auditDurationSeconds: true,
            estimatedFeesAvoidedUsd: true,
          },
        }),
      ]);

      const completed = audits.filter((a) => a.status === "completed" || a.status === "needs_review");
      const feesSavedUsd = completed.reduce((sum, a) => sum + a.estimatedFeesAvoidedUsd, 0);
      const avgAuditSeconds =
        completed.length > 0
          ? Math.round(
              completed.reduce((sum, a) => sum + a.auditDurationSeconds, 0) / completed.length,
            )
          : null;

      return { discrepanciesCaught, feesSavedUsd, avgAuditSeconds };
    });
  },

  async getLatestPortSnapshot(portName = "Chattogram"): Promise<PortSnapshotDto> {
    if (!isDatabaseEnabled()) {
      return LATEST_PORT_SNAPSHOT;
    }
    const row = await prisma.portSnapshot.findFirst({
      where: { portName },
      orderBy: { snapshotAt: "desc" },
    });
    if (!row) return LATEST_PORT_SNAPSHOT;
    return {
      portName: row.portName,
      yardOccupancyTeu: row.yardOccupancyTeu,
      yardCapacityTeu: row.yardCapacityTeu,
      vesselsWaiting: row.vesselsWaiting,
      freeStorageDays: row.freeStorageDays,
      avgTurnaroundDays: Number(row.avgTurnaroundDays),
      snapshotAt: row.snapshotAt.toISOString(),
    };
  },
};
