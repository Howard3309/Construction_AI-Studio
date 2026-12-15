# RAJBUILD OS by RAJ ENTERPRISES

A multi-tenant, role-based construction management SaaS platform engineered for Indian real estate developers.

## Core Capabilities

- **Multi-Tenant Isolation**: Independent companies (e.g., `RAJ ENTERPRISES` and `Deccan Infra Developers`) with strict server-side `companyId` enforcement and PostgreSQL Row-Level Security (RLS) schema support.
- **Individual Employee Logins & Project-Scoped RBAC**: Every employee authenticates individually (server-side `crypto.scrypt` password hashing + HMAC-SHA256 Bearer tokens held strictly in browser memory). Roles (`COMPANY_ADMIN`, `FINANCE_CONTROLLER`, `PROJECT_MANAGER`, `SITE_ENGINEER`, `AUDITOR`) and project assignments are enforced on every backend route.
- **Deterministic INR, GST & TDS Financial Engine**:
  - Exact integer-paise arithmetic (`BIGINT` in PostgreSQL, integer paise in TypeScript) with zero floating-point drift.
  - Automatic Intra-State (`CGST` + `SGST`) vs. Inter-State (`IGST`) tax split derived from company and vendor 2-digit GSTIN state codes.
  - Income Tax Act TDS deductions under Section 194C (1% Individual/HUF, 2% Company/Firm) and Section 194J (10% Professional/Technical) calculated on taxable value excluding GST (per CBDT Circular No. 23/2017).
  - Works-contract retention money tracking and bank NEFT/RTGS UTR settlement recording.
- **Maker-Checker Human Approval Governance**: Running Account (RA) bills and BOQ budget revisions require separate authorised human sign-off (`submittedByUserId !== reviewedByUserId`) enforced on both the API server and PostgreSQL schema constraints.
- **Indian Construction Workflows & IST Audit Trail**: RERA registration tracking, BOQ cost-head controls, Site Daily Progress Reports (labour headcount, RMC concrete in m³, TMT steel in MT, HSE safety incidents), and an append-only audit log formatted in `Asia/Kolkata` (IST).

## Local Development & Verification

```bash
# Run deterministic unit tests (INR/GST/TDS math & RBAC/maker-checker rules)
npm test

# Type-check codebase
npm run lint

# Build production frontend bundle
npm run build
```

## Environment Configuration (`.env.example`)

- `DATABASE_URL`: PostgreSQL 16 connection string for live relational persistence. When unset, the server runs transparently in **Local Sandbox Mode** with seeded `Demo` tenant data while marking all session-created records as `Live`.
- `ADMIN_BOOTSTRAP_PASSCODE`: Optional server-side initial passcode for the primary Company Admin (`rajesh.sharma@rajenterprises.in`). When unset, the first operator can claim the admin password once via the inline **First-Run Admin Setup** form.

## PostgreSQL Schema Setup

Apply the production relational schema to a PostgreSQL 16 database:

```bash
psql "$DATABASE_URL" -f db/schema.sql
```
