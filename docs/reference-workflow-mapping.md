# Reference workflow mapping

The skill's default property-insurance scope is mapped to the implemented artifacts. The supplied thick-client reference was **not present** in this workspace, so the mapping is to the functional scope table itself, not to a reference application's screens.

**Status key:** *verified* = exercised by a Jest test or the browser acceptance run; *static* = present in source and read, not run; *missing* = not implemented.

| Area | Required behaviour | Implemented in | Status |
| --- | --- | --- | --- |
| Authentication | Login, logout, expiry, password change, lockout, role menus, server-side authorization | `server/services/auth.js`, `server/security/permissions.js`, `client/src/views/LoginView.js`, `AccountView.js` | verified (sessions-and-lockout, workflows, acceptance login) |
| Password reset | Administrator reset; user-initiated "forgot password" | `auth.js` (resetPassword), `AdminView.js` | administrator reset **verified** (lifecycle-and-reset test); self-service reset **missing** (no e-mail channel) |
| Customers and properties | Bounded search, create, edit, duplicates, property risk, history | `server/services/customers.js`, `client/src/views/CustomersView.js` | verified |
| Policies: quote, bind | Coverage and premium, referral, bind, status transitions | `server/services/policies.js`, `server/domain/rating.js`, `server/domain/lifecycle.js` | verified |
| Policies: endorse, renew, cancel, reinstate | Re-rate, new invoice for difference, renewal quotes, expiry, pro-rata refund, 30-day reinstatement | `policies.js` (endorse, renew, cancel, reinstate), `server/jobs/batch.js` (renewal, expiration) | verified (workflows, lifecycle-and-reset, jobs) |
| Claims: FNOL, assign, reserve, pay, settle | Validation, reserve limit, approval threshold | `server/services/claims.js`, `client/src/views/ClaimsView.js` | verified (workflows, persistence) |
| Claims: deny, fraud review | Deny only without payments; fraud review with supervisor clear | `claims.js` (deny, setFraudReview) | verified |
| Claims: subrogation and recoveries | Recoveries capped at amount paid | `claims.js` (recover), `claim_recoveries` table | verified |
| Underwriting | Risk evaluation, referral queue and decisions | `policies.js` (referral reasons, decideReferral), `server/services/underwriting.js` (referralQueue), `UnderwritingView.js` | verified |
| Underwriting: rating-table maintenance, moratoriums | Editable factors; moratorium rules | `underwriting.js`, `server/domain/moratorium.js`, `rating.js` (reads the `rating_factors` table), `UnderwritingView.js` | verified (work-areas test, browser acceptance) |
| Billing: invoices, payments, balances | Overpayment refused; invoice paid on full payment | `server/services/billing.js` | verified |
| Billing: refunds | Threshold approval; self-approval refused; wrong approver refused | `billing.js` (issueRefund) | verified |
| Billing: payment plans | Instalments that sum exactly to the premium | `billing.js` (createPaymentPlan) | verified |
| Bind premium invoice | Bind creates the first-year premium invoice | `policies.js` (bind) | verified (fixed during this build) |
| Reinsurance treaties and cessions | Treaties and a cession report | `server/services/reinsurance.js`, `ReinsuranceView.js` | verified (work-areas test, browser acceptance) |
| Commission report; claim-level reinsurance recoveries | Flat-rate commission by underwriter for a month; ceded share of a claim | `billing.js` (commissionReport), `BillingView.js` | commission report **verified** (browser end-to-end run); agent-level commission accounting and claim recoveries **missing** |
| Documents, correspondence, templates | Upload, view, letters | `documents.js`, `correspondence.js`, `DocumentsView.js` | verified (upload limits, signature check, tamper check, authorization, draft and simulated send; browser acceptance); sending is a local simulation |
| Tasks, diaries, notifications | Persisted work items and alerts | `workflow.js`, `WorkflowView.js`, `jobs/batch.js` | verified (work-areas, jobs, browser acceptance) |
| Reporting | Filtered policy, claims, billing, operational reports; CSV escaping; generated time | `server/services/reports.js`, `client/src/views/ReportsView.js`, `client/src/lib/download.js` | verified (CSV header, unknown filter, aging/summary; browser CSV export enabled) |
| Print and preview | Report print | `ReportsView.js` (Print / preview), `@media print` in `app.css` | **static** (no test opened the print dialog) |
| Administration and audit | Users, roles, job logs, audit search, no passwords in audit | `server/services/auth.js` (admin), `audit.js`, `AdminView.js` | verified |
| Operations and batch | Dashboard, connection status, six repeatable jobs | `server/jobs/batch.js`, `DashboardView.js` | verified (jobs test runs all six and checks notifications and idempotence; one job run through the API); the scheduler timer is **static** |

## Reading this table

"Missing" rows are listed so no one assumes they exist. Remaining work is in [status.md](status.md#remaining-work-not-yet-done).
