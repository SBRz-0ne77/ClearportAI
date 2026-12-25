import crypto from "node:crypto";
import argon2 from "argon2";
import type {
  AgentMetaDto,
  AuditLogDto,
  AuditResultDto,
  OrgRole,
  PortSnapshotDto,
  ShipmentDto,
  TurnaroundPoint,
} from "@clearport/contracts";

export interface StoredOrganization {
  id: string;
  name: string;
  createdAt: string;
}

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  organizationId: string;
  role: OrgRole;
  createdAt: string;
}

export interface StoredSession {
  id: string;
  tokenHash: string;
  csrfToken: string;
  userId: string;
  organizationId: string;
  expiresAt: number;
}

export interface StoredDocument {
  id: string;
  organizationId: string;
  shipmentId: string;
  documentType: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storageKey: string;
  extractionStatus: "pending" | "processing" | "completed" | "failed";
  createdAt: string;
}

export const DEMO_ORG_ID = "org-meghna-apparels";
export const SECONDARY_ORG_ID = "org-delta-knitwear";

export const AGENTS: AgentMetaDto[] = [
  {
    id: "lc-auditor",
    name: "L/C Auditor",
    shortName: "L/C Auditor",
    role: "Checks invoices, packing lists and B/Ls against your Letter of Credit and UCP 600.",
    prompts: [
      'My L/C Field 45A says "MEN\'S 100% COTTON KNITTED POLO SHIRTS" but the invoice says "Mens cotton polo shirts, knitted". Will the bank reject it? Rewrite the invoice line.',
      "Packing list gross weight is 4,820 kg but the B/L shows 4,280 kg. Which UCP 600 article applies and what should I fix?",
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

export const TURNAROUND_SERIES: TurnaroundPoint[] = [
  { week: "W40", chattogram: 3.1, mongla: 2.4, dhaka: 1.2 },
  { week: "W41", chattogram: 3.4, mongla: 2.5, dhaka: 1.3 },
  { week: "W42", chattogram: 3.9, mongla: 2.3, dhaka: 1.1 },
  { week: "W43", chattogram: 4.4, mongla: 2.6, dhaka: 1.4 },
  { week: "W44", chattogram: 4.1, mongla: 2.8, dhaka: 1.2 },
  { week: "W45", chattogram: 4.8, mongla: 2.7, dhaka: 1.5 },
  { week: "W46", chattogram: 5.2, mongla: 2.9, dhaka: 1.3 },
];

export const LATEST_PORT_SNAPSHOT: PortSnapshotDto = {
  portName: "Chattogram",
  yardOccupancyTeu: 38000,
  yardCapacityTeu: 49000,
  vesselsWaiting: 14,
  freeStorageDays: 4,
  avgTurnaroundDays: 5.2,
  snapshotAt: new Date().toISOString(),
};

export const AUDIT_PIPELINE_STEPS = [
  "Extracting line items",
  "Checking UCP 600 rules",
  "Checking 8-digit HS codes",
  "Drafting corrections",
];

function relativeDateLabel(daysFromNow: number, includeYear = false): string {
  const dt = new Date(Date.now() + daysFromNow * 86_400_000);
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    ...(includeYear ? { year: "numeric" } : {}),
  });
}

export class ClearPortStore {
  public organizations = new Map<string, StoredOrganization>();
  public usersByEmail = new Map<string, StoredUser>();
  public usersById = new Map<string, StoredUser>();
  public sessionsByTokenHash = new Map<string, StoredSession>();
  public shipments = new Map<string, ShipmentDto>();
  public documents = new Map<string, StoredDocument>();
  public audits = new Map<string, AuditResultDto>();
  public auditLogs: AuditLogDto[] = [];
  private seeded = false;

  async ensureSeeded(): Promise<void> {
    if (this.seeded) return;
    this.seeded = true;

    const now = new Date().toISOString();
    this.organizations.set(DEMO_ORG_ID, {
      id: DEMO_ORG_ID,
      name: "Meghna Apparels Ltd.",
      createdAt: now,
    });
    this.organizations.set(SECONDARY_ORG_ID, {
      id: SECONDARY_ORG_ID,
      name: "Delta Knitwear Ltd.",
      createdAt: now,
    });

    const demoPasswordHash = await argon2.hash("ClearPort2026!", { type: argon2.argon2id });
    const viewerPasswordHash = await argon2.hash("ViewerPass2026!", { type: argon2.argon2id });

    const seedUsers: StoredUser[] = [
      {
        id: "user-rahim",
        name: "Rahim Uddin",
        email: "rahim@meghnaapparels.com",
        passwordHash: demoPasswordHash,
        organizationId: DEMO_ORG_ID,
        role: "owner",
        createdAt: now,
      },
      {
        id: "user-nusrat",
        name: "Nusrat Jahan",
        email: "nusrat@meghnaapparels.com",
        passwordHash: viewerPasswordHash,
        organizationId: DEMO_ORG_ID,
        role: "viewer",
        createdAt: now,
      },
      {
        id: "user-karim",
        name: "Karim Hasan",
        email: "karim@deltaknitwear.com",
        passwordHash: demoPasswordHash,
        organizationId: SECONDARY_ORG_ID,
        role: "owner",
        createdAt: now,
      },
    ];

    for (const u of seedUsers) {
      this.usersByEmail.set(u.email, u);
      this.usersById.set(u.id, u);
    }

    const seedShipments: ShipmentDto[] = [
      {
        id: "SHP-2411",
        organizationId: DEMO_ORG_ID,
        shipmentReference: "SHP-2411",
        buyer: "Nordvik Retail AB",
        product: "Men's cotton knit polo shirts",
        port: "Chattogram",
        eta: relativeDateLabel(3),
        lcExpiry: relativeDateLabel(8),
        docsSummary: "3 discrepancies",
        risk: "high",
        demurrageProbability: 78,
        valueUsd: 184500,
        freeStorageDays: 4,
        status: "attention_required",
        updatedAt: now,
      },
      {
        id: "SHP-2408",
        organizationId: DEMO_ORG_ID,
        shipmentReference: "SHP-2408",
        buyer: "Hanse Textil GmbH",
        product: "Denim trousers, 98% cotton",
        port: "Chattogram",
        eta: relativeDateLabel(5),
        lcExpiry: relativeDateLabel(15),
        docsSummary: "1 discrepancy",
        risk: "medium",
        demurrageProbability: 41,
        valueUsd: 96200,
        freeStorageDays: 4,
        status: "in_review",
        updatedAt: now,
      },
      {
        id: "SHP-2402",
        organizationId: DEMO_ORG_ID,
        shipmentReference: "SHP-2402",
        buyer: "Maple & Co. Inc.",
        product: "Leather wallets",
        port: "Mongla",
        eta: relativeDateLabel(2),
        lcExpiry: relativeDateLabel(19),
        docsSummary: "Cleared",
        risk: "low",
        demurrageProbability: 12,
        valueUsd: 58800,
        freeStorageDays: 4,
        status: "cleared",
        updatedAt: now,
      },
      {
        id: "SHP-2399",
        organizationId: DEMO_ORG_ID,
        shipmentReference: "SHP-2399",
        buyer: "Osaka Living KK",
        product: "Woven cotton bedsheets",
        port: "Chattogram",
        eta: relativeDateLabel(7),
        lcExpiry: relativeDateLabel(11),
        docsSummary: "2 discrepancies",
        risk: "medium",
        demurrageProbability: 47,
        valueUsd: 121000,
        freeStorageDays: 4,
        status: "in_review",
        updatedAt: now,
      },
      {
        id: "SHP-2391",
        organizationId: DEMO_ORG_ID,
        shipmentReference: "SHP-2391",
        buyer: "Medline Pharma Ltd.",
        product: "Paracetamol 500mg tablets",
        port: "Dhaka Airport",
        eta: relativeDateLabel(1),
        lcExpiry: relativeDateLabel(24),
        docsSummary: "Cleared",
        risk: "low",
        demurrageProbability: 6,
        valueUsd: 73400,
        freeStorageDays: 4,
        status: "cleared",
        updatedAt: now,
      },
      {
        id: "SHP-9901",
        organizationId: SECONDARY_ORG_ID,
        shipmentReference: "SHP-9901",
        buyer: "Alpine Apparel AG",
        product: "Fleece hoodies",
        port: "Chattogram",
        eta: relativeDateLabel(6),
        lcExpiry: relativeDateLabel(18),
        docsSummary: "Cleared",
        risk: "low",
        demurrageProbability: 18,
        valueUsd: 112000,
        freeStorageDays: 4,
        status: "cleared",
        updatedAt: now,
      },
    ];

    for (const s of seedShipments) {
      this.shipments.set(s.id, s);
      this.audits.set(s.id, this.buildDefaultAudit(s));
    }

    this.recordAuditLog({
      organizationId: DEMO_ORG_ID,
      actorEmail: "rahim@meghnaapparels.com",
      action: "AUDIT_COMPLETED",
      resource: "shipment:SHP-2411",
      requestId: "seed-init",
      metadata: { discrepancies: 3, ucpVersion: "UCP 600" },
    });
  }

  public buildDefaultAudit(s: ShipmentDto): AuditResultDto {
    if (s.id === "SHP-2408") {
      return {
        id: s.id,
        shipmentId: s.id,
        buyer: s.buyer,
        product: s.product,
        status: "completed",
        stepIndex: AUDIT_PIPELINE_STEPS.length,
        steps: [...AUDIT_PIPELINE_STEPS],
        lcField45A: "MEN'S WOVEN DENIM TROUSERS, 98% COTTON 2% ELASTANE, HS 6203.42.00",
        invoiceDescription: "Denim trousers, 98% cotton",
        correctedInvoiceDescription: "MEN'S WOVEN DENIM TROUSERS, 98% COTTON 2% ELASTANE, HS 6203.42.00",
        correctedDraftApplied: false,
        humanApproved: false,
        auditDurationSeconds: 34,
        estimatedFeesAvoidedUsd: 180,
        discrepancies: [
          {
            id: `${s.id}-d1`,
            severity: "medium",
            document: "Commercial Invoice",
            rule: "UCP 600 Art. 18(c)",
            field: "Goods description",
            found: "Denim trousers, 98% cotton",
            expected: "MEN'S WOVEN DENIM TROUSERS, 98% COTTON 2% ELASTANE, HS 6203.42.00",
            fix: "Add '2% ELASTANE' and HS 6203.42.00 to match L/C Field 45A.",
            resolved: false,
          },
        ],
        hsCodes: [
          {
            item: "Men's woven denim trousers, 98% cotton",
            declared: "6203.42.00",
            suggested: "6203.42.00",
            status: "OK",
            ruling: "Matches Bangladesh Customs Tariff 2026-27 Heading 6203.42.00.",
          },
        ],
      };
    }

    if (s.id === "SHP-2399") {
      return {
        id: s.id,
        shipmentId: s.id,
        buyer: s.buyer,
        product: s.product,
        status: "completed",
        stepIndex: AUDIT_PIPELINE_STEPS.length,
        steps: [...AUDIT_PIPELINE_STEPS],
        lcField45A: "100% COTTON WOVEN BEDSHEETS, 300 TC, HS 6302.31.00",
        invoiceDescription: "Cotton bedsheets, woven",
        correctedInvoiceDescription: "100% COTTON WOVEN BEDSHEETS, 300 TC, HS 6302.31.00",
        correctedDraftApplied: false,
        humanApproved: false,
        auditDurationSeconds: 41,
        estimatedFeesAvoidedUsd: 180,
        discrepancies: [
          {
            id: `${s.id}-d1`,
            severity: "medium",
            document: "Commercial Invoice",
            rule: "UCP 600 Art. 18(c)",
            field: "Goods description",
            found: "Cotton bedsheets, woven",
            expected: "100% COTTON WOVEN BEDSHEETS, 300 TC, HS 6302.31.00",
            fix: "Include '100% COTTON' and thread count '300 TC' per Field 45A.",
            resolved: false,
          },
          {
            id: `${s.id}-d2`,
            severity: "medium",
            document: "Packing List",
            rule: "UCP 600 Art. 14(d)",
            field: "Carton count",
            found: "412 cartons",
            expected: "420 cartons (Commercial Invoice)",
            fix: "Reconcile carton tally across Packing List and Commercial Invoice.",
            resolved: false,
          },
        ],
        hsCodes: [
          {
            item: "Woven cotton bedsheets",
            declared: "6302.31.00",
            suggested: "6302.31.00",
            status: "OK",
            ruling: "Matches Bangladesh Customs Tariff 2026-27 Heading 6302.31.00.",
          },
        ],
      };
    }

    const isHigh = s.id === "SHP-2411";
    const cutoffDate = relativeDateLabel(8, true);
    const lateDate = relativeDateLabel(9, true);
    return {
      id: s.id,
      shipmentId: s.id,
      buyer: s.buyer,
      product: s.product,
      status: "completed",
      stepIndex: AUDIT_PIPELINE_STEPS.length,
      steps: [...AUDIT_PIPELINE_STEPS],
      lcField45A:
        s.risk === "low"
          ? `${s.product.toUpperCase()}`
          : "MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00",
      invoiceDescription: s.risk === "low" ? s.product : "Mens cotton polo shirts, knitted",
      correctedInvoiceDescription:
        s.risk === "low"
          ? `${s.product.toUpperCase()}`
          : "MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00",
      correctedDraftApplied: false,
      humanApproved: s.risk === "low",
      auditDurationSeconds: 38,
      estimatedFeesAvoidedUsd: isHigh ? 360 : s.risk === "medium" ? 180 : 0,
      discrepancies:
        s.risk === "low"
          ? []
          : [
              {
                id: `${s.id}-d1`,
                severity: "high",
                document: "Commercial Invoice",
                rule: "UCP 600 Art. 18(c)",
                field: "Goods description",
                found: "Mens cotton polo shirts, knitted",
                expected: "MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00",
                fix: "Copy Field 45A wording exactly, character for character.",
                resolved: false,
              },
              {
                id: `${s.id}-d2`,
                severity: "high",
                document: "Packing List",
                rule: "UCP 600 Art. 14(d)",
                field: "Gross weight",
                found: "4,820 kg",
                expected: "4,280 kg (Bill of Lading)",
                fix: "Re-weigh or correct the packing list to match the B/L.",
                resolved: false,
              },
              {
                id: `${s.id}-d3`,
                severity: "medium",
                document: "Bill of Lading",
                rule: "UCP 600 Art. 20(a)(ii) / Field 44C",
                field: "Shipment date",
                found: lateDate,
                expected: `On or before ${cutoffDate} (Field 44C)`,
                fix: "Request a SWIFT MT707 L/C Field 44C amendment or buyer discrepancy waiver (never backdate a B/L).",
                resolved: false,
              },
            ],
      hsCodes: [
        {
          item: "Men's knitted polo shirts, cotton",
          declared: "6109.10.00",
          suggested: "6105.10.00",
          status: "Reclassify",
          ruling: "NBR Tariff Ruling 2024/117 — collared knit shirts fall under 6105, not T-shirts 6109.",
        },
        {
          item: "Polyester sewing thread",
          declared: "5508.10.00",
          suggested: "5508.10.00",
          status: "OK",
          ruling: "Matches Bangladesh Customs Tariff 2026-27.",
        },
        {
          item: "Plastic buttons",
          declared: "9606.21.00",
          suggested: "9606.21.00",
          status: "OK",
          ruling: "Matches schedule.",
        },
      ],
    };
  }

  public createSession(user: StoredUser, ttlHours: number): { rawToken: string; session: StoredSession } {
    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const csrfToken = crypto.randomBytes(24).toString("base64url");
    const session: StoredSession = {
      id: crypto.randomUUID(),
      tokenHash,
      csrfToken,
      userId: user.id,
      organizationId: user.organizationId,
      expiresAt: Date.now() + ttlHours * 60 * 60 * 1000,
    };
    this.sessionsByTokenHash.set(tokenHash, session);
    return { rawToken, session };
  }

  public getSessionByRawToken(rawToken: string): StoredSession | null {
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const session = this.sessionsByTokenHash.get(tokenHash);
    if (!session) return null;
    if (session.expiresAt < Date.now()) {
      this.sessionsByTokenHash.delete(tokenHash);
      return null;
    }
    return session;
  }

  public revokeSession(rawToken: string): void {
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    this.sessionsByTokenHash.delete(tokenHash);
  }

  public recordAuditLog(entry: Omit<AuditLogDto, "id" | "createdAt">): AuditLogDto {
    const log: AuditLogDto = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...entry,
    };
    this.auditLogs.unshift(log);
    if (this.auditLogs.length > 500) this.auditLogs.length = 500;
    return log;
  }
}

export const store = new ClearPortStore();
