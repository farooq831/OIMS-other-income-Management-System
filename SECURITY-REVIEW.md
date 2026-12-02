# Security review

**Date:** 30 Oct 2026.

**Scope:** everything that will face the internet:
- the API and its sign-in
- campus separation
- uploads and downloads
- error messages and logs
- the database roles
- secrets and dependencies.

**Method:** I read the code and checked the server read-only. The 120 automated checks and 22 browser checks all pass. Nothing outside this project was changed.

**Overall:** no high-risk problems found. One small issue was fixed during the review (finding 1). The two medium items come from the system being open to the whole internet; the IP allowlist answers both.

## What is already in place (and tested)

| Area | Protection |
|---|---|
| Sign-in | bcrypt password hashes (cost 12). The same message is shown for a wrong user and a wrong password, and both take the same time. A username is paused for 15 minutes after 5 wrong tries. A computer is limited to 30 failed tries per 15 minutes. Every success and failure is written to the audit log. |
| Passwords | 10 to 64 characters. Common passwords and simple patterns are refused. Temporary passwords must be changed at first sign-in. Changing a password signs out the other devices. |
| Sessions | The cookie is `HttpOnly`, `Secure` and `SameSite=Strict`. Nothing is stored in the browser's storage. The server checks the session on every request: 10 hours maximum, 2 hours idle. An admin can sign someone out, and turning off an account works at once. |
| Forged requests (CSRF) | Every change needs a secret token that matches the session. |
| Browser rules | Strict Content-Security-Policy (no outside scripts, no inline code), HSTS in production, no-sniff, same-origin referrer. Fonts and scripts are bundled locally, with no CDN. |
| Permissions | Role and campus checks run on the server for every request. A ZITM user gets "not found" for UIHS records. Campus admins manage only their own campus's staff. Tested. |
| Money rules | The database itself refuses prices below vendor cost and duplicate bank references. No payment, statement or vendor payment can be deleted by the app. |
| Audit log | The app's database account can only add to it, never change or delete. A database trigger also blocks changes. |
| Transfer pictures | JPG or PNG only, checked by the file's actual content (not its name). 5 MB maximum, random file names, stored outside the web folder. Served only to signed-in users of the same campus or the accountant, and never cached. |
| Errors | Users see plain messages with a reference code. Technical details go only to the server log. |
| Logs | Passwords and cookies are hidden. Only the path of each request is logged, not search terms (names and phones). |
| Database | PostgreSQL listens only on this server (127.0.0.1 and ::1). The app uses its own account with limited rights, never the `postgres` superuser. |
| Secrets | Stored only in `.env`, which only Administrators and SYSTEM can read. `.env.example` has no secrets, and backups leave `.env` out. |
| Network | The app refuses to listen on "all addresses". It listens on 127.0.0.1 only, so it can be reached only through Caddy. |
| Dependencies | Exact versions are pinned and nothing needs native compiling. `npm audit` shows 0 vulnerabilities. |

## Findings

| # | Risk | Finding | What to do |
|---|---|---|---|
| 1 | Low | The log entry for an unexpected error included the full address, which could contain a searched student name or phone. | **Fixed** during this review: it now logs the path only, like every other log line. |
| 2 | Medium | **Anyone on the internet can pause a staff member's sign-in** for 15 minutes by typing their username with wrong passwords 5 times. Usernames like `zitm.staff1` are easy to guess. During admission season this could stop a counter. | **Recommended: turn on the IP allowlist** if both campuses have fixed internet addresses. Strangers then cannot reach the system at all. If the addresses are not fixed: use usernames that are hard to guess (not just `name.campus`), and an admin can reset a password at any time. A pause applies only to that username. |
| 3 | Medium | The system holds student phone numbers and payment pictures and is reachable from anywhere once live. All protections above apply, but every outside visitor can still try. | Same answer as 2: the IP allowlist (`IP_ALLOWLIST` in `.env`, off by default). Decide in GO-LIVE.md step C2. |
| 4 | Low | `/api/health` answers without signing in and says whether practice mode is on and whether the database is up. | In Phase 7: answer only "ok" in production, or allow it only from the server itself. |
| 5 | Low | After sign-in there is no overall request limit, so a signed-in account could send very many requests. | Acceptable because the person must be signed in. A general limit can be added in Phase 7 if wanted. |
| 6 | Low | Sign-in pauses are kept in memory, so restarting the app clears them. | Accepted: there is a single app process. The audit log keeps every failed try. |
| 7 | Info (availability) | The backups do not yet include the uploaded transfer pictures (`data\uploads\live`). The application logs (`data\logs`) are also left out. | Phase 7: back up the pictures nightly together with the database dump, and test a restore. |
| 8 | Info | If `JWT_SECRET` in `.env` is ever exposed, change it and restart. Everyone is signed out, which is safe. | Keep the private copy of `.env` safe. Never email it. |
| 9 | Low (not reachable) | **New on 31 Oct 2026:** `npm audit` reports a moderate advisory (GHSA-g3hv-75wg-m249, a slowdown attack through file-name patterns) in `minimatch`. It is used only by (a) ESLint, a development tool that never runs in the website, and (b) the zip helper inside exceljs, which builds Excel files in memory and never matches file-name patterns. No user input reaches it. npm's suggested `audit fix --force` would downgrade ESLint 10 to 4 and is refused. The fixed version (11.0.1) is only 4 days old and is a new major version the older helpers cannot use. | Re-check after 10 Nov 2026 (two-week rule) and in Phase 7. Upgrade when ESLint and exceljs ship compatible updates. Run `npm audit` once a month, with a backup first. |

## Must be true in Phase 7 (otherwise protections weaken)

- [ ] `NODE_ENV=production`. This turns on HSTS and the HTTPS-only browser rule.
- [ ] The app stays on `127.0.0.1` and Caddy is the only way in. `TRUST_PROXY=loopback` is correct only because Caddy runs on this same server and passes on the visitor's address. Without that, the sign-in limits would count Caddy, not the visitor.
- [ ] HTTPS only. Plain HTTP must redirect or be closed.
- [ ] The `data` folder (pictures, logs) must not be reachable through Caddy.
- [ ] A nightly database and pictures backup, with a tested restore.

## Seen on the server but outside this project (not touched)

- **VMware Workstation (`vmware-hostd`) listens on port 443 on all addresses** (IPv4 and IPv6). If the firewall lets it through, its sign-in page can be reached from the internet. If you do not use VMware's "shared VMs" from other computers, consider turning that feature off in VMware Workstation.
- Earlier I reported that the Windows Firewall **Public** profile is off. Please have whoever manages the server check this.
- Caddy (your other sites) uses ports 80 and 8443.
