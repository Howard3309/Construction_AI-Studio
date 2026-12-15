# RAJBUILD OS — Development Status

Last Updated: 2026-12-14 (IST)

## Completed Work

- **Domain & Deterministic Financial Engine (`src/domain/finance.ts`, `src/domain/rbac.ts`)**:
  - Exact integer-paise INR formatting (`en-IN` Lakhs/Crores), GSTIN validation, Intra-State (`CGST`/`SGST`) vs. Inter-State (`IGST`) calculation, Income Tax Act Sec 194C/194J TDS, retention money, portfolio utilization, and `Asia/Kolkata` (IST) timestamp formatting.
  - Multi-tenant isolation, project-scoped employee authorization, role permission matrix, and maker-checker self-approval prevention.
  - Unit tests (`src/domain/finance.test.ts`, `src/domain/rbac.test.ts`) running via `node:test` + `tsx`.
- **PostgreSQL 16 Relational Schema (`db/schema.sql`)**:
  - Complete DDL for 10 relational tables with `BIGINT` paise columns, maker-checker `CHECK` constraints, append-only `audit_logs` immutability trigger, composite tenant indexes, and RLS policy template.
- **Full-Stack Express API & Authentication (`server.ts`, `src/server/auth.ts`, `src/server/store.ts`)**:
  - Individual employee login (`scrypt` + `timingSafeEqual`), one-time first-run Company Admin password claim, and local non-production Sandbox Role Preview for evaluating multi-tenant isolation and RBAC.
  - End-to-end REST APIs for workspace hydration, project registration, employee onboarding, RA bill submission/approval/rejection/UTR settlement, BOQ budget revision proposals/approvals, and site DPR logging.
- **Executive Web Workspace (`src/App.tsx`, `src/components/*`)**:
  - Responsive multi-module SaaS dashboard with clear `Demo` vs. `Live` record provenance, project scope filtering, real-time deterministic GST/TDS preview, inline maker-checker review queues, and immutable IST audit trail viewer.

## Remaining Work

1. **Live PostgreSQL Repository Adapter**: Install `pg` (and optional Drizzle ORM) and implement `PostgresStore` matching the `RajbuildStore` interface once a live PostgreSQL instance and `DATABASE_URL` secret are provisioned.
2. **Vendor Master & Work Order (WO) Management**: Add CRUD workflows for onboarding new subcontractors/suppliers with GSTIN verification and issuing Work Orders linked to BOQ cost heads.
3. **Document Attachments & GST GSTR-2B Reconciliation Export**: Add PDF/CSV export for certified RA bills, TDS challan summaries, and GSTR-2B purchase registers.
4. **Optional AI Variance Explainer**: Add read-only Gemini narrative commentary over deterministically computed budget variances (strictly non-authoritative, never computing figures).

## Current Blockers & Required Setup

- **Live Database Provisioning**: No external PostgreSQL server or `DATABASE_URL` credential is currently connected in this runtime environment (and managed cloud database setup was declined). The application therefore runs honestly in **Local Sandbox Mode** (in-memory persistence across active server uptime, clearly marked in the UI) until `DATABASE_URL` is configured and the PostgreSQL adapter is enabled.
- **Production Secrets**: Before deploying externally, configure `ADMIN_BOOTSTRAP_PASSCODE` (or complete First-Run Admin Setup), `SESSION_SECRET` (32+ random bytes), and `DATABASE_URL` in environment secrets.
