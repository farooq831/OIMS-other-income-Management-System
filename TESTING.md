# How to test Phases 1 to 6

Everything below happens on the server, in Edge or Chrome, at **http://localhost:5173**.
Use the **practice data** first: it is fake and kept completely apart from the real data.

## 0. Start

1. In VS Code: **Terminal → New Terminal**.
2. Type `npm run backup` and press Enter (your restore point).
3. Type `npm run seed:demo` and press Enter. Wait for "Practice data ready".
4. Type `npm run dev:demo` and press Enter. Wait until you see `Local: http://127.0.0.1:5173/`.
5. Open Edge and go to **http://localhost:5173**. You should see a yellow **PRACTICE MODE** bar.

To practise with **your own entries only** (no fake orders): use `npm run seed:demo:empty` instead of step 3. It creates
zitm.admin, zitm.staff1, uihs.admin, uihs.staff1 and accountant plus the course codes, and nothing else.

Practice accounts (password for all: `Skans@123`):

| Username | Role | Campus |
|---|---|---|
| zitm.staff1 | Staff | ZITM |
| zitm.admin | Campus admin | ZITM |
| uihs.staff1 | Staff | UIHS |
| uihs.admin | Campus admin | UIHS |
| accountant | Accountant | both |
| master | Master (accounts only) | none |

## 1. Sign in and roles (Phase 1)

1. Sign in as **zitm.staff1**. You land on **New order**. The top bar shows: New order, Orders, Vendor pickups, Ready to call, Reports. No "Staff", "Books" or "Settings".
2. Type `http://localhost:5173/staff` in the address bar and press Enter. You are sent back to New order (and the server refuses it anyway).
3. Click your name (top right) → **Sign out**.
4. Sign in with a wrong password. You see "Wrong username or password." Try a username that does not exist — same message.
5. Sign in as **accountant**. You land on **Orders**, marked "All campuses", and see orders from ZITM and UIHS. There is no "New order".
6. Sign in as **zitm.admin**. You also see **Staff**, **Books** and **Settings**.

## 2. Staff accounts (campus admin)

1. As **zitm.admin**, click **Staff**. Only ZITM staff are listed (no UIHS names).
2. Click **Add staff member**. Full name `Test Person`, username `test.person`. Note the temporary password shown, click **Add staff member**. The green message repeats the password.
3. Open a **private window** (Ctrl+Shift+N), go to http://localhost:5173 and sign in as `test.person` with that password. You must choose your own password first. Try `password123` — refused as too common. Then use something like `green-kite-river-7`.
4. Back in the admin window, click **Staff** again: Test Person shows "Signed in". Click **Sign out now** → **Sign out now**. In the private window, click anything — you are asked to sign in again.
5. Click **Turn off** → **Turn off account**. Test Person can no longer sign in. **Turn on** reverses it. **Reset password** shows a new temporary password.

## 3. Timed test: an order in under 30 seconds, keyboard only

Sign in as **zitm.staff1**. Look up a returning student first: click **Orders**, note any VU ID (e.g. one starting with BC2304…), then click **New order**.
Start a stopwatch (phone) and **do not touch the mouse**:

1. The cursor is already in **VU ID**. Type the VU ID, press **Enter**. Name and phone fill in by themselves; the cursor jumps to **Course code**.
2. Type `cs20`. A list appears with "CS201 — Introduction to Programming". Press **Enter**. The title fills in; the cursor jumps to **Pages**.
3. Type `1-20, 15-30`. Under the box it shows **30 pages (1-30) · Rs 60.00** (overlaps are merged).
4. Press **Alt+A** for a second book. Type `eng10`, press **Enter** on "ENG101 — English Comprehension" (or on "ENG101 … title is optional": type a title or leave it empty, then **Enter**).
5. Type `1-10` in Pages.
6. Press **Ctrl+Enter**. The print window opens. Press **Enter** to print (or **Esc** to skip).
7. Stop the stopwatch when you see the green **Saved: ZITM-0000xx**. The cursor is already back in VU ID for the next student.

Goal: under 30 seconds. (The automated test does the same in about 3 seconds.)

## 4. More order checks

1. **New student**: type a new VU ID like `BC999000111`, Enter → "New student — please type the name (phone if they have one)". Fill the name (the phone is optional), a book and pages, and save. A red message disappears as soon as you fix that box.
2. **Bank transfer**: click **Bank transfer**, type a reference like `TRX12345` (optional — a transfer without a reference also saves). Click **Save and print** without a picture → red message asking for the picture. Click **Choose picture** (any JPG/PNG), or copy a screenshot and press **Ctrl+V** on the page. Save.
3. **Duplicate reference**: make another bank-transfer order with the same reference → "This bank reference number has already been used."
4. **Never lose work**: start typing an order, then press **F5**. Everything is still there ("We brought back the order you were typing").
5. **Esc** clears the form; the blue bar offers **Undo**.
6. **Bad pages**: type `10-5` in Pages → plain explanation in red; `0-3` or `abc` too.
7. **Special price** (sign in as **zitm.admin**): on a book line click **Change price**. Try a price below the printer cost → refused, showing the lowest allowed price. Leave the reason empty → refused. Use a valid price and reason → saved; the order shows "Special price".
8. Staff (zitm.staff1) do not see **Change price** at all.

## 5. Orders list, changes, receipts

1. Click **Orders**. Search by order number (e.g. `ZITM-12` or just `12`), VU ID, part of a name, or part of a phone number. Results update as you type. Use **Taken by** to see one person's orders (staff start on "Only my orders"). As **accountant**, first choose a **Campus** (ZITM or UIHS); **Taken by** then lists only that campus's people. **From / To** limit the list to dates (Pakistan time); **Today** shows today's orders, **All dates** removes the dates.
2. Click an order. Try **Print receipt** and **Download PDF**. The receipt is one C5 sheet with a **Student copy** and an **Office copy**.
3. Click **Change order**: fix the name, or move the pages to another range (e.g. `1-25` → `26-50`). Write a reason, save. The order now shows "Changed 1 time(s) after payment".
4. **More pages after payment**: Change order again and type a bigger range (e.g. `1-30` on a 25-page book). Under the box: "30 pages: 5 extra = Rs 10.00 to pay". An amber box asks you to take the cash; tick **I have received Rs 10.00 in cash**, then **Save and take Rs 10.00**. A new receipt prints with "Also paid: Rs 10.00 cash (extra pages)". Fewer pages than paid (e.g. `1-10`) are refused, because money cannot be given back.
5. If there is a transfer picture, **See transfer picture** opens it (only for signed-in users of that campus or the accountant).

## 6. Campus separation

1. Sign in as **uihs.staff1**, open **Orders**, click any order and copy the number at the end of the address (e.g. `/orders/57`).
2. Sign out, sign in as **zitm.staff1**, and type `http://localhost:5173/orders/57`. You see "We could not find that order." No UIHS data appears anywhere for ZITM users.

## 7. Settings and printing (campus admin)

1. As **zitm.admin**, click **Settings**. Click **Print a test receipt**. It shows one C5 sheet with two copies (student and office). There is no size to choose.
2. **Books**: search, then **Edit** to fix the course code, title or pages in the book (staff then get the pages filled in when they choose that book). **Delete** removes a book that is on no order at once; for a book that is on orders (for example a misspelt duplicate) you choose the correct book and its orders move there. Old receipts never change.
3. **Rates per page** (Settings, lower card): change the student price to `2.50`, click **Save rates**. The change appears in the list below. Go to **New order**: the price per page shows Rs 2.50 (reload the page if it was already open). Sign in as **accountant** → **Vendor account**: the bottom card shows the new rates and the change (who, campus, when). A student price below the vendor rate is refused. Set it back to `2.00` when done.

## 8. Vendor pickups, Ready to call, handover (Phase 3)

1. As **zitm.staff1**, click **Vendor pickups**. "Books waiting for the vendor" lists every booked book (all ticked).
2. Type the vendor person's name (it is remembered next time) and click **Give N books to vendor**. You land on the pickup page.
3. Click **Print pickup slip** — a PDF with every order, pages, totals and two signature lines.
4. When the vendor brings books back: open the pickup (Vendor pickups → click it), tick the books that came back (or **Select all still with vendor**) and click **Mark … as received**.
5. Click **Ready to call**: each student's name and phone in large type, the books ready, and how long they have waited (amber after 3 days, red after 7). Call the student.
6. When the student collects: **Handed to student** → check the books → **Yes, handed over**.
7. Change an order that is "With vendor" (Orders → open → Change order): the pickup page now shows "Changed after pickup".

## 9. Accountant (Phase 4)

Sign in as **accountant**.
1. **Bank transfers** (page removed 23 Nov 2026, DECISIONS.md 119): every payment is already checked by the person who took it, and the admin sends the deposit. The accountant opens a sale from the Sales list to see its transfer picture.
2. **Cash from staff**: how much cash each person still holds. **Record cash received** → untick anything not handed over → **Record Rs … received**. That cash then counts as checked.

## 10. Reprints and vendor account (Phase 5)

1. As **zitm.admin**, open an order whose book is back from the vendor and click **Reprint** on that book.
   Choose what went wrong, write a note, the pages to print again, whether the student pays, and whether it was the vendor's fault (the credit is filled in for you). **Save reprint**.
   The reprint now waits on **Vendor pickups** marked "Reprint". Staff do not see the Reprint button.
2. As **accountant**, **Vendor account**: total owed now, owed on statements, and received books not yet on a statement. Below, **Books received from the vendor** lists every received book (date, order, book, pages, vendor cost, statement) with **who received it**, a total per person, and Campus / Received by filters. Click a person to see only their books.
3. **Make a monthly statement**: choose last month → you see the count and amount → **Make statement**. Download **PDF** and **Excel**. Changed lines are marked.
4. On the statement, record a payment to the vendor (amount, how, reference). Paying more than is owed is refused.

## 11. Reports (Phase 6)

1. **Reports** as **zitm.staff1**: only your own orders, money and flags. As **zitm.admin**: every staff member of ZITM. As **accountant**: both campuses (or choose one) plus the **Money overview** (transfers not checked, cash with staff, owed to vendor).
2. Change **From/To** to see several days. Click **Excel** or **PDF** to download what you see.

## 12. Automated tests (optional)

```powershell
npm test          # 127 checks: rules, sign-in, permissions, campus separation, orders, books, rates, vendor, accounting, reports
npm run build     # needed once for the "built app" browser check
npm run test:e2e  # 23 browser checks with Edge (uses its own ports; "npm run dev" may keep running)
```
Receipt PDFs from the browser tests are saved in `test-results\receipts`, screenshots in `test-results\screens`.

## 13. Faster printing at the counter (kiosk printing)

Web pages are not allowed to print silently, but the browser itself can be started in a mode that
skips the print window and prints straight to the computer's **default printer**:

1. On the counter computer, set the receipt printer as the **default printer** (Windows Settings → Printers).
2. Print one receipt normally once and set: Margins **Default**, **Headers and footers off**, correct paper size.
3. Make a desktop shortcut with this target (one line):
   `"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --kiosk-printing --app=<address of the system>`
   (the address is decided in Phase 7).
4. Close **all** Edge windows, then open the system with that shortcut. **Ctrl+Enter** now saves and prints immediately with no window.

Chrome works the same way with `chrome.exe --kiosk-printing`. If headers/footers still appear, the IT person
can turn them off for good with the Edge policy `PrintHeaderFooter = 0`. These are settings on the counter
computers only; nothing changes on the server.

## 14. Finish

Press **Ctrl+C** in the terminal to stop. To remove practice data: `npm run demo:clear`.


