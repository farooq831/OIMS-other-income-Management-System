# SKANS Book Booking System â€” Project Brief

(This file includes Update 1 â€” PostgreSQL, in-place Windows hosting, internet-facing security, backups instead of version control, course codes â€” and Update 2 â€” build in dev mode first, `db:setup` script, per-campus receipt sizes, English only, demo data, e2e tests, pace.)

## 0. Instructions for Claude Code

- Build one phase at a time (section 10). Current pace: Phases 1 and 2, then stop for review. When I say "continue", build Phases 3 to 6, reporting briefly after each (what works, what to click, any decision I need). **Never start Phase 7 until I explicitly say "start Phase 7".**
- **Development mode only until Phase 7.** Everything listens on `127.0.0.1` only: API on port 4200, Vite dev server on 5173. Nothing in dev mode may listen on `0.0.0.0`. If a port is in use, tell me and pick another free one on 127.0.0.1.
- **Do not touch anything else on this server**: no changes to Caddy or the Caddyfile, no firewall rules, no Windows services or scheduled tasks, no other project folders, no other databases or roles. The existing systems must stay exactly as they are. Only read-only inspection of the wider server.
- Do not install any system software. Do not install npm packages globally. All dependencies stay inside this project folder. There is no version control; I run `npm run backup` before each phase. Remind me to run it before any risky change.
- **Decision rules**: make technical decisions yourself and record the important ones in `DECISIONS.md`. Ask me only about changes to business rules, anything touching other systems, or security trade-offs â€” in plain English, with your recommended default. Never silently change a business rule.
- After each phase: summarize what was built, how to run/test it (exact clicks), decisions made, and questions.

## 1. Context

We are SKANS. We serve two campuses of Virtual University (VU): ZITM and UIHS. Students walk into a campus center and ask staff for a book or only some pages of a book (not always the whole book). Staff take the order and the student pays in full. A single external vendor prints the pages. The vendor visits the campus on irregular days (staff call the vendor), picks up the pending orders, and later delivers the printed items. Staff then call the student to collect.

The system replaces a slow manual process. During admission season, many students arrive at the same time, so the speed of order entry is the most important quality of this product.

The system will run on our Windows server. **Assume it will be reachable from the internet** (the existing sites on this server are), and it holds student data and payment records. Until Phase 7, only I test it, in a browser on the server at `http://localhost:5173`.

## 2. Business rules (do not change without asking)

### Pricing and money

- Default student price: 2 Rs per page (200 paisa). Default vendor cost: 1.8 Rs per page (180 paisa). Both are stored in the settings table, not hard-coded.
- All money is stored as integers in paisa (`BIGINT`). Never use floating point for money. Format only for display (e.g. Rs 1,250.00).
- The vendor rate in effect at the time of the order is copied onto each order line (snapshot), so later rate changes never alter history.
- Only a Campus Admin can override a price, and a written reason is mandatory. Original price, new price, who and why are stored.
- Price floor: no price (even by an admin) may be set below the vendor cost of that order.
- Page ranges such as `1-10, 25-30` are parsed and overlapping or duplicate ranges are merged before counting (`1-10, 5-15` counts as 15 pages). Validate: start â‰¤ end, positive integers, optional total pages of a book if known.

### Students

- VU ID, name and phone are mandatory on every order. VU ID is the unique key. Entering a known VU ID autofills name and phone.

### Payments

- Student pays in full at booking, by cash or bank transfer.
- Bank transfer requires: a unique reference number (reject duplicates system-wide) and an uploaded proof image (JPG/PNG, size limit, stored on the server).
- The accountant verifies payments later and collects cash from staff. Orders go to the vendor without waiting for verification. Unverified payments must be clearly visible in reports.
- No cancellations and no refunds once paid.

### Editing

- Staff can edit an order until it is delivered. Every edit is saved in an append-only audit history (who, when, before, after). Price changes remain admin only. Orders edited after payment, and lines edited after vendor pickup, must be flagged in the daily and vendor reports.

### Vendor

- One vendor serves both campuses. Money owed to the vendor is calculated only from lines marked Delivered (at the snapshot vendor rate), minus any vendor-fault credits. A monthly statement is produced and a payment against it is recorded.
- Bad print or lost order: the campus admin decides case by case and writes a note. The admin can record a reissue (charged or free) and mark whether it was the vendor's fault (which becomes a credit on the vendor statement).

### Books and course codes

- There is no pre-maintained book catalog. Staff add a book at booking time (course code + title). The UI shows autocomplete of existing books to prevent duplicates. Campus admin can merge duplicates.
- `Course codes.xlsx` (project root) is imported in Phase 2 by an idempotent script `npm run import:courses` into a course-codes list, used for **autocomplete by course code** at booking. Staff still add the book title at booking time. The script reports how many rows were imported, skipped or duplicated.

## 3. Roles and permissions

Roles: `campus_admin`, `staff`, `accountant`.

| Action | staff | campus_admin | accountant |
|---|---|---|---|
| Create order, take payment | yes | yes | no |
| Edit order until delivered (logged) | yes | yes | no |
| Override price | no | yes | no |
| Create vendor pickup; mark delivered / handed to student | yes | yes | no |
| Reissue after bad print / lost order | no | yes | no |
| Create staff accounts, merge duplicate books (own campus) | no | yes | no |
| Force logout of a user (own campus) | no | yes | no |
| Set campus receipt size | no | yes | no |
| Verify payments, record cash handover from staff | no | no | yes |
| Vendor ledger, monthly statement, vendor payments | no | no | yes |
| Reports | own orders | own campus | all campuses |

- staff and campus_admin are scoped to their own campus on every query, enforced on the server (never rely on hiding UI). accountant sees all campuses.
- Campus admins create their own staff accounts. The first campus admins and the accountant are created by a one-time seed script (I run it).

## 4. Order lifecycle

Each order line moves through: **Booked â†’ With Vendor â†’ Delivered â†’ Handed to Student**.

- **Booked**: created and paid.
- **With Vendor**: staff create a Vendor Pickup (date, vendor person's name, list of lines). Lines in a pickup are tied to it.
- **Delivered**: staff mark received from the vendor. This adds to the vendor payable.
- **Handed to Student**: staff call the student (there are no SMS or WhatsApp notifications) and mark it handed over. A Ready to Call screen lists delivered, uncollected orders with student name and phone.
- Order number format: `<CAMPUS_CODE>-<running number>` (e.g. `ZITM-000123`), unique per campus, generated safely (no duplicates under concurrency).

## 5. Data model (PostgreSQL 17, Knex)

- Use the `pg` package with **Knex** (migrations and query builder). Pure JavaScript only.
- Relational tables: campuses, users, students, books, orders, order_lines, payments, vendor_pickups, reissues, cash_handovers, vendor_statements, settings, audit_log (plus course_codes in Phase 2).
  - campuses: includes the per-campus receipt size setting.
  - users: role, campus, active, hashed password, must-change-password.
  - students: vu_id unique, name, phone.
  - books: course_code, title (campus-agnostic).
  - orders + order_lines: book, page_ranges, page_count, student_rate_paisa, price override (original, new, reason, by), vendor_rate_paisa, vendor_cost_paisa, line_status, pickup_id.
  - payments: order_id, method, amount_paisa, reference, proof_image_path, received_by, verification (status, by, at).
  - cash_handovers: staff, amount_paisa, accountant, date. vendor_statements: month, lines, credits, total, paid.
  - audit_log: who, when, action, entity, before, after.
- Money is `BIGINT` in paisa. Use real foreign keys, NOT NULL constraints and CHECK constraints (page counts and amounts must be positive). Add sensible indexes.
- Use **transactions** for every operation that changes more than one row (order and payment, pickup and its lines, cash handover, and so on).
- Database-level guarantees:
  - a **unique payment reference** for bank transfers (partial unique index);
  - a safe per-campus **order number sequence** with no duplicates under concurrency;
  - an **append-only audit_log**: the app's database role has no UPDATE or DELETE right on it.

### Database setup (`npm run db:setup`, run by me only)

- Other systems share this PostgreSQL server. Existing databases and roles are off limits.
- `scripts/db-setup.mjs` (`npm run db:setup`) is run by me in my own terminal. It prompts for the `postgres` password with hidden input and never saves, prints or logs it; it is never written to `.env`.
- Before changing anything it does read-only checks and aborts without changes if any of these exist: roles `skans_migrator`, `skans_app`; databases `skans_booking`, `skans_booking_test`. It never alters or drops anything that already exists.
- It creates exactly those two roles and two databases with least privilege (`REVOKE ... FROM PUBLIC`; `skans_app` limited to SELECT/INSERT on audit_log). `skans_migrator` owns the schema (migrations, seed, backup); `skans_app` is what the running app and tests use at runtime.
- It generates strong random passwords for the two roles and writes them only to `.env` (restricted file permissions). `.env.example` has no secrets.
- It connects only to the new databases after creation; it never connects to or lists any other application's data.
- It prints the exact SQL it will run (passwords masked) and asks for confirmation before executing.
- After setup, the master password is never needed again. I keep a private copy of `.env` (the backup script excludes it on purpose).

## 6. UX requirements (critical)

The previous system was slow, and staff lost time clicking between tabs, which was painful during admission season. Design for speed and simplicity. The interface should look **professional, clean and calm, not cluttered**.

- Target: a standard order (existing student, 1 to 2 books) in under 30 seconds, using the keyboard only.
- One-screen New Order. No tabs, no wizard, no page navigation during an order. Everything (student, books and page ranges, price, payment) is on one screen.
- Keyboard-first: correct tab order, Enter moves to the next logical field, autofocus on the first field, Ctrl+Enter = Save order and print receipt, Esc = clear form. Show the shortcuts on screen.
- Smart fields: VU ID lookup autofills name and phone. Book field has instant autocomplete by course code or title. Page range input accepts `1-10, 25-30` and shows the live page count and live total as the user types.
- After saving: automatically open the receipt print dialog, then reset the form and refocus the VU ID field so the next student can be served immediately. Show a clear "Saved: ZITM-000123" confirmation.
- Never lose work: keep an unsaved order draft in the browser if the page reloads. Prevent double submission (disable the button, idempotency key on the server).
- Big, readable UI: large inputs and buttons, high contrast, clean layout, minimal text, plain-English labels, clear error messages that say how to fix the problem. Works well on desktop and a tablet.
- Defaults that save clicks: payment method defaults to cash, price defaults to the standard rate, the campus is taken from the logged-in user.
- Stay logged in for the whole shift (see section 8 session limits) so staff are not interrupted.
- Fast lists: My Orders and search by order number, VU ID, name or phone must respond instantly, with pagination, never slow loading.
- No bulk of options on screen. Rarely used functions go in menus, not in the order screen.
- **Language: English only** for all screens, messages, receipts and reports. Short, plain, friendly wording any staff member understands. No technical words in the UI.

## 7. Receipts, documents, reports

- **Student receipt**: contents: campus name, order number, date and time, student VU ID, name and phone, each book (course code, title, page ranges), page count, rate, total, payment method, staff name, and the line "No cancellation or refund after payment". Include a QR code or barcode of the order number (offline library, no external service).
  - **Per-campus setting "Receipt size": 80mm thermal / A5 / A4**, editable by the campus admin. **Default: A4.**
  - Pure print CSS (`@page` size and margins per setting), compact layout, black and white only, readable at 80mm width. Test all three layouts.
  - A PDF download of the same receipt is always available.
  - Printing opens the browser print dialog. No silent printing from the web page. In the Phase 2 report, explain how to enable kiosk/silent printing in the browser on the counter computers.
- **Vendor pickup slip**: PDF listing every order and page count handed to the vendor, totals, date, and signature lines for staff and vendor.
- **Vendor monthly statement**: PDF and Excel: delivered lines, vendor rate, credits, total payable, flagged edited lines.
- **Reports** (on screen, exportable to Excel .xlsx and PDF): daily per campus and per staff (orders, pages, amount, cash vs transfer, overrides, orders edited after payment, reissues); accountant view (unverified transfers, each staff member's cash balance "collected, not yet verified or handed over", total payable to vendor).
- Use pdfmake or pdfkit for PDF and exceljs for Excel. Do not use headless Chrome or Puppeteer.
- Dates display in Asia/Karachi time and are stored in UTC.

## 8. Tech stack, security and quality bar

### Stack

- Monorepo with npm workspaces: `/client` (React + Vite), `/server` (Node + Express), `/shared` (shared validation schemas and constants).
- Validation with zod in `/shared`, used on both client and server. The server never trusts the client.
- Styling: Tailwind CSS. No CDN assets: bundle all fonts, icons and scripts locally.
- Node is v26 (very new). Avoid packages that need native compiling (use `bcryptjs`, not `bcrypt` or `argon2`). **Pin exact dependency versions.** Verify every dependency installs and runs on this Node version and report warnings. Run `npm audit` after installs and report serious issues.

### Security (assume internet-facing)

- HTTPS only in production. Session cookie: `Secure`, `httpOnly`, `SameSite=Strict`; JWT in the cookie, no tokens in localStorage.
- **CSRF protection** and `helmet` with a strict Content-Security-Policy.
- Password policy: minimum 10 characters, reject common passwords. Hashing with bcryptjs.
- **Rate limiting and temporary lockout** on login (by IP and by username). Log all failed and successful logins to the audit log. Same generic error message for "wrong user" and "wrong password".
- Sessions: absolute limit 10 hours, idle limit 2 hours. Admins can force logout of a user.
- Role and campus checks as middleware on every route.
- **Payment proof images and receipts are never publicly accessible.** Serve them only through authenticated routes that check role and campus. Random file names, restricted file type and size.
- No stack traces or internal details in error responses. Validate everything on the server.
- Config option for an **IP allowlist** (addresses or CIDR ranges), **off by default**.
- No secrets in code (`.env` plus `.env.example`).

### Quality and testing

- Consistent error handling and a central logger. Predictable API error format that the UI turns into plain messages.
- Automated tests: page-range parsing and merging, price floor and override rules, campus scoping (a staff member of ZITM must not read UIHS data), role permissions, authentication.
- **End-to-end tests** for the main flows with Playwright (or an equivalent if it does not install and run cleanly on this Node version without global installs â€” say what was used instead).
- `npm run seed:demo` fills **only the test database or a clearly marked demo mode** with fake students, books and orders for both campuses. Never mix demo data into real data. The README explains how to clear it.
- Clean structure (routes, controllers, services, models). Comments only where they help. A README with run instructions.

## 9. Hosting

- **Until Phase 7: development mode only**, on 127.0.0.1 (API 4200, Vite 5173). No Caddy, firewall, service or scheduled-task changes.
- Phase 7 (only when I say "start Phase 7"): one Node process serves the API and the built React client; how it is exposed over HTTPS (the existing sites use Caddy with a Let's Encrypt IP certificate in front of Node on 127.0.0.1) and how it is kept running (Windows Task Scheduler is the current plan) will be decided with me then.
- Keep configuration in environment variables so the same code runs in dev and in production.

## 10. Phases

1. Foundation: `db:setup`, backup scripts, setup, auth, roles, campus scoping, base UI shell, security baseline
2. Books, course codes import, students, orders, payments, fast New Order screen, student receipt (3 sizes + PDF), demo seed, e2e tests
3. Vendor pickup, delivery, Ready to Call, handover
4. Accountant: payment verification, staff cash balances, cash handover
5. Vendor ledger, monthly statement, vendor payments, reissues and credits
6. Reports and Excel/PDF exports
7. Deployment (only on my explicit "start Phase 7"): HTTPS exposure, keep-alive, nightly `db:backup` scheduling with a tested restore, hardening

## 11. Phase 1 scope

- First: `npm run backup`, `npm run db:backup`, `npm run db:setup`. Then I run `db:setup`; wait for my confirmation before any step that needs the database.
- Monorepo (client, server, shared) with working dev, build and test scripts, ESLint and Prettier.
- Server: Express app, PostgreSQL via Knex, config from .env, central error handler and logger, health endpoint.
- Knex migrations for campuses, users, settings (student rate 200, vendor rate 180 paisa) and audit_log (append-only helper + DB-level grants/trigger). Other tables wait for later phases.
- Authentication: login and logout with httpOnly cookie JWT, session limits from section 8, login rate limiting and lockout, change-password, CSRF.
- Authorization middleware: role checks plus automatic campus scoping for staff and campus_admin. Provide a reusable helper that later phases must use for every query.
- User management API and screen for campus admins: create, deactivate, reset password and force logout for staff of their own campus only.
- Seed script `npm run seed`: creates campuses ZITM and UIHS, one campus admin per campus and one accountant (credentials taken from prompts or env, never hard-coded), with a forced password change on first login.
- Client: login page, role-aware app shell and navigation (empty placeholders for later modules), user management screen, consistent large, clean, high-contrast design system (buttons, inputs, tables, alerts) that the New Order screen will reuse later.
- Tests covering authentication, role permissions and campus scoping (a ZITM user must never access UIHS data).
- Inspect `Course codes.xlsx` with exceljs (sheets, columns, row count, samples, duplicates/problems).
- README: how to install, run, seed, test and back up.

**Definition of done for Phase 1:** I can log in as each of the three roles, a campus admin can manage only their own campus's staff, a staff user is blocked from other campuses and from admin actions (proven by tests), and everything runs with `npm run dev`.

**Phase 2 report must include** a plain-English test guide with exact clicks, including a timed check of the "order in under 30 seconds with keyboard only" goal, and the kiosk/silent printing instructions.

## 12. Backups (no version control on this server)

- `npm run backup`: zips the project folder (excluding `node_modules`, `backups` and `.env`) with a timestamp into a backups folder **outside** the project folder. I run it before every phase.
- `npm run db:backup`: timestamped `pg_dump` of `skans_booking`. Locate `pg_dump` in PostgreSQL's installation folder (do not assume PATH). Nightly scheduling comes in Phase 7.
- Keep every phase's changes small and self-contained so a backup can be restored if something goes wrong.

## 13. Status

- Phases 1â€“6 are built and tested in development mode (see README.md, TESTING.md, DECISIONS.md).
- Phase 7 has **not** started; wait for "start Phase 7".
- Open questions for the owner are the items marked **(confirm)** in DECISIONS.md.
- Owner decisions on 30 Oct 2026 (these override section 2 where they differ; details in DECISIONS.md 23, 24, 41, 42, 48):
  - Pages can be changed after payment. Extra pages are paid in cash at the order's rate. Fewer pages are refused, because there are no refunds.
  - Students are shared by both campuses.
  - Reprint rules stay as built.
  - A campus admin can change the student and vendor rates per page. These rates are one price list for both campuses. The accountant sees the rates and every change.
- Owner requests on 30 Oct 2026 (DECISIONS.md 51â€“53):
  - Orders list filters: campus (accountant), the person who took the order, and From/To dates.
  - New look: teal colours and a left sidebar.
  - A campus admin can edit and delete books (course code, title, pages in book). "Merge duplicates" is now part of Delete: when a book is already on orders, the admin chooses the correct book to move them to.
- Owner request on 31 Oct 2026 (DECISIONS.md 54): the book title is optional; a course code alone is enough.
- Owner request on 31 Oct 2026 (DECISIONS.md 55): the student's phone and the bank reference number are optional. A typed reference must still be unique; the transfer picture is still required.
- Owner request on 4 Nov 2026 (DECISIONS.md 58): lighter, friendlier design on every screen, and a campus admin can add a book from the Books page.
- Owner decision on 31 Oct 2026 (DECISIONS.md 56): the person who takes a payment checks it (cash counted, transfer seen in the bank) before giving the receipt, so every payment is saved as checked by them. There is no "Not checked yet" state. The accountant's page is now **Bank transfers**: view all, record a problem, clear it. Cash from staff is unchanged.
- Owner request on 4 Nov 2026 (DECISIONS.md 59): the receipt is now fixed: one C5 sheet (HP 4015n, plain paper) with a student copy and an office copy, VU logo, campus name and code, phones and address. The per-campus receipt-size setting (section 7) was removed.
- Owner request on 4 Nov 2026 (DECISIONS.md 60, 61): every order total is rounded up to a whole Rs 10 (round off shown on the receipt; vendor cost stays exact), and a **Complete book** tick fills all pages when the book size is known. The student price per page rule in section 2 still applies to the exact price.
- Owner request on 4 Nov 2026 (DECISIONS.md 63): staff see only their own orders; Excel and PDF downloads of the order list (by date range) for staff, campus admin and accountant.
- Owner requests on 5 Nov 2026 (DECISIONS.md 65â€“72): VU ID has no strict format; Reports and Settings lose some boxes and columns; Books list shows the complete book price and the admin must give pages in book; one course code = one book; the receipt shows the full book price in brackets; **a campus admin can delete an order before it goes to the vendor** (reason required, removed from all lists and money pages, one locked note kept). This changes the "no cancellations" rule in section 2 for admins only.


- Owner request on 12-13 Nov 2026 (DECISIONS.md 86-91): the system is now **OIMS** with modules. Book Sales is module 1; the others wait for requirements. Built: modules and who may use them (master gives to admins and accountants, admin gives to staff), campuses screen, new shell with home tiles and Ctrl+K switcher. Progress and what remains: **OIMS-PROGRESS.md**.
- Owner decision on 13 Nov 2026 (DECISIONS.md 93): **role-based teams, the campus is only a label.** Each campus admin has their own team (their staff and everything those people book). Two admins of one campus cannot see each other's staff, orders, pickups, deposits or modules, and each clears their own dues. The accountant sees every team. This overrides the campus scoping in section 3 for admins and staff.
- Owner request on 14 Nov 2026 (DECISIONS.md 94): **module 2, Short Courses**, phase A built (courses, booking, receipt, list). Phase B (money pages and reports) is still to do. See OIMS-PROGRESS.md.
- Owner decision on 14 Nov 2026 (DECISIONS.md 97): **money is per module.** Payments carry their module; deposits are sent per module; accountants see only their modules; staff cash is one total with a split per module. Short Courses phase B is built.
- Owner decision on 23 Nov 2026 (DECISIONS.md 117-119): deleted sales are visible (admin: team, staff: own, accountant: all, read-only) in every module; the accountant has a Campus filter on Sales lists and sees each sale's mail PDF in the Deposits day list (Scrap); the **Bank transfers page was removed** (admin checks payments and sends the deposit; the accountant does not record problems).
- Owner request on 23 Nov 2026 (DECISIONS.md 120): the student's mobile number is optional in Short Courses (and in ACCA Notes, DECISIONS.md 122).
- Owner request on 23 Nov 2026 (DECISIONS.md 121): the CBE 'By paper and date' page was removed; the next paper date stays on registrations and receipts.
- Owner started Phase 7 on 2 Dec 2026 (DECISIONS.md 125): live at https://<live-server-address>:<port> through Caddy, app starts with the server (scheduled task), nightly backup at 22:30. Live data was cleaned: only the master account remains. Still open: a second backup copy on a different disk, restart test, test from outside on mobile data.
- Owner request on 2 Dec 2026 (DECISIONS.md 127): an **owner** role above the master that sees and manages accounts only (no sales or money), created by `npm run seed:owner`. Live.
