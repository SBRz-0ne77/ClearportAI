import crypto from "node:crypto";
import type {
  AuditResultDto,
  PortSnapshotDto,
  ShipmentDto,
  ShipmentQuery,
} from "@clearport/contracts";
import { isDatabaseEnabled, prisma, withOrgContext } from "../lib/prisma.js";
import {
  AUDIT_PIPELINE_STEPS,
  LATEST_PORT_SNAPSHOT,
  store,
  type StoredDocument,
} from "./store.js";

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
        demurrageProbability: 35,
        valueUsd: input.valueUsd,
        freeStorageDays: input.freeStorageDays,
        status: "active",
        updatedAt: new Date().toISOString(),
      };
      store.shipments.set(shipment.id, shipment);
      store.audits.set(shipment.id, store.buildDefaultAudit(shipment));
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
          demurrageProbability: 35,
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
  ): Promise<{
    audit: AuditResultDto;
    dbAuditId: string;
    dbShipmentId: string;
  } | null> {
    let shipment = shipmentIdOrRef ? await this.getShipment(orgId, shipmentIdOrRef) : null;

    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      if (!shipment) {
        const first = Array.from(store.shipments.values()).find((s) => s.organizationId === orgId);
        if (!first) return null;
        shipment = { ...first, dbId: first.id };
      }
      const audit = store.buildDefaultAudit(shipment);
      audit.status = "processing";
      audit.stepIndex = 0;
      audit.steps = [...AUDIT_PIPELINE_STEPS];
      store.audits.set(audit.id, audit);
      return { audit, dbAuditId: audit.id, dbShipmentId: shipment.id };
    }

    if (!shipment) {
      // Auto-resolve to org's first shipment, or create one for the uploaded packet
      const existingList = await this.listShipments(orgId, { page: 1, limit: 1 });
      if (existingList.shipments[0]) {
        shipment = await this.getShipment(orgId, existingList.shipments[0].shipmentReference);
      } else {
        const autoRef = `SHP-${crypto.randomInt(3000, 9999)}`;
        const createdShipment = await this.createShipment(orgId, {
          shipmentReference: autoRef,
          buyer: "Pending Buyer Verification",
          product: files?.[0]?.fileName ?? "Uploaded Trade Packet",
          port: "Chattogram",
          eta: "Pending",
          lcExpiry: "Pending",
          valueUsd: 50000,
          freeStorageDays: 4,
        });
        if (createdShipment.shipment) {
          shipment = await this.getShipment(orgId, createdShipment.shipment.shipmentReference);
        }
      }
    }
    if (!shipment) return null;

    const combinedText = (files ?? [])
      .map((f) => (f.extractedText ? `[${f.documentType} - ${f.fileName}]\n${f.extractedText}` : ""))
      .filter(Boolean)
      .join("\n\n");

    return withOrgContext(orgId, async (tx) => {
      const created = await tx.documentAudit.create({
        data: {
          organizationId: orgId,
          shipmentId: shipment.dbId,
          status: "queued",
          lcField45A: combinedText
            ? combinedText.slice(0, 600)
            : `MEN'S 100% COTTON KNITTED POLO SHIRTS, ${shipment.product.toUpperCase()}`,
          invoiceDescription: `Uploaded packet (${(files ?? []).map((f) => f.fileName).join(", ") || shipment.product})`,
          correctedInvoiceDesc: `Pending AI audit review`,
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
            shipmentId: shipment.dbId,
            documentContext: combinedText,
          },
        },
      });

      const audit: AuditResultDto = {
        id: shipment.shipmentReference,
        shipmentId: shipment.shipmentReference,
        buyer: shipment.buyer,
        product: shipment.product,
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
      return { audit, dbAuditId: created.id, dbShipmentId: shipment.dbId };
    });
  },

  async getAudit(orgId: string, shipmentIdOrRef: string): Promise<AuditResultDto | null> {
    const shipment = await this.getShipment(orgId, shipmentIdOrRef);
    if (!shipment) return null;

    if (!isDatabaseEnabled()) {
      const existing = store.audits.get(shipment.id) ?? store.buildDefaultAudit(shipment);
      store.audits.set(shipment.id, existing);
      return existing;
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
      if (audit.discrepancies[0]) audit.discrepancies[0].resolved = true;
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
      if (latest.discrepancies[0]) {
        await tx.auditDiscrepancy.update({
          where: { id: latest.discrepancies[0].id },
          data: { resolved: true },
        });
      }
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
      return audit;
    }

    const shipment = await this.getShipment(orgId, shipmentIdOrRef);
    if (!shipment) return null;

    await withOrgContext(orgId, async (tx) => {
      const latest = await tx.documentAudit.findFirst({
        where: { organizationId: orgId, shipmentId: shipment.dbId },
        orderBy: { createdAt: "desc" },
      });
      if (!latest) return;
      await tx.documentAudit.update({
        where: { id: latest.id },
        data: { humanApproved: true, approvedAt: new Date() },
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
