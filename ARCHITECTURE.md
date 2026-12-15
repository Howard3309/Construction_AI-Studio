# RAJBUILD OS — System Architecture

## 1. Architectural Principles

1. **Deterministic Financial Core (`src/domain/finance.ts`)**: All currency math operates on integer paise (`1 INR = 100 paise`). Tax splits (`CGST + SGST === totalGstPaise`), TDS deductions (CBDT Circular 23/2017 taxable base), retention calculations, and portfolio aggregations are pure functions covered by automated unit tests and executed authoritatively on the server—client-calculated totals are preview-only and never trusted on write.
2. **Server-Enforced Multi-Tenant & Project-Scoped RBAC (`src/domain/rbac.ts`, `server.ts`)**:
   - Every `/api/*` business endpoint passes through `requireAuth` (verifying HMAC-SHA256 Bearer token signature, expiry, revocation list, and active employee status).
   - Every mutation and read evaluates `authorizeAction(...)` against the caller's `companyId`, `role`, and `assignedProjectIds`.
   - Maker-checker separation is enforced on both RA bill approvals and BOQ budget revisions (`submittedByUserId !== actor.id`).
3. **Clear Separation of Demo vs. Live Records**:
   - Seeded sandbox records carry `dataOrigin: 'DEMO'`.
   - All records created by authenticated users carry `dataOrigin: 'LIVE'`.
   - The active storage mode (`SANDBOX_DEMO` vs. `POSTGRESQL`) is exposed transparently without fabricating live database connectivity.

## 2. Module Layout

| Path | Responsibility |
| --- | --- |
| `db/schema.sql` | Production PostgreSQL 16 schema (`companies`, `users`, `projects`, `project_memberships`, `vendors`, `vendor_evaluations`, `vendor_compliance_items`, `boq_cost_heads`, `payment_requests`, `budget_revisions`, `site_dprs`, append-only `audit_logs` trigger, and RLS policy template). |
| `src/domain/types.ts` | Shared strict TypeScript domain contracts across server and client. |
| `src/domain/finance.ts` | Pure integer-paise INR, GST, TDS, retention, portfolio variance, and `Asia/Kolkata` IST formatting functions. |
| `src/domain/vendors.ts` | Pure Indian GSTIN structural + GSTN Mod-36 checksum verification, weighted vendor rating engine, and IST compliance due date tracker logic. |
| `src/domain/gstnProtocol.ts` | Pure GSTN Public API protocol implementation: URI/version/host validation, mandatory header validation (`412`), `REQ2` AES-256-ECB + HMAC-SHA256 crypto, `REQ3` unencrypted Base64 + SHA-256 file payloads (`415`), `RES7`/`RES3` envelope decoding, and HTTP status mapping (`408` 15s timeout). |
| `src/domain/appyflowProtocol.ts` | Pure Appyflow Technologies GST & HSN API validators and parsers (`/api/verifyGST`, `/api/GST/filing-details`, `/api/GST/filing-frequency`, `/api/hsn_code_details`). |
| `src/domain/rbac.ts` | Pure tenant isolation, project-scoping, role permission matrix, and maker-checker rules. |
| `src/server/auth.ts` | `crypto.scryptSync` password hashing with per-user random salt, `timingSafeEqual` verification, and HMAC-SHA256 Bearer session tokens with server-side logout revocation. |
| `src/server/appyflowClient.ts` | Server-only Appyflow Technologies HTTPS POST client sending `APPYFLOW_KEY_SECRET` in JSON request body (never query strings) with 15-second timeout and honest `NOT_CONFIGURED` fallback. |
| `src/server/gstnClient.ts` | Unified server-only GST verification gateway routing to Appyflow when `APPYFLOW_KEY_SECRET` is configured or direct GSTN Public API (`GET /{version}/search?action=TP&gstin=...`) when `GSTN_*` credentials are configured. |
| `src/server/store.ts` | Multi-tenant repository layer implementing Local Sandbox Mode with two independent tenants (`RAJ ENTERPRISES` and `Deccan Infra Developers`). |
| `server.ts` | Express HTTP API server + Vite dev middleware / production static serving on port `3000`. |
| `src/lib/api.ts` | Typed browser API client holding Bearer tokens strictly in JS memory (never `localStorage` or `sessionStorage`). |
| `src/components/*` | Modular React workspace views (`AuthScreen`, `OverviewSection`, `PaymentsSection`, `BudgetSection`, `VendorsSection`, `VendorGstinVerifierPanel`, `SiteProgressSection`, `TeamSection`, `AuditSection`). |

## 3. Security Controls

- **Password Storage**: Per-user 16-byte random salt + `scrypt` 64-byte derived key, verified via constant-time `crypto.timingSafeEqual`. No hardcoded plaintext passwords exist in the repository.
- **Token Hygiene**: Short-lived signed Bearer tokens stored in React/JS memory only, invalidated server-side on logout.
- **Database Integrity (`db/schema.sql`)**:
  - `CHECK` constraints enforce `total_gst_paise = cgst_paise + sgst_paise + igst_paise`, `net_payable_paise = gross_invoice_paise - tds_paise - retention_paise`, and `reviewed_by_user_id <> submitted_by_user_id`.
  - PostgreSQL `BEFORE UPDATE OR DELETE` trigger (`trg_audit_logs_immutable`) prevents tampering with `audit_logs`.
