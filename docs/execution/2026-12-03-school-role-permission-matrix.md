# School V1 access contract and acceptance matrix

Baseline c08f278303c9b8be154718c8ea78a1fe27c4ac06. Current behavior is distinct from the target. Do not treat this matrix as a grant migration.

| Surface | Current server permission / additional policy | Target default |
| --- | --- | --- |
| School setup / settings | school.basic.setup or school.basic.roles.manage; explicit AAL2 in basic_school_setup | Owner; ordinary profile/calendar/class setup accessible without mandatory authenticator after reviewed policy change; role changes independently guarded |
| Staff list/create/link/update | school.basic.setup and explicit AAL2 in latest basic_staff | Owner or authorized HR; split routine CRUD from credential link/disable/reassign; preserve active cash session guard |
| Native invitation | school.basic.setup plus API and SQL AAL2 checks | Owner or authorized delegate; verified email; explicit delegable role preset, no owner/platform escalation |
| Role permissions | school.basic.roles.manage, AAL2, tenant single-campus, bounded grant allowlist | Owner; configuration, grant preview, revision check and audit; no silent privilege expansion |
| Finance setup | school.basic.finance.setup and AAL2; guarded bootstrap | Owner/authorized accountant only under reviewed bootstrap policy; no fabricated journal or balances |
| Student register | sis.office.register, tenant/campus scope | Owner/admin/receptionist; cashier minimum necessary lookup only |
| Fee demands/invoice | billing.fee.write, billing.invoice.write, billing.invoice.post, billing.opening-balance.write | Owner/accountant; separate create/post authorization |
| Cash collection/receipt | billing.payment.verify; own cashier session; canonical invoice/ledger | Cashier/accountant/owner with explicit grant |
| Cash open/close | cashier.session.open / cashier.session.close, own session | Cashier/accountant/owner |
| Refund request/approve/settle | billing.refund.request/approve/settle; independent approval and AAL2 for approve | Cashier request only if configured; independent authorized approver; no self-approval |
| Expense/salary | billing.expense.write/approve, hr.salary.write/approve; approval AAL2 | Accountant/HR by grant; cashier has no salary access |
| Teacher attendance | attendance.take plus active assigned class and staff linkage | Teacher assigned classes only |
| Attendance/marks/exam approval | respective approval permissions and existing assurance/independence | Authorized principal/admin only; do not bypass existing policy |
| Student/guardian | existing role and relationship-scoped workspace; not a staff invitation preset | Own / linked child data only; separate verified onboarding |

## Role template target (least privilege)
Owner is existing admin workspace with own-school owner grant; protect final owner. Admin, principal, manager, receptionist, teacher, HR, accountant and cashier are distinct templates with only approved page/action grants. Existing workspace family resolver supports admin, teacher, admissions, finance, guardian, student, support; use reviewed family mapping, not unrecognized role keys or shared accountant privileges. Cashier: payment verify, session open/close, receipt and minimal invoice context; allocation only as required by canonical collection; refund request off unless enabled; no fee policy/ledger setup, salary, expense approval, role management, independent refund approval. Other role defaults must be validated against actual API access before publication.

## Test acceptance
1. Native owner AAL1 can complete ordinary onboarding and invite selected least-privilege staff; enrolled MFA still requires its code. Do not falsely mark AAL1 as AAL2.
2. Every displayed link and action maps to server authorization; denied direct URL and POST requests return no private data/no mutation. Campus/tenant IDs cannot be injected.
3. Cashier invite, email acceptance, password login, own shift open, partial/full invoice payment, receipt, close; reject ungranted salary, settings, other cashiers' shifts and other schools. Accountant still retains configured permissions.
4. Permission/role change and suspend/re-enable exercise canonical membership and session revocation; protect final owner and scope to selected school. Test concurrent/replayed commands and invitation resend/revoke.
5. New school missing ledger config shows setup-required, initialized empty school shows real zeros, forbidden/network/session states are distinct. No hardcoded data.
6. Mobile 320/360/390/768 and desktop 1280+; no page overflow, visible focus, compact touch controls, empty/loading/error states, consistent Bengali labels. Verify print unaffected.
7. Record exact SHA, isolated database evidence, browser screenshots and production readiness; no personal mailbox or tenant data used without authorization.
