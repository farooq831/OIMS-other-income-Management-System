# Go-live checklist

For the owner. Tick each line in order. Steps marked **(Phase 7)** are done together with Claude after you say
"start Phase 7"; everything else you can do now.

## A. Where things stand today (checked 30 Oct 2026)

- [x] Code backup: `D:\Book_Booking_System_backups\code\Book_Booking_System-20261030-160117.zip`
- [x] Database backup: `D:\Book_Booking_System_backups\db\skans_booking-20261030-161436.dump`
- [x] Real database `skans_booking` holds **no practice data**. It has only the normal data area; the practice and test data live in a separate database (`skans_booking_test`).
- [x] **272 course codes** imported into the real database.
- [x] Rates in the real database: Rs 2.00 per page for students, Rs 1.80 for the vendor.
- [x] PostgreSQL only accepts connections from this server itself (127.0.0.1), not from the internet.
- [ ] **No campuses and no accounts exist yet** in the real database. Step B1 creates them.

## B. Before Phase 7 (you, on the server)

1. [ ] **Create the first accounts.** In the VS Code terminal run `npm run seed`. It asks for:
   - the campus names as they should appear on receipts (for example "SKANS – ZITM Campus")
   - a username, full name and temporary password for the ZITM admin, the UIHS admin and the accountant.

   Write the temporary passwords on paper, not in a file. Each person must choose their own password the first time they sign in.
2. [ ] Start the system with `npm run dev`. Check there is **no** yellow "PRACTICE MODE" bar.
3. [ ] Sign in once as each of the three accounts and choose a real password (at least 10 characters).
4. [ ] As each campus admin:
   - **Staff → Add staff member** for every counter person
   - **Settings → Print a test receipt** on the HP 4015n with C5 paper
   - **Print a test receipt** to check the layout.
5. [ ] Check **Settings → Rates per page** shows Rs 2.00 and Rs 1.80.
6. [ ] Put a private copy of `.env` on a USB stick or in a password manager. Without it the system cannot reach its database, and the backups do not include it on purpose.
7. [ ] Run `npm run backup` and `npm run db:backup` again once the accounts exist.
8. [ ] Optional: remove the practice data with `npm run demo:clear`. It is kept apart from the real data, so this is only tidying.

## C. Decisions to make before Phase 7

1. [ ] **Address for staff.** Which web address will the counters use, and on which port? Caddy already serves your other sites on port 8443. Port 443 on this server is taken by **VMware Workstation** (`vmware-hostd`), not by Caddy.
2. [ ] **IP allowlist (recommended if possible).** Do both campuses have a fixed internet address? If yes, we turn on the allowlist so the system only opens from campus computers. This is the strongest protection against outsiders (see SECURITY-REVIEW.md, finding 2).
3. [ ] **Who restores backups.** Who will know how to restore a backup, and where a second copy of the backups is kept (another disk or another building)?

## D. Phase 7 (done with Claude after "start Phase 7")

1. [ ] Build the app and run one Node process on 127.0.0.1 with `NODE_ENV=production`. This turns on HTTPS-only browser rules.
2. [ ] Add a site to Caddy for the chosen address (HTTPS, passing the visitor's address on to the app). You approve every change to the Caddyfile first.
3. [ ] Keep the app running after a restart (Task Scheduler, as planned) and test that it comes back by itself.
4. [ ] Run a nightly `db:backup`, plus a backup of the uploaded transfer pictures (`data\uploads\live`), which the current backups do not include. **Test a full restore** into a scratch database before go-live.
5. [ ] Turn on the IP allowlist if you decided on it in C2.
6. [ ] Final checks from outside, on a phone with Wi-Fi off:
   - the address opens over HTTPS only
   - the sign-in works
   - transfer pictures and receipts cannot be opened without signing in.

## E. Go-live day

1. [ ] On every counter computer:
   - open the address in Edge and sign in
   - set the receipt printer as the default printer
   - optionally make the kiosk-printing shortcut (TESTING.md, section 13).
2. [ ] Each counter does **one real test order** and prints the receipt.
3. [ ] Give each counter person the **Staff quick card** (Part 8 of `D:\OIMS-Manual\OIMS-User-Manual.pdf`) and show them Part 5.
4. [ ] Time one order with the keyboard only. The goal is under 30 seconds.

## F. First week

1. [ ] Each evening, the accountant approves the admins' **Deposits** and records **Cash from staff**.
2. [ ] Each campus admin looks at **Reports** for the day. Check "changed after payment" and special prices.
3. [ ] Check the nightly backup files appear in `D:\Book_Booking_System_backups\db`.
4. [ ] Note any slow step or confusing message and send the list to Claude.

## If something goes wrong

- **The app will not start:** read the last line in the terminal. It says what to do (for example "Run npm run migrate first").
- **Bad change:** stop the app, restore the latest code zip and database dump, and start again. Run `npm run backup` before every change so there is always a restore point.

