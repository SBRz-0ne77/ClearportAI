-- PostgreSQL Row-Level Security (RLS) policy baseline for ClearPort AI
-- Execute after running Prisma migrations.
-- The Express backend sets `SET LOCAL app.current_org_id = '<org-uuid>'` per transaction.

ALTER TABLE "Shipment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TradeDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentChunk" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentAudit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BackgroundJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;

CREATE POLICY shipment_org_isolation ON "Shipment"
  USING ("organizationId"::text = current_setting('app.current_org_id', true));

CREATE POLICY document_org_isolation ON "TradeDocument"
  USING ("organizationId"::text = current_setting('app.current_org_id', true));

CREATE POLICY chunk_org_isolation ON "DocumentChunk"
  USING ("organizationId"::text = current_setting('app.current_org_id', true));

CREATE POLICY audit_org_isolation ON "DocumentAudit"
  USING ("organizationId"::text = current_setting('app.current_org_id', true));

CREATE POLICY job_org_isolation ON "BackgroundJob"
  USING ("organizationId"::text = current_setting('app.current_org_id', true));

CREATE POLICY auditlog_org_isolation ON "AuditLog"
  USING ("organizationId"::text = current_setting('app.current_org_id', true));
