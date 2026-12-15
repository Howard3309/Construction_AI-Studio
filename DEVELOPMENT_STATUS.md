# RAJBUILD OS — Development Status

Last Updated: 2026-12-15 (IST)

## Completed Work

- **Domain & Deterministic Financial Engine (`src/domain/finance.ts`, `src/domain/rbac.ts`, `src/domain/vendors.ts`)**:
  - Exact integer-paise INR formatting (`en-IN` Lakhs/Crores), GSTIN validation, Intra-State (`CGST`/`SGST`) vs. Inter-State (`IGST`) calculation, Income Tax Act Sec 194C/194J TDS, retention money, portfolio utilization, and `Asia/Kolkata` (IST) timestamp formatting.
  - Deterministic Indian GSTIN structural + State/UT + PAN entity + official GSTN Mod-36 checksum verification, weighted 4-criteria vendor rating scores (`Quality 30%`, `Timeliness 30%`, `Safety 20%`, `GST & Docs 20%`), and IST statutory compliance due date classification (`Overdue`, `Due Soon ≤15d`, `Upcoming`, `Compliant`).
  - Spec-compliant **Appyflow GST/HSN & Direct GSTN Public API Integration (`src/domain/appyflowProtocol.ts`, `src/server/appyflowClient.ts`, `src/domain/gstnProtocol.ts`, `src/server/gstnClient.ts`)**: Live GST taxpayer verification (`/api/verifyGST` & GSTN `GET /{version}/search`), GSTR filing history (`/api/GST/filing-details`), quarterly M/Q filing frequency (`/api/GST/filing-frequency`), and HSN/SAC GST rate lookup (`/api/hsn_code_details`), plus full `REQ2` AES-256-ECB/HMAC-SHA256 & `REQ3` file hashing and honest `NOT_CONFIGURED` standby when server secrets are unset.
  - Multi-tenant isolation, project-scoped employee authorization, role permission matrix (including `MANAGE_VENDORS` and `RATE_VENDORS`), and maker-checker self-approval prevention.
  - Automated unit test suites (`src/domain/finance.test.ts`, `src/domain/rbac.test.ts`, `src/domain/vendors.test.ts`, `src/domain/gstnProtocol.test.ts`, `src/domain/appyflowProtocol.test.ts`) running via `node:test` + `tsx`.
- **PostgreSQL 16 Relational Schema (`db/schema.sql`)**:
  - Complete DDL for 12 relational tables (including `vendors`, `vendor_evaluations`, and `vendor_compliance_items`) with `BIGINT` paise columns, maker-checker `CHECK` constraints, append-only `audit_logs` immutability trigger, composite tenant indexes, and RLS policy template.
- **Full-Stack Express API & Authentication (`server.ts`, `src/server/auth.ts`, `src/server/store.ts`)**:
  - Individual employee login (`scrypt` + `timingSafeEqual`), one-time first-run Company Admin password claim, and local non-production Sandbox Role Preview for evaluating multi-tenant isolation and RBAC.
  - End-to-end REST APIs for workspace hydration, project registration, employee onboarding, RA bill submission/approval/rejection/UTR settlement, BOQ budget revision proposals/approvals, site DPR logging, and supplier/contractor onboarding, GSTIN verification (Mod-36 + Appyflow / GSTN Public API), GSTR filing history & frequency, HSN/SAC rate lookup, performance rating, and compliance due date resolution.
- **Executive Web Workspace (`src/App.tsx`, `src/components/*`)**:
  - Responsive multi-module SaaS dashboard with clear `Demo` vs. `Live` record provenance, project scope filtering, real-time deterministic GST/TDS preview, inline maker-checker review queues, a comprehensive **Suppliers & Contractors** tab (`VendorsSection`, `VendorGstinVerifierPanel`, `GstFilingAndHsnPanel`), and immutable IST audit trail viewer.

## Remaining Work

1. **Live PostgreSQL Repository Adapter**: Install `pg` (and optional Drizzle ORM) and implement `PostgresStore` matching the `RajbuildStore` interface once a live PostgreSQL instance and `DATABASE_URL` secret are provisioned.
2. **Work Orders (WO) & Subcontractor Contracts**: Link formal Work Orders with retention terms directly to BOQ cost heads and vendor RA bills.
3. **Document Attachments & GST GSTR-2B Reconciliation Export**: Add PDF/CSV export for certified RA bills, TDS challan summaries, and GSTR-2B purchase registers.
4. **Optional AI Variance Explainer**: Add read-only Gemini narrative commentary over deterministically computed budget variances (strictly non-authoritative, never computing figures).

## Current Blockers & Required Setup

- **Live Database Provisioning**: No external PostgreSQL server or `DATABASE_URL` credential is currently connected in this runtime environment (and managed cloud database setup was declined). The application therefore runs honestly in **Local Sandbox Mode** (in-memory persistence across active server uptime, clearly marked in the UI) until `DATABASE_URL` is configured and the PostgreSQL adapter is enabled.
- **Live GST / HSN Credentials**: Both Appyflow Technologies and Direct GSTN adapters are wired end-to-end, but run in **Standby (`NOT_CONFIGURED`)** until `APPYFLOW_KEY_SECRET` (single key enabling GST verification, GSTR filing details, M/Q frequency, and HSN/SAC lookup) or direct `GSTN_*` credentials are added in server environment secrets.
- **Production Secrets**: Before deploying externally, configure `ADMIN_BOOTSTRAP_PASSCODE` (or complete First-Run Admin Setup), `SESSION_SECRET` (32+ random bytes), and `DATABASE_URL` in environment secrets.
