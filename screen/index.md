# End-to-end run: screenshots and results

Run on 2026-12-22T09:26:11.475Z against http://127.0.0.1:3100 (synthetic demo data, loopback only).
Result: 182 passed, 0 failed, 175 screenshots.

Screenshots are numbered in the order they were taken. A `FAIL-` prefix marks a check that failed.
Temporary passwords are masked in the page before any screenshot.

| # | Result | Check | Screenshot |
| --- | --- | --- | --- |
| 1 | PASS | Sign-in screen shows the form and the demo-credentials hint | [01-login-screen.png](01-login-screen.png) |
| 2 | PASS | Wrong password is rejected with a generic message | [02-login-wrong-password.png](02-login-wrong-password.png) |
| 3 | PASS | Unknown user gets the same generic message (no user enumeration) | [03-login-unknown-user.png](03-login-unknown-user.png) |
| 4 | PASS | Keyboard-only sign-in works (autofocus, Tab, Enter) | [04-login-keyboard-only.png](04-login-keyboard-only.png) |
| 5 | PASS | Header shows the signed-in name and role plus the synthetic-data badge | [05-header-identity.png](05-header-identity.png) |
| 6 | PASS | Reloading the page requires signing in again (token kept in memory only) | [06-reload-needs-signin.png](06-reload-needs-signin.png) |
| 7 | PASS | Sign out returns to the sign-in screen | [07-signed-out.png](07-signed-out.png) |
| 8 | PASS | Administrator signs in | [08-admin-dashboard.png](08-admin-dashboard.png) |
| 9 | PASS | Users tab lists the seeded accounts | [09-admin-users.png](09-admin-users.png) |
| 10 | PASS | Create user tester: one-time temporary password is shown | [10-admin-user-created-tester.png](10-admin-user-created-tester.png) |
| 11 | PASS | Create user locker: one-time temporary password is shown | [11-admin-user-created-locker.png](11-admin-user-created-locker.png) |
| 12 | PASS | Duplicate username is rejected | [12-admin-duplicate-user.png](12-admin-duplicate-user.png) |
| 13 | PASS | Invalid username format is blocked by the form | [13-admin-invalid-username.png](13-admin-invalid-username.png) |
| 14 | PASS | Five failures lock the account; even the right password is refused | [14-lockout-account-locked.png](14-lockout-account-locked.png) |
| 15 | PASS | Administrator resets the locked user and receives a new temporary password | [15-admin-reset-password.png](15-admin-reset-password.png) |
| 16 | PASS | Reset clears the lock and forces a password change before anything else | [16-forced-change-screen.png](16-forced-change-screen.png) |
| 17 | PASS | No navigation is offered until the password is changed | [17-forced-change-no-menu.png](17-forced-change-no-menu.png) |
| 18 | PASS | Mismatched confirmation is refused | [18-forced-change-mismatch.png](18-forced-change-mismatch.png) |
| 19 | PASS | A password with no digit is refused by the server | [19-forced-change-weak-password.png](19-forced-change-weak-password.png) |
| 20 | PASS | A valid new password signs the user out to sign in again | [20-forced-change-done.png](20-forced-change-done.png) |
| 21 | PASS | The old temporary password no longer works | [21-forced-change-old-password-rejected.png](21-forced-change-old-password-rejected.png) |
| 22 | PASS | Signing in with the new password reaches the dashboard | [22-forced-change-signed-in.png](22-forced-change-signed-in.png) |
| 23 | PASS | My password screen is available from the menu | [23-my-password-screen.png](23-my-password-screen.png) |
| 24 | PASS | Wrong current password is refused | [24-my-password-wrong-current.png](24-my-password-wrong-current.png) |
| 25 | PASS | Voluntary password change works and the new password signs in | [25-my-password-changed.png](25-my-password-changed.png) |
| 26 | PASS | Administrator disables the user | [26-admin-user-disabled.png](26-admin-user-disabled.png) |
| 27 | PASS | A disabled user's open session ends on the next action | [27-session-ended-by-disable.png](27-session-ended-by-disable.png) |
| 28 | PASS | A disabled user cannot sign in (generic message) | [28-disabled-user-login.png](28-disabled-user-login.png) |
| 29 | PASS | Administrator re-enables the user | [29-admin-user-enabled.png](29-admin-user-enabled.png) |
| 30 | PASS | The re-enabled user signs in again | [30-enabled-user-login.png](30-enabled-user-login.png) |
| 31 | PASS | Administrator signs out | [31-admin-signed-out.png](31-admin-signed-out.png) |
| 32 | PASS | Underwriter signs in | [32-uw-dashboard.png](32-uw-dashboard.png) |
| 33 | PASS | Underwriter sees Policies and Underwriting but not Administration | [33-uw-menu.png](33-uw-menu.png) |
| 34 | PASS | Customer search returns rows | [34-customers-search.png](34-customers-search.png) |
| 35 | PASS | Customer detail shows properties and policies | [35-customer-detail.png](35-customer-detail.png) |
| 36 | PASS | An empty search shows an empty-state message | [36-customers-empty-search.png](36-customers-empty-search.png) |
| 37 | PASS | New customer is created and its detail opens | [37-customer-created.png](37-customer-created.png) |
| 38 | PASS | Duplicate customer e-mail is rejected | [38-customer-duplicate.png](38-customer-duplicate.png) |
| 39 | PASS | Add a low flood-risk property | [39-property-added-low.png](39-property-added-low.png) |
| 40 | PASS | Add a high flood-risk property | [40-property-added-high.png](40-property-added-high.png) |
| 41 | PASS | Duplicate property address is rejected | [41-property-duplicate.png](41-property-duplicate.png) |
| 42 | PASS | The customer now lists three properties | [42-customer-three-properties.png](42-customer-three-properties.png) |
| 43 | PASS | Q1: quote worksheet rates a normal risk as QUOTED (no referral) | [44-quote1-saved.png](44-quote1-saved.png) |
| 44 | PASS | Q1: only a QUOTED policy offers Bind | [45-quote1-detail.png](45-quote1-detail.png) |
| 45 | PASS | Q1: bind creates the policy and a premium invoice | [46-quote1-bound.png](46-quote1-bound.png) |
| 46 | PASS | Q1: the bind raised one premium invoice | [47-quote1-invoice.png](47-quote1-invoice.png) |
| 47 | PASS | Endorsement above the maximum sum insured is refused | [48-endorse-over-limit.png](48-endorse-over-limit.png) |
| 48 | PASS | Endorsement applies and raises an adjustment invoice | [49-endorse-applied.png](49-endorse-applied.png) |
| 49 | PASS | Q1: the policy now has two invoices | [50-endorse-two-invoices.png](50-endorse-two-invoices.png) |
| 50 | PASS | Q2: HIGH flood zone is referred to underwriting | [52-quote2-referred.png](52-quote2-referred.png) |
| 51 | PASS | Q2: referral approved on the policy screen returns it to QUOTED | [53-quote2-approved.png](53-quote2-approved.png) |
| 52 | PASS | Q3: sum insured above 1,500,000.00 is referred | [55-quote3-referred.png](55-quote3-referred.png) |
| 53 | PASS | Q4: the maximum sum insured (5,000,000.00) is accepted and referred | [57-quote4-referred.png](57-quote4-referred.png) |
| 54 | PASS | A sum insured above 5,000,000.00 is refused | [58-quote-over-maximum.png](58-quote-over-maximum.png) |
| 55 | PASS | Referral queue lists the new referred quotes | [59-referral-queue.png](59-referral-queue.png) |
| 56 | PASS | Q3: decline from the queue (prompt for the note) removes it from the queue | [60-referral-declined.png](60-referral-declined.png) |
| 57 | PASS | Q4: approve from the queue returns it to QUOTED | [61-referral-approved.png](61-referral-approved.png) |
| 58 | PASS | Q4: a QUOTED policy opens with a Bind action | [62-q4-quoted.png](62-q4-quoted.png) |
| 59 | PASS | Q4: bound | [63-q4-bound.png](63-q4-bound.png) |
| 60 | PASS | Q4: cancellation refund of 500.00 or more needs an approver | [64-q4-cancel-needs-approver.png](64-q4-cancel-needs-approver.png) |
| 61 | PASS | Q4: a wrong approver password is refused and the session stays open | [65-q4-cancel-wrong-approver.png](65-q4-cancel-wrong-approver.png) |
| 62 | PASS | Q4: an approver without billing approval rights is refused | [66-q4-cancel-unqualified-approver.png](66-q4-cancel-unqualified-approver.png) |
| 63 | PASS | Q4: cancellation succeeds with a valid supervisor approver | [67-q4-cancelled.png](67-q4-cancelled.png) |
| 64 | PASS | Q4: reinstated within 30 days returns to BOUND | [68-q4-reinstated.png](68-q4-reinstated.png) |
| 65 | PASS | Q4: the history table records quote, bind, cancel and reinstate | [69-q4-history.png](69-q4-history.png) |
| 66 | PASS | Q5: a cancellation refund under 500.00 needs no approver | [71-q5-cancelled-no-approver.png](71-q5-cancelled-no-approver.png) |
| 67 | PASS | Policy search filtered by status lists cancelled policies | [72-policies-filter-cancelled.png](72-policies-filter-cancelled.png) |
| 68 | PASS | Seeded moratoriums and rating factors are listed | [73-underwriting-overview.png](73-underwriting-overview.png) |
| 69 | PASS | A moratorium ending before it starts is refused | [74-moratorium-bad-dates.png](74-moratorium-bad-dates.png) |
| 70 | PASS | Moratorium is created | [75-moratorium-created.png](75-moratorium-created.png) |
| 71 | PASS | A quote for a property inside the moratorium is blocked | [76-moratorium-blocks-quote.png](76-moratorium-blocks-quote.png) |
| 72 | PASS | Moratorium is lifted | [77-moratorium-lifted.png](77-moratorium-lifted.png) |
| 73 | PASS | After the lift the same quote is rated | [78-moratorium-quote-after-lift.png](78-moratorium-quote-after-lift.png) |
| 74 | PASS | A rating factor of 0 basis points is refused | [79-rating-invalid.png](79-rating-invalid.png) |
| 75 | PASS | Rating factor change is saved (existing quotes keep their price) | [80-rating-saved.png](80-rating-saved.png) |
| 76 | PASS | Rating factor restored to its original value | [81-rating-restored.png](81-rating-restored.png) |
| 77 | PASS | A bound policy inside the 60-day window can be renewed | [82-renewal-created.png](82-renewal-created.png) |
| 78 | PASS | A second renewal for the same policy is refused | [83-renewal-duplicate.png](83-renewal-duplicate.png) |
| 79 | PASS | Renewal outside the 60-day window is refused | [84-renewal-too-early.png](84-renewal-too-early.png) |
| 80 | PASS | A policy with no documents shows the empty state | [85-documents-empty.png](85-documents-empty.png) |
| 81 | PASS | A disallowed file type is refused before upload | [86-documents-bad-type.png](86-documents-bad-type.png) |
| 82 | PASS | A text file uploads and is listed with a document number | [87-documents-uploaded.png](87-documents-uploaded.png) |
| 83 | PASS | Download returns exactly the uploaded content | [88-documents-downloaded.png](88-documents-downloaded.png) |
| 84 | PASS | A policy with no letters shows the empty state | [89-letters-empty.png](89-letters-empty.png) |
| 85 | PASS | A letter is drafted from the first template | [90-letters-drafted.png](90-letters-drafted.png) |
| 86 | PASS | The draft is marked as sent (local simulation, nothing is mailed) | [91-letters-sent.png](91-letters-sent.png) |
| 87 | PASS | A task is created and appears in the open list | [92-task-created.png](92-task-created.png) |
| 88 | PASS | A task with a past due date is flagged Overdue | [93-task-overdue-flag.png](93-task-overdue-flag.png) |
| 89 | PASS | A task is completed by its assignee | [94-task-completed.png](94-task-completed.png) |
| 90 | PASS | The Done list shows the completed task | [95-task-done-list.png](95-task-done-list.png) |
| 91 | PASS | A record with no diary notes shows the empty state | [96-diary-empty.png](96-diary-empty.png) |
| 92 | PASS | A diary note with a follow-up date is saved and listed | [97-diary-added.png](97-diary-added.png) |
| 93 | PASS | A follow-up date in the past is refused | [98-diary-past-followup.png](98-diary-past-followup.png) |
| 94 | PASS | Mark read clears one unread notification | [99-notification-marked-read.png](99-notification-marked-read.png) |
| 95 | PASS | Claims adjuster signs in | [100-adj-dashboard.png](100-adj-dashboard.png) |
| 96 | PASS | Claim search filtered by status lists reserved claims | [101-claims-filter-reserved.png](101-claims-filter-reserved.png) |
| 97 | PASS | FNOL with a loss date outside the policy term is refused | [102-fnol-outside-term.png](102-fnol-outside-term.png) |
| 98 | PASS | FNOL on a bound policy opens a claim and shows its detail | [103-claim1-opened.png](103-claim1-opened.png) |
| 99 | PASS | Claim is assigned to an adjuster | [104-claim1-assigned.png](104-claim1-assigned.png) |
| 100 | PASS | A reserve above the sum insured is refused | [105-claim1-reserve-too-high.png](105-claim1-reserve-too-high.png) |
| 101 | PASS | Reserve of 12,000.00 is set and the claim becomes RESERVED | [106-claim1-reserved.png](106-claim1-reserved.png) |
| 102 | PASS | A payment below 5,000.00 needs no approver | [107-claim1-pay-small.png](107-claim1-pay-small.png) |
| 103 | PASS | A payment of 5,000.00 or more needs an approver | [108-claim1-pay-needs-approver.png](108-claim1-pay-needs-approver.png) |
| 104 | PASS | A wrong approver password is refused and the session stays open | [109-claim1-pay-wrong-approver.png](109-claim1-pay-wrong-approver.png) |
| 105 | PASS | An approver without claim approval rights is refused | [110-claim1-pay-unqualified-approver.png](110-claim1-pay-unqualified-approver.png) |
| 106 | PASS | A payment of 6,000.00 succeeds with a supervisor approver | [111-claim1-pay-approved.png](111-claim1-pay-approved.png) |
| 107 | PASS | A payment above the outstanding reserve is refused | [112-claim1-pay-over-reserve.png](112-claim1-pay-over-reserve.png) |
| 108 | PASS | Paying the full reserve settles the claim | [113-claim1-settled.png](113-claim1-settled.png) |
| 109 | PASS | A recovery above the amount paid is refused | [114-claim1-recovery-too-high.png](114-claim1-recovery-too-high.png) |
| 110 | PASS | A subrogation recovery is recorded | [115-claim1-recovery.png](115-claim1-recovery.png) |
| 111 | PASS | A fully paid settled claim can be closed and becomes read-only | [116-claim1-closed.png](116-claim1-closed.png) |
| 112 | PASS | Claim detail lists all three payments with approvers | [117-claim1-payments-table.png](117-claim1-payments-table.png) |
| 113 | PASS | A second claim is opened for the fraud-review path | [118-claim2-opened.png](118-claim2-opened.png) |
| 114 | PASS | Sending to fraud review without a note is refused | [119-claim2-fraud-no-note.png](119-claim2-fraud-no-note.png) |
| 115 | PASS | The claim moves to FRAUD_REVIEW | [120-claim2-fraud-review.png](120-claim2-fraud-review.png) |
| 116 | PASS | An adjuster cannot clear a fraud review | [121-claim2-adjuster-cannot-clear.png](121-claim2-adjuster-cannot-clear.png) |
| 117 | PASS | Billing clerk signs in | [122-bill-dashboard.png](122-bill-dashboard.png) |
| 118 | PASS | Open invoices are listed | [123-billing-open-invoices.png](123-billing-open-invoices.png) |
| 119 | PASS | Selecting an invoice opens the payment form | [124-billing-select-invoice.png](124-billing-select-invoice.png) |
| 120 | PASS | A part payment is recorded and the invoice stays open | [125-billing-part-payment.png](125-billing-part-payment.png) |
| 121 | PASS | A payment above the outstanding balance is refused | [126-billing-overpayment.png](126-billing-overpayment.png) |
| 122 | PASS | Paying the balance marks the invoice PAID | [127-billing-paid-in-full.png](127-billing-paid-in-full.png) |
| 123 | PASS | A refund below 500.00 is issued automatically | [128-billing-refund-small.png](128-billing-refund-small.png) |
| 124 | PASS | A refund of 500.00 or more needs an approver | [129-billing-refund-needs-approver.png](129-billing-refund-needs-approver.png) |
| 125 | PASS | A peer clerk without approval rights cannot approve | [130-billing-refund-unqualified-approver.png](130-billing-refund-unqualified-approver.png) |
| 126 | PASS | A refund of 600.00 succeeds with a supervisor approver | [131-billing-refund-approved.png](131-billing-refund-approved.png) |
| 127 | PASS | A refund larger than the premium paid is refused | [132-billing-refund-too-large.png](132-billing-refund-too-large.png) |
| 128 | PASS | Commission by underwriter lists this month's bound premium | [133-billing-commission.png](133-billing-commission.png) |
| 129 | PASS | Payment plan (API only): three instalment invoices are created |  |
| 130 | PASS | Payment plan (API only): a second plan while invoices are open is refused |  |
| 131 | PASS | The instalment invoices show on the Billing screen | [134-billing-payment-plan-invoices.png](134-billing-payment-plan-invoices.png) |
| 132 | PASS | Supervisor signs in | [135-sup-dashboard.png](135-sup-dashboard.png) |
| 133 | PASS | Supervisor opens the claim in fraud review | [136-sup-claim2-detail.png](136-sup-claim2-detail.png) |
| 134 | PASS | Supervisor clears the fraud flag | [137-sup-claim2-cleared.png](137-sup-claim2-cleared.png) |
| 135 | PASS | Supervisor denies the claim and it becomes read-only | [138-sup-claim2-denied.png](138-sup-claim2-denied.png) |
| 136 | PASS | Policy register report runs and shows the generated-at line | [139-report-policies.png](139-report-policies.png) |
| 137 | PASS | Policy register filters by status | [140-report-policies-bound.png](140-report-policies-bound.png) |
| 138 | PASS | A report with no matching rows shows the empty state | [141-report-empty.png](141-report-empty.png) |
| 139 | PASS | Export CSV downloads policies-report.csv with a header row | [142-report-csv.png](142-report-csv.png) |
| 140 | PASS | Print / preview calls the browser print dialog | [143-report-print.png](143-report-print.png) |
| 141 | PASS | Claims register report runs | [144-report-claims.png](144-report-claims.png) |
| 142 | PASS | Receivables ageing report runs with buckets | [145-report-aging.png](145-report-aging.png) |
| 143 | PASS | Seeded treaties and cessions are listed | [146-reinsurance-overview.png](146-reinsurance-overview.png) |
| 144 | PASS | A new treaty is created and listed | [147-reinsurance-treaty-created.png](147-reinsurance-treaty-created.png) |
| 145 | PASS | A duplicate treaty code is refused | [148-reinsurance-treaty-duplicate.png](148-reinsurance-treaty-duplicate.png) |
| 146 | PASS | Cessions export downloads a CSV file | [149-reinsurance-export.png](149-reinsurance-export.png) |
| 147 | PASS | Audit log search by outcome shows the failed sign-ins | [150-audit-failures.png](150-audit-failures.png) |
| 148 | PASS | Audit log search by actor shows the supervisor's approvals | [151-audit-by-actor.png](151-audit-by-actor.png) |
| 149 | PASS | The audit log never contains passwords | [152-audit-no-secrets.png](152-audit-no-secrets.png) |
| 150 | PASS | Batch job "Renewal quotes" runs and reports SUCCEEDED | [153-job-renewal.png](153-job-renewal.png) |
| 151 | PASS | Batch job "Policy expiration" runs and reports SUCCEEDED | [154-job-expiration.png](154-job-expiration.png) |
| 152 | PASS | Batch job "Fraud review escalation" runs and reports SUCCEEDED | [155-job-fraud.png](155-job-fraud.png) |
| 153 | PASS | Batch job "Overdue invoices" runs and reports SUCCEEDED | [156-job-payment.png](156-job-payment.png) |
| 154 | PASS | Batch job "Reserve review" runs and reports SUCCEEDED | [157-job-reserve.png](157-job-reserve.png) |
| 155 | PASS | Batch job "Overdue task reminders" runs and reports SUCCEEDED | [158-job-tasks.png](158-job-tasks.png) |
| 156 | PASS | Job history lists the six runs | [159-job-history.png](159-job-history.png) |
| 157 | PASS | Configuration tab shows the settings (no secrets) | [160-admin-configuration.png](160-admin-configuration.png) |
| 158 | PASS | Administrator has read access but no create forms on Customers | [161-admin-customers-readonly.png](161-admin-customers-readonly.png) |
| 159 | PASS | The job raised a notification for the overdue task | [162-notification-overdue-task.png](162-notification-overdue-task.png) |
| 160 | PASS | Mark read reduces the unread count | [163-notification-read.png](163-notification-read.png) |
| 161 | PASS | admin: menu matches the role | [164-menu-admin.png](164-menu-admin.png) |
| 162 | PASS | uw.lee: menu matches the role | [165-menu-uw-lee.png](165-menu-uw-lee.png) |
| 163 | PASS | adj.morgan: menu matches the role | [166-menu-adj-morgan.png](166-menu-adj-morgan.png) |
| 164 | PASS | bill.garcia: menu matches the role | [167-menu-bill-garcia.png](167-menu-bill-garcia.png) |
| 165 | PASS | sup.novak: menu matches the role | [168-menu-sup-novak.png](168-menu-sup-novak.png) |
| 166 | PASS | viewer.okafor: menu matches the role | [169-menu-viewer-okafor.png](169-menu-viewer-okafor.png) |
| 167 | PASS | Viewer can read customers but sees no New customer form | [170-viewer-customers-readonly.png](170-viewer-customers-readonly.png) |
| 168 | PASS | Viewer sees a policy but none of its actions or the quote form | [171-viewer-policy-readonly.png](171-viewer-policy-readonly.png) |
| 169 | PASS | Viewer sees documents but no upload form | [172-viewer-documents-readonly.png](172-viewer-documents-readonly.png) |
| 170 | PASS | API: a request with no token is rejected (401) |  |
| 171 | PASS | API: a malformed token is rejected (401) |  |
| 172 | PASS | API: a viewer cannot create a customer even by calling the API (403) |  |
| 173 | PASS | API: a viewer cannot read the user list (403) |  |
| 174 | PASS | API: after logout the token no longer works (401) |  |
| 175 | PASS | API: a supervisor cannot approve their own refund (403) |  |
| 176 | PASS | API: an unknown route returns a JSON 404 without a stack trace |  |
| 177 | PASS | Static files: a path-traversal request does not leak package.json |  |
| 178 | PASS | Keyboard: Tab then Enter on a menu item opens that screen | [173-keyboard-navigation.png](173-keyboard-navigation.png) |
| 179 | PASS | Every form control has a label and every button has a name | [174-accessibility-labels.png](174-accessibility-labels.png) |
| 180 | PASS | Page has a language, a main landmark and a labelled navigation |  |
| 181 | PASS | API unavailable shows a safe message with no stack trace or SQL | [175-api-unavailable.png](175-api-unavailable.png) |
| 182 | PASS | No unexpected browser console errors (failed requests expected in refusal tests) |  |
