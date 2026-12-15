# RAJBUILD OS — Firestore Security Specification

## Phase 0: Core Data Invariants
1. **Default-Deny & Verified Identity**: Every path is denied by default (`match /{document=**} { allow read, write: if false; }`). Every allowed operation requires `request.auth != null && request.auth.token.email_verified == true`.
2. **Strict Multi-Tenant Isolation**: All operational business entities live under `/companies/{companyId}/...`. Every read and write validates active membership in `/companies/{companyId}/members/$(request.auth.uid)` and checks `resource.data.companyId == companyId`.
3. **PII Isolation**: `/users/{uid}` is strictly readable and writable only by the owner (`request.auth.uid == uid`) or the bootstrapped platform admin (`officialraj0080@gmail.com` with verified email). No cross-user directory listing is permitted on `/users`.
4. **Project-Scoped RBAC**: Company-wide roles (`COMPANY_ADMIN`, `FINANCE_CONTROLLER`, `AUDITOR`) can read all projects within their company. Project-scoped roles (`PROJECT_MANAGER`, `SITE_ENGINEER`) can read and act ONLY on records whose `projectId` is present in their `members/{uid}.assignedProjectIds` array.
5. **Maker-Checker Segregation of Duties**:
   - On `paymentRequests`: An approver or disburser MUST be `COMPANY_ADMIN` or `FINANCE_CONTROLLER` AND MUST satisfy `resource.data.submittedByUserId != request.auth.uid`.
   - On `budgetRevisions`: An approver MUST be `COMPANY_ADMIN` or `FINANCE_CONTROLLER` AND MUST satisfy `resource.data.submittedByUserId != request.auth.uid`.
6. **Terminal State Locking**:
   - `paymentRequests` in `PAID` or `REJECTED` status cannot be modified or deleted.
   - `budgetRevisions` in `APPROVED` or `REJECTED` status cannot be modified or deleted.
7. **Immutable Financial & Governance Records**:
   - `auditLogs`, `dprs`, and `vendorEvaluations` are strictly append-only (`allow update, delete: if false;`).
   - Deleting projects, cost heads, vendors, compliance items, payment requests, or budget revisions is prohibited (`allow delete: if false;`).
8. **Strict Schema & Bounds Validation**:
   - Every string field enforces minimum and maximum `.size()` bounds.
   - Every numeric financial field (paise) enforces integer type and safe upper bounds (`MAX_SAFE_TAXABLE_PAISE = 10_000_000_000_000`, `MAX_SAFE_BUDGET_PAISE = 100_000_000_000_000`) and positive revised budgets.
   - Every update enforces exact `affectedKeys().hasOnly(...)` whitelists to block shadow field injection.

## The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read/Write**: Member of `comp-alpha` attempts to read or create a payment request in `/companies/comp-raj/paymentRequests/{id}` -> **DENIED**.
2. **Self-Role Escalation**: A `SITE_ENGINEER` attempts to update `/companies/{companyId}/members/{selfUid}` to set `role: 'COMPANY_ADMIN'` -> **DENIED**.
3. **Self-Approval Maker-Checker Bypass**: A `COMPANY_ADMIN` submits a payment request (`submittedByUserId == uid`) and immediately attempts to update `status: 'APPROVED'` -> **DENIED**.
4. **Self-Disbursement Bypass**: A `FINANCE_CONTROLLER` who submitted a bill (even if approved by someone else) attempts to mark it `PAID` -> **DENIED**.
5. **Terminal State Re-opening**: A `COMPANY_ADMIN` attempts to mutate a `PAID` payment request back to `APPROVED` or alter `netPayablePaise` -> **DENIED**.
6. **Shadow Update Injection**: A `FINANCE_CONTROLLER` approves a payment request while simultaneously smuggling a mutated `taxablePaise` or `vendorId` in the update payload -> **DENIED** by `affectedKeys().hasOnly(...)`.
7. **Audit Log Tampering**: Any user (including `COMPANY_ADMIN`) attempts to update or delete a document in `/companies/{companyId}/auditLogs/{logId}` -> **DENIED**.
8. **Project Scope Escape**: A `PROJECT_MANAGER` assigned only to `proj-raj-tower` attempts to read a DPR or submit a bill for `proj-raj-park` -> **DENIED**.
9. **Negative Revised Budget Poisoning**: An update to `/companies/{companyId}/costHeads/{costHeadId}` sets `revisedBudgetPaise: -5000` -> **DENIED**.
10. **PII Harvesting**: A signed-in user attempts to `list` `/users` to scrape emails and roles of other tenants -> **DENIED**.
11. **Unverified Email Spoofing**: An account with `email_verified == false` attempts to bootstrap or read company records -> **DENIED**.
12. **DoS Oversized Payload**: A user attempts to create a vendor or DPR with a 50,000-character string or 1,000-element `assignedProjectIds` array -> **DENIED** by `.size()` bounds.
