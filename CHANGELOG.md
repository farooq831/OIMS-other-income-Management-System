# Changelog

Notable changes to OIMS. Dates are in 2026. Full detail is in [DECISIONS.md](DECISIONS.md).

## [1.0.0] - 2 Dec

### Added
- **Owner** role: one page shows every account and can reset passwords. It sees no sales or money.
- Went live on the campus server behind Caddy (HTTPS), with nightly database backups.
- Illustrated user manual for every role and section.

## 19 to 23 Nov

### Added
- **ACCA Notes**, **CBE Unfreeze Paper**, **Canteen** and **Scrap Sale** sections.
- Deleted sales stay visible (read-only) in every section.

### Changed
- The student's mobile number is optional in Short Courses and ACCA Notes.
- The Bank transfers page was removed: the campus admin checks payments and sends the deposit.

## 13 to 14 Nov

### Added
- The system becomes **OIMS** with sections (modules), home tiles and `Ctrl+K` switching.
- **Short Courses** section.
- **Teams**: each campus admin only sees their own staff and sales.
- Money is tracked per section; deposits are sent per section.

## 10 Nov

### Added
- **Master** role that creates admins and accountants and gives them sections.

## 30 Oct to 5 Nov

### Added
- **Book Sales**: one-screen keyboard order entry, C5 receipt with QR code and PDF, vendor pickups,
  Ready to call, vendor statements, deposits, reports with Excel and PDF.
- Sign-in security: lockout, CSRF protection, strict headers, append-only audit history.
