<div align="center">

<img src="docs/images/banner.svg" alt="OIMS — Other Income Management System. Fast sales, receipts and deposits for SKANS campuses." width="100%">

**One fast system for taking sales, printing receipts and handing money over to accounts.**

[![CI](https://github.com/farooq831/OIMS-other-income-Management-System/actions/workflows/ci.yml/badge.svg)](https://github.com/farooq831/OIMS-other-income-Management-System/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-20.19%2B-339933?logo=nodedotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Tests](https://img.shields.io/badge/tests-297_unit_%2B_44_browser-2ea44f)
![License](https://img.shields.io/badge/license-All_rights_reserved-lightgrey)

[Screenshots](#screenshots) · [Demo](#demo) · [Features](#features) · [Architecture](#architecture) · [Getting started](#getting-started) · [Security](#security)

</div>

---

## Why this exists

SKANS runs several campuses of Virtual University in Pakistan. Each campus earns "other income": book printing,
short courses, ACCA notes, CBE exam unfreezing, canteen rent and scrap sales. This used to be written by hand,
added up later and handed over to accounts on paper, which was slow and easy to get wrong.
**OIMS** puts it all in one place: a staff member takes a sale in under 30 seconds, prints a receipt, and the
money is tracked from the counter all the way to the accountant.

## Screenshots

> All screenshots use **practice data** (made-up people). No real student data is shown.
> More pictures: [docs/screenshots.md](docs/screenshots.md).

<table>
  <tr>
    <td width="50%"><img src="docs/images/01-login.png" alt="Sign-in page with username and password fields"><br><sub><b>Sign in</b>: lockout after wrong tries</sub></td>
    <td width="50%"><img src="docs/images/02-home.png" alt="Home page with one coloured tile for each section"><br><sub><b>Home</b>: one tile per section</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/03-new-order.png" alt="New order screen with student, books, page ranges and payment on one screen"><br><sub><b>New order</b>: everything on one screen, keyboard only</sub></td>
    <td><img src="docs/images/04-receipt.png" alt="Printed C5 receipt with student copy, office copy and QR code"><br><sub><b>Receipt</b>: student and office copy on one C5 sheet, with QR code</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/05-deposits.png" alt="Deposits page listing days of cash and transfers sent to accounts"><br><sub><b>Deposits</b>: admin sends, accountant approves</sub></td>
    <td><img src="docs/images/06-reports.png" alt="Reports page with totals per day, staff member and section"><br><sub><b>Reports</b>: on screen, Excel and PDF</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/07-accounts.png" alt="Accounts page where the master adds admins and accountants and gives sections"><br><sub><b>Accounts</b>: master gives each person their sections</sub></td>
    <td><img src="docs/images/08-short-courses.png" alt="Short course booking screen"><br><sub><b>Short Courses</b>: same fast flow in every section</sub></td>
  </tr>
</table>

## Demo

<div align="center">

<img src="docs/images/demo.gif" alt="Short demo: sign in, take an order with the keyboard, print the receipt, send a deposit, accountant approves, open a report" width="85%">

▶️ **[Watch the full demo video (36 s)](docs/media/oims-demo.webm)**: a staff member signs in and takes an
order with the keyboard, then the order list, the admin's deposits and the accountant's deposits and reports.

</div>

## Features

### By section

| Section | What staff do |
|---|---|
| 📚 **Book Sales** | Take orders for whole books or only some pages (`1-10, 25-30`), hand them to the print vendor, receive them back, call the student, track what the vendor is owed. |
| 🎓 **Short Courses** | Book students onto courses and print receipts. |
| 📝 **ACCA Notes** | Sell ACCA study notes by paper. |
| 🖥️ **CBE Unfreeze Paper** | Register students for CBE paper unfreezing, with the next paper date on the receipt. |
| 🍽️ **Canteen** | Record canteen rent payments, attach bills, see who has paid each month. |
| ♻️ **Scrap Sale** | Record scrap sales with a printable mail copy. |

Every section shares the same tools: fast entry screen, C5 receipt with QR code and PDF, sales list with search and
filters, Excel and PDF downloads, deposits to accounts, and reports.

### By role

| Role | Can do |
|---|---|
| **Owner** | Sees every account in one tree (who created whom), resets passwords. Sees no sales or money. |
| **Master** | Creates campus admins and accountants, decides which sections each one works in, manages campuses. |
| **Campus admin** | Runs their own team: adds staff, gives them sections, sets prices and lists, checks payments and sends deposits to accounts. Sees only their own team. |
| **Staff** | Takes sales, prints receipts, sees their own sales and their cash in hand. |
| **Accountant** | Approves deposits, sees every team for their sections, and runs the money reports. |

### Built for speed

- ⌨️ **Keyboard first**: Enter moves to the next field, `Ctrl+Enter` saves and prints, `Esc` clears, `Ctrl+K` switches section.
- ⏱️ **Under 30 seconds per order**: a known student ID fills in name and phone, and books autocomplete by course code.
- 💾 **Never lose work**: an unsaved order survives a page reload, and saving twice by accident is blocked.
- 🧾 **Money is exact**: all amounts are whole paisa (no rounding errors), and rates are frozen onto each sale.
- 📜 **Full history**: every change is written to an append-only audit log that the app itself cannot edit or delete.

## Architecture

```mermaid
flowchart LR
    subgraph Campus["Campus counters"]
        B1["🖥️ Browser<br/>(staff, admin, accountant)"]
        P["🖨️ Printer<br/>C5 receipts"]
    end
    B1 -- "HTTPS only" --> C["Caddy<br/>HTTPS, certificate"]
    B1 --> P
    C -- "127.0.0.1 only" --> N["Node.js + Express<br/>API + built React app"]
    N -- "Knex, least-privilege user" --> DB[("PostgreSQL 17")]
    N --> U["📁 Uploaded pictures and bills<br/>(sign-in required)"]
    S["Shared rules<br/>(Zod: validation, money, page ranges)"] -.-> N
    S -.-> B1
```

**Who sees what (team model)**

```mermaid
flowchart TD
    O["Owner<br/>all accounts, no money"] --> M["Master<br/>creates admins and accountants,<br/>gives sections"]
    M --> A1["Campus admin A"]
    M --> A2["Campus admin B"]
    M --> AC["Accountant<br/>sees every team<br/>in their sections"]
    A1 --> S1["Staff of team A"]
    A2 --> S2["Staff of team B"]
    S1 -- "sales and cash" --> A1
    S2 -- "sales and cash" --> A2
    A1 -- "deposit" --> AC
    A2 -- "deposit" --> AC
```

Each campus admin and their staff form a **team**. A team only sees its own sales, staff and deposits. The campus is
only a label, so two admins on the same campus still can't see each other's work. These checks run on the server
for every request; hiding a button is never the only protection.

## Database overview

36 tables, built by 33 Knex migrations in [server/src/db/migrations](server/src/db/migrations). The main ones:

```mermaid
erDiagram
    campuses ||--o{ users : "label for"
    users ||--o{ users : "admin leads team of"
    users ||--o{ user_modules : "works in"
    modules ||--o{ user_modules : ""
    users ||--o{ sessions : "signs in"
    users ||--o{ audit_log : "acts"
    students ||--o{ orders : "places"
    orders ||--|{ order_lines : "has"
    books ||--o{ order_lines : "printed in"
    orders ||--o{ payments : "paid by"
    vendor_pickups ||--o{ order_lines : "collects"
    short_courses ||--o{ short_booking_lines : ""
    short_bookings ||--|{ short_booking_lines : "has"
    acca_bookings ||--|{ acca_booking_lines : "has"
    cbe_bookings ||--|{ cbe_booking_lines : "has"
    canteens ||--o{ canteen_bookings : "pays rent"
    scrap_bookings ||--|{ scrap_booking_lines : "has"
    short_bookings ||--o{ payments : ""
    acca_bookings ||--o{ payments : ""
    cbe_bookings ||--o{ payments : ""
    canteen_bookings ||--o{ payments : ""
    scrap_bookings ||--o{ payments : ""
    deposits ||--|{ deposit_days : "covers"
    deposits ||--o{ deposit_receipts : "proof"

    users {
        int id PK
        text username
        text role "owner, master, campus_admin, staff, accountant"
        int team_id FK "the admin who leads the team"
        bool must_change_password
    }
    payments {
        int id PK
        text module_key "which section"
        text method "cash or transfer"
        bigint amount_paisa
        text reference "unique for transfers"
    }
    audit_log {
        bigint id PK
        int actor_user_id FK
        text action
        jsonb before
        jsonb after
    }
```

## Getting started

### Requirements

- **Node.js 20.19 or newer** (tested on Node 24 and 26)
- **PostgreSQL 17**
- Windows, macOS or Linux (the live server runs Windows)

### Install and run

```powershell
git clone https://github.com/farooq831/OIMS-other-income-Management-System.git
cd OIMS-other-income-Management-System
npm install              # all packages stay inside this folder
npm run db:setup         # once: creates 2 database users and 2 databases, and writes .env (asks for the postgres password, never saves it)
npm run migrate          # creates the tables
npm run seed             # once: creates the first accounts (asks for names and temporary passwords)
npm run seed:owner       # optional: creates the owner account
npm run dev              # open http://localhost:5173
```

`.env` is created for you by `db:setup`. Compare it with [.env.example](.env.example) to see every setting.
**Never commit `.env`.** Keep a private copy somewhere safe, such as a password manager.

For production (`npm run build` then `npm start` behind Caddy), backups and restoring, see
[docs/operations.md](docs/operations.md) and [GO-LIVE.md](GO-LIVE.md).

## Demo data (practice mode)

Try everything without touching real data. Practice data lives in a separate database area, and the app shows a
yellow **PRACTICE MODE** bar.

```powershell
npm run seed:demo        # fill (or reset) the practice data: made-up students, sales in every section, deposits
npm run dev:demo         # start the app in practice mode at http://localhost:5173
npm run demo:clear       # delete all practice data (real data is never touched)
```

The practice usernames are listed in [TESTING.md](TESTING.md). They only exist in practice mode.

## Testing

```powershell
npm test                 # 297 unit and API tests (Vitest), on a separate test database area
npm run test:e2e         # 44 browser tests (Playwright + Microsoft Edge), including the timed keyboard-only order
npm run lint             # code checks (ESLint)
```

Every push runs lint, the unit tests and the build on GitHub Actions against a throwaway PostgreSQL 17
([.github/workflows/ci.yml](.github/workflows/ci.yml)). It uses no real data.
A step-by-step manual test guide is in [TESTING.md](TESTING.md).

## Security

| Area | How it is protected |
|---|---|
| Sign-in | Passwords hashed with bcrypt. Same message for "wrong user" and "wrong password". A username is paused for 15 minutes after 5 wrong tries, and each computer has a limit too. |
| Sessions | httpOnly, `Secure`, `SameSite=Strict` cookie. Sessions end after 10 hours, or after 2 hours of no use. Admins can sign a person out. |
| Forms | CSRF token on every change. Every input checked again on the server with Zod. |
| Browser | Strict security headers and Content-Security-Policy (helmet). No outside scripts or fonts. |
| Network | HTTPS only through Caddy. The app listens on `127.0.0.1` only. Optional IP allowlist. |
| Data access | Role and team checks on every request on the server. Uploaded pictures are served only to signed-in people who may see them. |
| Database | The app uses a least-privilege database user that **cannot change or delete the audit log**. Migrations use a separate user. |
| Secrets | Only in `.env` (never committed). Errors never show internal details. Logs hide passwords, cookies and search terms. |

Full review: [SECURITY-REVIEW.md](SECURITY-REVIEW.md). To report a problem privately, see [SECURITY.md](SECURITY.md).

## Project structure

```
client/     React + Vite + Tailwind web app (pages, receipts, design system)
server/     Express API
  src/routes/       one file per area (orders, deposits, reports, ...)
  src/services/     business rules, PDF (pdfkit) and Excel (exceljs) exports
  src/middleware/   sign-in, roles, team scoping, validation, errors
  src/db/           Knex connection and 33 migrations
  scripts/          migrate, seed, practice data
  test/             Vitest API tests
shared/     Rules used by both sides: Zod schemas, money, page ranges, pricing
e2e/        Playwright browser tests
scripts/    db:setup, backups
docs/       guides and screenshots
```

Technical decisions are recorded one by one in [DECISIONS.md](DECISIONS.md). [CLAUDE.md](CLAUDE.md) holds the
original project brief.

## Roadmap

- [x] Book Sales, Short Courses, ACCA Notes, CBE Unfreeze Paper, Canteen, Scrap Sale
- [x] Deposits, reports, Excel and PDF exports
- [x] Owner and master roles, team-based access
- [x] Live on the campus server (HTTPS, nightly backups)
- [ ] Second backup copy on a different disk
- [ ] Stricter passwords for master, admin and accountant accounts
- [ ] Smaller first download (split the web app into parts)

## License

**All rights reserved.** © 2026 SKANS. The code is visible for viewing only. You may not copy, change or
use it without written permission. See [LICENSE](LICENSE).
