import { z } from "zod";

// ---------- Shared Primitives ----------

export const riskLevelSchema = z.enum(["high", "medium", "low"]);
export type RiskLevel = z.infer<typeof riskLevelSchema>;

export const orgRoleSchema = z.enum(["owner", "admin", "operator", "viewer"]);
export type OrgRole = z.infer<typeof orgRoleSchema>;

export const agentIdSchema = z.enum([
  "lc-auditor",
  "hs-classifier",
  "port-forecaster",
  "cost-optimizer",
]);
export type AgentId = z.infer<typeof agentIdSchema>;

export const documentTypeSchema = z.enum([
  "letter_of_credit",
  "commercial_invoice",
  "packing_list",
  "bill_of_lading",
  "certificate_of_origin",
  "shipping_bill",
  "other",
]);
export type DocumentType = z.infer<typeof documentTypeSchema>;

// ---------- Unified API Response Envelope ----------

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiMeta {
  requestId: string;
  timestamp: string;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
  meta: ApiMeta;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

// ---------- Auth & Organizations ----------

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const googleGmailLoginSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Enter a valid Gmail address")
    .refine(
      (v) => /@(gmail\.com|googlemail\.com)$/i.test(v),
      "Please enter a valid @gmail.com address",
    ),
  name: z.string().trim().min(2).max(100).optional(),
});
export type GoogleGmailLoginInput = z.infer<typeof googleGmailLoginSchema>;

const safeDisplayText = (label: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters`)
    .max(max)
    .refine((v) => !/[<>]/.test(v), `${label} cannot contain HTML angle brackets (< or >)`);

export const registerSchema = z.object({
  name: safeDisplayText("Name", 2, 100),
  organizationName: safeDisplayText("Organization name", 2, 120),
  email: z.string().trim().email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128)
    .refine(
      (v) => /[A-Za-z]/.test(v) && /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(v),
      "Password must include at least one letter and one number or symbol",
    ),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const inviteMemberSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  role: z.enum(["admin", "operator", "viewer"]),
});
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  organizationId: string;
  organizationName: string;
  role: OrgRole;
  initials: string;
  csrfToken: string;
}

// ---------- Shipments ----------

export const createShipmentSchema = z.object({
  shipmentReference: z.string().trim().min(3).max(40),
  buyer: z.string().trim().min(2).max(120),
  product: z.string().trim().min(2).max(200),
  port: z.string().trim().min(2).max(80),
  eta: z.string().trim().min(2).max(40),
  lcExpiry: z.string().trim().min(2).max(40),
  freeStorageDays: z.coerce.number().int().min(0).max(30).default(4),
  valueUsd: z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? undefined : Number(v)),
    z
      .number({
        required_error: "Shipment value (USD) is required",
        invalid_type_error: "Enter a valid shipment value in USD",
      })
      .finite("Enter a valid shipment value in USD")
      .min(0, "Shipment value must be 0 or greater"),
  ),
});
export type CreateShipmentInput = z.infer<typeof createShipmentSchema>;

export const shipmentQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  port: z.string().trim().max(80).optional(),
  risk: riskLevelSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ShipmentQuery = z.infer<typeof shipmentQuerySchema>;

export interface ShipmentDto {
  id: string;
  organizationId: string;
  shipmentReference: string;
  buyer: string;
  product: string;
  port: string;
  eta: string;
  lcExpiry: string;
  docsSummary: string;
  risk: RiskLevel;
  demurrageProbability: number;
  valueUsd: number;
  freeStorageDays: number;
  status: string;
  updatedAt: string;
}

// ---------- Dashboard ----------

export interface DashboardKpi {
  label: string;
  value: string;
  sub: string;
}

export interface TurnaroundPoint {
  week: string;
  chattogram: number;
  mongla: number;
  dhaka: number;
}

export interface PortSnapshotDto {
  portName: string;
  yardOccupancyTeu: number;
  yardCapacityTeu: number;
  vesselsWaiting: number;
  freeStorageDays: number;
  avgTurnaroundDays: number;
  snapshotAt: string;
}

export interface DashboardSummaryDto {
  organizationName: string;
  userGreetingName: string;
  kpis: DashboardKpi[];
  shipments: ShipmentDto[];
  turnaround: TurnaroundPoint[];
  portTelemetry: PortSnapshotDto;
}

// ---------- Documents & Audits ----------

export const presignDocumentSchema = z.object({
  shipmentId: z.string().trim().min(1),
  documentType: documentTypeSchema,
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum([
    "application/pdf",
    "text/plain",
    "image/png",
    "image/jpeg",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ]),
  fileSizeBytes: z.coerce.number().int().positive().max(25 * 1024 * 1024),
});
export type PresignDocumentInput = z.infer<typeof presignDocumentSchema>;

export const createAuditSchema = z.object({
  shipmentId: z.string().trim().min(1).optional(),
  autoCreateShipment: z.boolean().default(false),
  useSamplePacket: z.boolean().default(false),
  files: z
    .array(
      z.object({
        documentType: z.string().trim().min(1),
        fileName: z.string().trim().min(1),
        extractedText: z.string().max(100_000).optional(),
      }),
    )
    .min(1)
    .max(10),
});
export type CreateAuditInput = z.infer<typeof createAuditSchema>;

export const approveAuditSchema = z.object({
  approvalNote: z.string().trim().max(500).optional(),
});
export type ApproveAuditInput = z.infer<typeof approveAuditSchema>;

export interface AuditDiscrepancyDto {
  id: string;
  severity: RiskLevel;
  document: string;
  rule: string;
  field: string;
  found: string;
  expected: string;
  fix: string;
  resolved: boolean;
}

export interface HsCodeCheckDto {
  item: string;
  declared: string;
  suggested: string;
  status: "OK" | "Reclassify";
  ruling: string;
}

export interface AuditResultDto {
  id: string;
  shipmentId: string;
  buyer: string;
  product: string;
  status: "queued" | "processing" | "completed" | "failed";
  stepIndex: number;
  steps: string[];
  lcField45A: string;
  invoiceDescription: string;
  correctedInvoiceDescription: string;
  correctedDraftApplied: boolean;
  humanApproved: boolean;
  approvedAt?: string;
  auditDurationSeconds: number;
  estimatedFeesAvoidedUsd: number;
  discrepancies: AuditDiscrepancyDto[];
  hsCodes: HsCodeCheckDto[];
}

// ---------- Port Forecast ----------

export const portForecastSchema = z.object({
  port: z.enum(["Chattogram", "Mongla", "Dhaka Airport"]).default("Chattogram"),
  vesselEtaDay: z.coerce
    .number()
    .int("Must be a whole day")
    .min(1, "Day must be between 1 and 30")
    .max(30, "Day must be between 1 and 30"),
  yardTeu: z.coerce
    .number()
    .int("Must be a whole number")
    .min(500, "Yard congestion must be at least 500 TEUs")
    .max(80000, "Yard congestion cannot exceed 80,000 TEUs"),
  freeStorageDays: z.coerce
    .number()
    .int("Must be a whole number")
    .min(1, "Free storage must be at least 1 day")
    .max(21, "Free storage cannot exceed 21 days"),
  lcLatestShipmentDay: z.coerce
    .number()
    .int("Must be a whole day")
    .min(1, "Day must be between 1 and 30")
    .max(30, "Day must be between 1 and 30"),
});
export type PortForecastInput = z.infer<typeof portForecastSchema>;

export interface ForecastTimelineItem {
  day: number;
  dateLabel?: string;
  label: string;
}

export interface PortForecastResultDto {
  port: string;
  probability: number;
  risk: RiskLevel;
  advisory: string;
  slackDays: number;
  timeline: ForecastTimelineItem[];
  turnaround: TurnaroundPoint[];
}

// ---------- Cost Optimizer ----------

export const optimizeRequestSchema = z.object({
  shipmentId: z.string().trim().default("SHP-2411"),
  amendmentFeeUsd: z.coerce.number().min(0).max(5000).default(120),
  delayDays: z.coerce.number().int().min(0).max(30).default(4),
  dailyStorageRiskUsd: z.coerce.number().min(0).max(2000).default(180),
});
export type OptimizeRequestInput = z.infer<typeof optimizeRequestSchema>;

export interface OptimizationScenarioDto {
  id: string;
  name: string;
  costUsd: number;
  delayDays: number;
  note: string;
  recommended: boolean;
}

export interface OptimizationResultDto {
  shipmentId: string;
  port: string;
  scenarios: OptimizationScenarioDto[];
  recommendedScenario: OptimizationScenarioDto;
  decisionSummary: string;
}

// ---------- AI Assistant ----------

export const aiChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(8000),
});
export type AiChatMessage = z.infer<typeof aiChatMessageSchema>;

export const aiChatAttachmentSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  documentType: z.string().trim().max(120).optional(),
  extractedText: z.string().max(60_000),
  pages: z.number().int().positive().max(500).optional(),
  needsOcr: z.boolean().optional(),
});
export type AiChatAttachment = z.infer<typeof aiChatAttachmentSchema>;

export const aiChatRequestSchema = z.object({
  agentId: agentIdSchema,
  messages: z.array(aiChatMessageSchema).min(1).max(30),
  attachments: z.array(aiChatAttachmentSchema).max(5).optional(),
  context: z
    .object({
      route: z.string().max(160).optional(),
      shipmentId: z.string().max(40).optional(),
      label: z.string().max(200).optional(),
    })
    .optional(),
});
export type AiChatRequest = z.infer<typeof aiChatRequestSchema>;

export interface AgentMetaDto {
  id: AgentId;
  name: string;
  shortName: string;
  role: string;
  prompts: string[];
}

export interface AuditLogDto {
  id: string;
  organizationId: string;
  actorEmail: string;
  action: string;
  resource: string;
  requestId: string;
  createdAt: string;
  metadata?: Record<string, unknown>;
}
