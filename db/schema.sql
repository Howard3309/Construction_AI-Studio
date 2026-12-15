-- RAJBUILD OS by RAJ ENTERPRISES
-- PostgreSQL 16 Multi-Tenant Construction Management Schema
-- Conventions:
--   1. All monetary values are stored in exact integer paise (BIGINT) — never floating-point.
--   2. Every tenant-owned table includes company_id for strict multi-tenant isolation & RLS.
--   3. All timestamps are stored as TIMESTAMPTZ (rendered in Asia/Kolkata IST at application layer).
--   4. Maker-checker controls are enforced at both application and database CHECK constraint layers.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Independent Company Tenants
CREATE TABLE IF NOT EXISTS companies (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  legal_name      TEXT NOT NULL,
  gstin           CHAR(15) NOT NULL UNIQUE,
  pan             CHAR(10) NOT NULL,
  state_code      CHAR(2) NOT NULL,
  state_name      TEXT NOT NULL,
  city            TEXT NOT NULL,
  data_origin     TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Individual Employee Logins (Tenant-Scoped)
CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  full_name       TEXT NOT NULL,
  email           TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL, -- scrypt$<salt>$<derivedKey>
  designation     TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN (
                    'COMPANY_ADMIN',
                    'FINANCE_CONTROLLER',
                    'PROJECT_MANAGER',
                    'SITE_ENGINEER',
                    'AUDITOR'
                  )),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  data_origin     TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_company_id ON users(company_id);

-- 3. Construction Projects (One Company Owns Multiple Projects)
CREATE TABLE IF NOT EXISTS projects (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id                UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  code                      TEXT NOT NULL,
  name                      TEXT NOT NULL,
  rera_number               TEXT NOT NULL,
  city                      TEXT NOT NULL,
  state_code                CHAR(2) NOT NULL,
  state_name                TEXT NOT NULL,
  project_type              TEXT NOT NULL CHECK (project_type IN (
                              'RESIDENTIAL_HIGHRISE',
                              'COMMERCIAL_PARK',
                              'INDUSTRIAL_LOGISTICS',
                              'VILLA_TOWNSHIP'
                            )),
  status                    TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN (
                              'PLANNING', 'ACTIVE', 'HANDOVER', 'COMPLETED'
                            )),
  original_budget_paise     BIGINT NOT NULL CHECK (original_budget_paise > 0),
  revised_budget_paise      BIGINT NOT NULL CHECK (revised_budget_paise > 0),
  start_date                DATE NOT NULL,
  target_completion_date    DATE NOT NULL,
  physical_progress_percent SMALLINT NOT NULL DEFAULT 0 CHECK (physical_progress_percent BETWEEN 0 AND 100),
  data_origin               TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE')),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, code)
);

CREATE INDEX IF NOT EXISTS idx_projects_company_id ON projects(company_id);

-- 4. Project-Scoped Employee Assignments (RBAC Enforcement)
CREATE TABLE IF NOT EXISTS project_memberships (
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_memberships_user ON project_memberships(company_id, user_id);

-- 5. Contractors, Suppliers & Consultants
CREATE TABLE IF NOT EXISTS vendors (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id                UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  name                      TEXT NOT NULL,
  vendor_role               TEXT NOT NULL DEFAULT 'CONTRACTOR' CHECK (vendor_role IN ('CONTRACTOR', 'MATERIAL_SUPPLIER', 'CONSULTANT')),
  trade_category            TEXT NOT NULL,
  gstin                     CHAR(15) NOT NULL,
  pan                       CHAR(10) NOT NULL,
  state_code                CHAR(2) NOT NULL,
  state_name                TEXT NOT NULL,
  contractor_type           TEXT NOT NULL CHECK (contractor_type IN ('INDIVIDUAL_HUF', 'COMPANY_FIRM', 'PROFESSIONAL')),
  default_tds_section       TEXT NOT NULL CHECK (default_tds_section IN ('NONE', '194C_INDIVIDUAL', '194C_COMPANY', '194J_PROFESSIONAL')),
  contact_person            TEXT NOT NULL,
  contact_phone             TEXT NOT NULL,
  contact_email             TEXT NOT NULL,
  msme_registered           BOOLEAN NOT NULL DEFAULT FALSE,
  empanelment_status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (empanelment_status IN ('ACTIVE', 'ON_HOLD')),
  gstin_verification_status TEXT NOT NULL DEFAULT 'PENDING_CHECK' CHECK (gstin_verification_status IN ('VERIFIED_CHECKSUM', 'PENDING_CHECK', 'MISMATCH')),
  gstin_entity_type         TEXT,
  gstin_verified_at         TIMESTAMPTZ,
  gstin_verified_by_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  data_origin               TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE')),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, gstin)
);

CREATE INDEX IF NOT EXISTS idx_vendors_company_id ON vendors(company_id);

-- 5b. Structured Vendor Performance Evaluations
CREATE TABLE IF NOT EXISTS vendor_evaluations (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  vendor_id            UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
  project_id           UUID REFERENCES projects(id) ON DELETE RESTRICT,
  quality_score        NUMERIC(3,2) NOT NULL CHECK (quality_score BETWEEN 1 AND 5),
  timeliness_score     NUMERIC(3,2) NOT NULL CHECK (timeliness_score BETWEEN 1 AND 5),
  safety_score         NUMERIC(3,2) NOT NULL CHECK (safety_score BETWEEN 1 AND 5),
  documentation_score  NUMERIC(3,2) NOT NULL CHECK (documentation_score BETWEEN 1 AND 5),
  composite_score      NUMERIC(3,2) NOT NULL CHECK (composite_score BETWEEN 1 AND 5),
  remarks              TEXT NOT NULL,
  evaluated_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  evaluated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data_origin          TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE'))
);

CREATE INDEX IF NOT EXISTS idx_vendor_evaluations_company_vendor ON vendor_evaluations(company_id, vendor_id);

-- 5c. Statutory & Contractual Compliance Due Date Tracker
CREATE TABLE IF NOT EXISTS vendor_compliance_items (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  vendor_id            UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
  category             TEXT NOT NULL CHECK (category IN (
                         'GSTR_1_FILING',
                         'EPF_ESIC_CHALLAN',
                         'BOCW_LABOUR_LICENSE',
                         'CAR_WC_INSURANCE',
                         'MSME_UDYAM',
                         'SAFETY_TEST_CERT'
                       )),
  title                TEXT NOT NULL,
  due_date             DATE NOT NULL,
  status               TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLIANT')),
  reference_number     TEXT,
  notes                TEXT,
  verified_by_user_id  UUID REFERENCES users(id) ON DELETE RESTRICT,
  verified_at          TIMESTAMPTZ,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data_origin          TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE'))
);

CREATE INDEX IF NOT EXISTS idx_vendor_compliance_company_due ON vendor_compliance_items(company_id, due_date ASC);

-- 6. BOQ Cost Heads (Project Budget Control)
CREATE TABLE IF NOT EXISTS boq_cost_heads (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id                UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  project_id                UUID NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  cost_code                 TEXT NOT NULL,
  title                     TEXT NOT NULL,
  original_budget_paise     BIGINT NOT NULL CHECK (original_budget_paise > 0),
  approved_amendments_paise BIGINT NOT NULL DEFAULT 0,
  revised_budget_paise      BIGINT NOT NULL CHECK (revised_budget_paise > 0),
  data_origin               TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE')),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, cost_code)
);

CREATE INDEX IF NOT EXISTS idx_boq_company_project ON boq_cost_heads(company_id, project_id);

-- 7. Running Account (RA) Bills & Vendor Payment Requests (Human Approval Required)
CREATE TABLE IF NOT EXISTS payment_requests (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  cost_head_id         UUID NOT NULL REFERENCES boq_cost_heads(id) ON DELETE RESTRICT,
  vendor_id            UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
  bill_number          TEXT NOT NULL,
  work_description     TEXT NOT NULL,
  taxable_paise        BIGINT NOT NULL CHECK (taxable_paise > 0),
  gst_rate_percent     SMALLINT NOT NULL CHECK (gst_rate_percent IN (0, 5, 12, 18, 28)),
  supply_type          TEXT NOT NULL CHECK (supply_type IN ('INTRA_STATE', 'INTER_STATE')),
  cgst_paise           BIGINT NOT NULL CHECK (cgst_paise >= 0),
  sgst_paise           BIGINT NOT NULL CHECK (sgst_paise >= 0),
  igst_paise           BIGINT NOT NULL CHECK (igst_paise >= 0),
  total_gst_paise      BIGINT NOT NULL CHECK (total_gst_paise = cgst_paise + sgst_paise + igst_paise),
  gross_invoice_paise  BIGINT NOT NULL CHECK (gross_invoice_paise = taxable_paise + total_gst_paise),
  tds_section          TEXT NOT NULL CHECK (tds_section IN ('NONE', '194C_INDIVIDUAL', '194C_COMPANY', '194J_PROFESSIONAL')),
  tds_rate_percent     NUMERIC(5,2) NOT NULL CHECK (tds_rate_percent >= 0),
  tds_paise            BIGINT NOT NULL CHECK (tds_paise >= 0),
  retention_percent    NUMERIC(5,2) NOT NULL CHECK (retention_percent BETWEEN 0 AND 25),
  retention_paise      BIGINT NOT NULL CHECK (retention_paise >= 0),
  net_payable_paise    BIGINT NOT NULL CHECK (net_payable_paise = gross_invoice_paise - tds_paise - retention_paise AND net_payable_paise > 0),
  status               TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PAID')),
  submitted_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  submitted_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by_user_id  UUID REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at          TIMESTAMPTZ,
  review_notes         TEXT,
  paid_by_user_id      UUID REFERENCES users(id) ON DELETE RESTRICT,
  paid_at              TIMESTAMPTZ,
  utr_reference        TEXT,
  data_origin          TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE')),
  -- Maker-checker database invariant: submitter cannot approve/reject own payment request
  CONSTRAINT chk_payment_maker_checker CHECK (reviewed_by_user_id IS NULL OR reviewed_by_user_id <> submitted_by_user_id),
  UNIQUE (company_id, project_id, bill_number)
);

CREATE INDEX IF NOT EXISTS idx_payments_company_project ON payment_requests(company_id, project_id, status);

-- 8. Budget Amendment Proposals (Human Approval Required)
CREATE TABLE IF NOT EXISTS budget_revisions (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  cost_head_id         UUID NOT NULL REFERENCES boq_cost_heads(id) ON DELETE RESTRICT,
  revision_number      TEXT NOT NULL,
  delta_paise          BIGINT NOT NULL CHECK (delta_paise <> 0),
  justification        TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
  submitted_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  submitted_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by_user_id  UUID REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at          TIMESTAMPTZ,
  review_notes         TEXT,
  data_origin          TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE')),
  CONSTRAINT chk_budget_maker_checker CHECK (reviewed_by_user_id IS NULL OR reviewed_by_user_id <> submitted_by_user_id)
);

CREATE INDEX IF NOT EXISTS idx_budget_revisions_company ON budget_revisions(company_id, project_id);

-- 9. Site Daily Progress Reports (DPR)
CREATE TABLE IF NOT EXISTS site_dprs (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  project_id             UUID NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  report_date            DATE NOT NULL,
  weather                TEXT NOT NULL CHECK (weather IN ('CLEAR', 'HUMID', 'LIGHT_RAIN', 'HEAVY_RAIN')),
  skilled_labour_count   INTEGER NOT NULL CHECK (skilled_labour_count >= 0),
  unskilled_labour_count INTEGER NOT NULL CHECK (unskilled_labour_count >= 0),
  concrete_poured_cum    NUMERIC(10,2) NOT NULL CHECK (concrete_poured_cum >= 0),
  steel_consumed_mt      NUMERIC(10,2) NOT NULL CHECK (steel_consumed_mt >= 0),
  milestone_summary      TEXT NOT NULL,
  safety_incident_count  INTEGER NOT NULL DEFAULT 0 CHECK (safety_incident_count >= 0),
  logged_by_user_id      UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  logged_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data_origin            TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE'))
);

CREATE INDEX IF NOT EXISTS idx_site_dprs_company_project ON site_dprs(company_id, project_id, report_date DESC);

-- 10. Append-Only Immutable Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  project_id    UUID REFERENCES projects(id) ON DELETE RESTRICT,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_name    TEXT NOT NULL,
  actor_role    TEXT NOT NULL,
  action        TEXT NOT NULL,
  entity_type   TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  summary       TEXT NOT NULL,
  metadata      JSONB,
  data_origin   TEXT NOT NULL DEFAULT 'LIVE' CHECK (data_origin IN ('DEMO', 'LIVE')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_company_created ON audit_logs(company_id, created_at DESC);

-- Prevent mutation of audit_logs once written
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only and cannot be updated or deleted.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

-- Row-Level Security (RLS) Tenant Isolation Template (enable when using per-request app.company_id session setting)
-- ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
-- CREATE POLICY tenant_isolation_projects ON projects
--   USING (company_id = current_setting('app.current_company_id', true)::uuid);
