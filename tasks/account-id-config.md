# Configure accounts by ID with separate transaction and statement folders

## Issue

The personal statement archive in iCloud (`~/Documents/Personal accounts/Metro Bank/accounts/<account>/`) was reorganised:
transaction CSVs sit flat in `data/`, statement PDFs sit in `statements/` named
`YYYY.MM.DD - Metro Bank - statement - GBP <closing balance>.pdf`. The tool matched accounts by name and always wrote
under `<outputDir>/transactions/<CCY>/` and `<outputDir>/statements/<CCY>/` with `YYYY-MM-01-CCY-statement.pdf` names,
so a sync would have re-downloaded every month into new subfolders.

## Decisions

- Accounts are matched by `accountId` (the Metro Bank account number, which `npm run discover` shows equals the API's
  `accountId`). Config entries carry `transactionsDir` and `statementsDir`, used as given with no subfolders. The old
  `name` / `outputDir` fields are rejected with a message naming the replacements.
- One statement naming for every account, the archive's: month-end date plus closing balance. The user agreed to rename
  the POMO CORP statements to match.
- The closing balance comes from the first row (newest transaction) of the newest transactions CSV at or before the
  statement month; months without transactions have no CSV, so the balance carries over. No CSV at all: the statement is
  named without a balance (a pattern already in the archive) and the sync says so.
- Any PDF starting with the month's `YYYY.MM.DD - Metro Bank - statement` prefix counts as present, which covers the
  archive's `statement copy` and balance-less names.
- Config loading and validation moved to `src/config.ts` and date helpers to `src/dates.ts`, shared by `src/index.ts`
  and `src/find-cutoff.ts` (which had duplicate copies).

## Evidence

- Balance rule checked against PDF text (`pdftotext`, "End balance") for every statement with a CSV at or before its
  month: personal GBP 69, corp GBP 138, EUR 33, USD 54; 0 mismatches. All 167 personal file-name balances match their PDFs.
- 249 corp statements (GBP 139, EUR 55, USD 55) renamed using each PDF's own End balance; renames recorded in
  `tmp/logs/statement-archive-*.log`.
- `npm run typecheck` passes. A legacy config fails with the replacement message.
- Real `npm run sync`: personal fetched the Nov 2026 CSV and the Oct 2026 statement (named `GBP 11382.37`, matching its
  PDF), then stopped at the existing Sep statement; corp fetched Nov 2026 (no data) and stopped at the renamed Oct
  statement.

## Review fixes

- Statements sync over the same month range as CSVs (`--month M` fetches only M's statement), so a later statement is
  never named from an earlier month's balance.
- `--force` replaces the month's existing statement in place, keeping its name, instead of adding a second file.
- `loadConfig` rejects accounts sharing an `accountId`, `transactionsDir` or `statementsDir`.
- `parseMonthYear` and a validating `parseYYYYMM` (local time; used for `cutoffDate` and `--month`) live in
  `src/dates.ts`; month-end dates use `endOfMonth` everywhere.
- Checked: `cutoffDate: "2021-13"`, `--month 2026-13` and a shared `statementsDir` each fail with a clear error before
  any bank call. Real `--month 2026-10 --force` replaced both Oct 2026 statements in place (one file per month).

## Departures

- The project has no logger or unit tests; the sync keeps its existing `console.log` progress output, and verification is
  against the real archive above.
