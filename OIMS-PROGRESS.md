# OIMS progress tracker

Last updated: 13 Nov 2026. Book Sales is module 1. Phase 7 (deployment) has **not** started.

## Done

| Step | What | Status |
|---|---|---|
| 1 | Modules in the database, who may use which module (master gives to admins and accountants, admin gives to staff), master screen (Modules button, tick boxes, "no accountant" warning), campuses screen (add, rename) | Built and tested |
| 2 | New shell: OIMS name, home page with module tiles, "Working in" box, Ctrl+K switcher, one colour per module, menu per module | Built and tested |
| 3 | Book Sales inside as module 1: server checks the module on every Book Sales request, existing users keep working | Built and tested |

Tests: 176 unit tests (11 new in `server/test/modules.test.js`) and 3 new browser tests (`e2e/modules.spec.js`). All 33 browser tests pass. One old test problem was fixed: the master test used to change the shared accountant's password and break later tests.

## Remaining (nothing below is built)

### Can be built now (clear)
- [ ] Today's numbers on the module tiles (receipts and money today) once a module has them.
- [ ] "Money to hand over" page across modules (needs the receipt engine, see below).
- [ ] Rebuild the **practice demo** with the new version (it still runs the old one) and give the testers the new link.
- [x] Old guides replaced on 2 Dec 2026 by `D:\OIMS-Manual\OIMS-User-Manual.pdf` (all roles, all six sections, reports guide, quick cards). The old files were deleted. The per-section test lists and the QA report were deleted on 2 Dec 2026 (they are in the code backup of that day).
- [ ] Load test (20 to 30 people saving at once) and the attack checklist (other campus data, guessed picture addresses, fake uploads).

### Needs a decision from the owner
- [x] Decided 13 Nov 2026: role-based teams for Book Sales too. Each campus admin sees only their own staff, orders, pickups and deposits; the campus is a label (DECISIONS.md 93). New modules must use the same team rule.
- [ ] Can one person be admin of one module and accountant of another? (Suggested: no. Not enforced yet.)
- [ ] Stricter passwords for master, admin and accountant (suggested 12 or more characters). See DECISIONS.md 83.
- [ ] Who types the rate in Scrap Sale: staff or only the admin?

### Waiting for the managers (requirements form)
- [ ] The common receipt engine: receipt numbers per module and campus, cash or bank payment, void rule, price lists, the two-copy sheet, hand-over of money staff to admin to accountant for every module, reports across modules.
- [ ] CBE Unfreeze Paper (almost clear: fee fixed? what if the student attends? approval?).
- [ ] Canteen (rent and electricity), ACCA Notes, Short Courses, Scrap Sale.
- [ ] Which campuses use each module first, and who the admins and accountants are.

### Still open from before
- [ ] Printer answers from both campuses (the C5 receipt on the HP 4015n).
- [ ] Proof-picture retention (ask again after the owner talks to the manager).
- [ ] Phase 7 only when the owner says "start Phase 7".

## Short Courses (module 2)
- [x] Phase A built 14 Nov 2026: courses (admin), one-screen booking, receipt (C5, two copies), bookings list, fix details, admin delete, mobile lookup (DECISIONS.md 94).
- [x] Phase B built 14 Nov 2026: short-course money in Deposits (per module), cash balances (one total, split per module) and Reports, with module tabs and accountants limited to their modules (DECISIONS.md 97). The PDF of the short receipt was built earlier.
- [x] Cash-from-staff screen: NOT needed (owner, 16 Nov 2026). Staff deposit cash in the bank and give the slip to accounts; the Deposits page covers this.
- [ ] Ask the owner: should short-course money appear on the same Deposits page as separate lines (answered yes) - needs the accountant screens changed.
- [x] Bookings list dates and "Taken by", Excel and PDF downloads, delete an unused course (16 Nov 2026, DECISIONS.md 100).
- [x] Campus address and phones on the master screen; the short receipt reads them; one SKANS logo (DECISIONS.md 96).

## ACCA Notes (module 3)
- [x] Built 18 Nov 2026: papers (admin), one-screen sale with next paper date, receipt (C5, two copies), sales list with filters and Excel/PDF, fix details, admin delete, money (Deposits, cash balances, Reports) per module (DECISIONS.md 101).
- [x] Owner tested ACCA Notes on 18 Nov 2026: good, including the date picker.
- [x] Corrected 19 Nov 2026: no next paper date and no registration number; student name, father name, mobile; notes (DECISIONS.md 102). Owner to retest with TESTING-ACCA-NOTES.md.
- [x] CBE Unfreeze Paper built 19 Nov 2026 (reg no, name, papers with next date, fixed fee; DECISIONS.md 103). Owner to test with TESTING-CBE.md.

## Canteen (module 5)
- [x] Built 19 Nov 2026: canteens (admin), one-screen payment with rent and electricity bills and attached picture or PDF, receipt, receipts list with Deleted view, Excel/PDF, money per module (DECISIONS.md 107).
- [ ] Owner to test with TESTING-CANTEEN.md.
- [x] Scrap Sale built 19 Nov 2026 (DECISIONS.md 112): all six modules are now built. Staff and admin both take sales (owner answer).

## Scrap Sale (module 6)
- [x] Built 19 Nov 2026: one-screen sale (buyer, items with a price each, required mail PDF, payment), receipt (buyer copy and office copy), sales list with filters, Excel/PDF, Deleted view, money per module.
- [ ] Owner to test with TESTING-SCRAP.md.
