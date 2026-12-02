# Operations guide (setup, everyday commands, backups)

How to install, run, back up and restore OIMS on the campus server. For an overview, see the
[main README](../README.md).

Built in phases (Phase 7, going live, started on 2 Dec 2026). The first six phases built Book Sales;
the other five sections were added afterwards (see [OIMS-PROGRESS.md](../OIMS-PROGRESS.md)):

1. Foundation: sign-in, roles, campus separation, staff accounts, security, backups
2. Books, course codes, students, orders, payments, the fast New Order screen, receipts (C5 sheet with student and office copy + PDF)
3. Vendor pickups with printable slip, receiving books back, Ready to call, handing over to the student
4. Accountant: checking bank transfers, cash still with each staff member, recording cash handed over
5. Reprints (free or charged, vendor-fault credits), vendor account, monthly statements (PDF + Excel), vendor payments
6. Reports: daily per campus / per staff and the accountant's money overview, on screen and as Excel + PDF
Business rules and the full plan are in [CLAUDE.md](../CLAUDE.md); technical choices in [DECISIONS.md](../DECISIONS.md);
the step-by-step test guide in [TESTING.md](../TESTING.md).
Before going live: [GO-LIVE.md](../GO-LIVE.md) (checklist) and [SECURITY-REVIEW.md](../SECURITY-REVIEW.md).
The illustrated user manual for every role and every section (with one quick card for each role) and the one-page private
sign-in sheet for the master account are kept outside the app folder, in `D:\OIMS-Manual`. The sources to rebuild them
(`build-manual.mjs`, the pictures and the capture script) are in `D:\OIMS-Manual\source`.

## Requirements

- Windows server with Node.js 20.19+ (tested on Node 26.13) and PostgreSQL 17 (already installed).
- Nothing is installed globally. All packages live in this folder (`node_modules`).
- Microsoft Edge (already installed) is used by the end-to-end tests.

## First-time setup (already done on this server)

```powershell
npm install            # packages, inside this folder only
npm run db:setup       # once, in your own terminal: creates the SKANS database users and databases (asks for the postgres password)
npm run migrate        # creates/updates the tables in the real database
npm run import:courses # loads "Course codes.xlsx" for course-code suggestions (safe to repeat)
npm run seed           # once: campuses ZITM + UIHS, one campus admin each, the accountant (asks for names and temporary passwords)
```

Keep a **private copy of `.env`** (USB stick or password manager). Backups leave it out on purpose.

## Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the system for testing: open **http://localhost:5173**. API on 127.0.0.1:4200. Stop with Ctrl+C. |
| `npm run dev:demo` | Same, but with **practice data** (yellow "PRACTICE MODE" bar). |
| `npm run seed:demo` | Creates / resets the practice data (fake students, books, 90 orders for both campuses, pickups, deliveries, checked payments, a reprint). |
| `npm run demo:clear` | Deletes all practice data. Real data is never touched. |
| `npm test` | 127 automated checks (rules, sign-in, permissions, campus separation, orders, books, rates, vendor, accounting, reports). |
| `npm run test:e2e` | 23 browser checks with Edge, including the timed keyboard-only order. Run `npm run build` first for the "built app" check. |
| `npm run build` | Builds the web app for production (`npm start` then serves it from the Node server). |
| `npm run lint` / `npm run format` | Code checks / tidy formatting. |
| `npm run backup` | Zips the project (without `node_modules`, `.env` and test output, but **with the real uploaded files**: payment pictures and canteen bills) to `D:\Book_Booking_System_backups\code`. **Run before every phase.** |
| `npm run db:backup` | `pg_dump` of the real database to `D:\Book_Booking_System_backups\db`. |
| `npm run migrate` | Applies database updates after a new phase (already applied to the real database up to Phase 6). |

Everything in development listens on **127.0.0.1 only** — nothing is reachable from other computers yet.
Making it available to the campuses is Phase 7.

## Where the data lives

| What | Where |
|---|---|
| Real data | database `skans_booking` (schema `public`) |
| Practice data | database `skans_booking_test`, schema `demo` |
| Automated tests | database `skans_booking_test`, schemas `test` and `e2e` (rebuilt on every test run) |
| Uploaded transfer pictures | `data/uploads/live` (real), `data/uploads/demo` etc. Never served without sign-in. |

The app runs as the database user `skans_app`, which cannot change or delete audit records.
Migrations, seeds and backups use `skans_migrator`. The `postgres` password is not stored anywhere.

## Restoring

- **Code and uploaded files**: unzip a file from `D:\Book_Booking_System_backups\code` into an empty folder (the uploaded pictures and bills come back in `data\uploads\live`), copy your private `.env` into it, run `npm install`.
- **Database**: `pg_restore` the `.dump` file from `D:\Book_Booking_System_backups\db` (a tested restore procedure comes with Phase 7).

## Project layout

```
client/   React + Vite + Tailwind web app (screens, design system, receipt printing)
server/   Express API: src/routes, src/services, src/middleware, src/db/migrations, scripts/, test/
shared/   Rules used by both sides: validation (zod), page ranges, money, pricing, constants
e2e/      Playwright browser tests (Edge)
scripts/  db:setup, backup, db:backup
```

Every database query on campus data must go through `scoped()` / `assertSameCampus()` in
`server/src/middleware/scope.js` — that is what keeps ZITM and UIHS apart.


