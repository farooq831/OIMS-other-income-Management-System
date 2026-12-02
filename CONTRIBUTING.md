# Contributing

OIMS is an in-house system for SKANS. Outside contributions are not accepted at the moment,
but bug reports and ideas are welcome through [Issues](../../issues).

If you work on the project with permission:

1. Create a branch from `main` (for example `fix/receipt-qr`).
2. Keep changes small and focused. Write in plain English in the UI.
3. Run the checks before you push:
   ```powershell
   npm run lint
   npm test
   npm run test:e2e
   ```
4. Record any important technical choice in [DECISIONS.md](DECISIONS.md).
5. Open a pull request and describe what changed and how you tested it.

**Never commit** `.env`, database dumps, uploaded files (`data/`), or real student or payment data.
Use practice data (`npm run seed:demo`) for screenshots and testing.
