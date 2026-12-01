import fs from 'node:fs';
import path from 'node:path';
import { endOfMonth, formatYYYYMM, formatYYYYMMDD } from './dates';

// File naming shared with the hand-organised statement archive:
//   transactions: 2026-10-01-GBP-transactions.csv
//   statements:   2026.10.31 - Metro Bank - statement - GBP 9655.23.pdf
// Archived statements may also read "statement copy" or omit the balance; any file
// starting with the month's statement prefix counts as that month's statement.

export function transactionsFileName(month: Date, currencyCode: string): string {
    return `${formatYYYYMMDD(month)}-${currencyCode}-transactions.csv`;
}

function statementPrefix(month: Date): string {
    return `${formatYYYYMMDD(endOfMonth(month)).replace(/-/g, '.')} - Metro Bank - statement`;
}

export function statementFileName(month: Date, currencyCode: string, closingBalance: string | undefined): string {
    const prefix = statementPrefix(month);
    return closingBalance === undefined ? `${prefix}.pdf` : `${prefix} - ${currencyCode} ${closingBalance}.pdf`;
}

export function findStatement(statementsDir: string, month: Date): string | undefined {
    const prefix = statementPrefix(month);
    return fs.readdirSync(statementsDir).find(f => f.startsWith(prefix) && f.endsWith('.pdf'));
}

/**
 * The account balance at the end of `month`, read from the newest transactions CSV
 * for that month or earlier: the bank writes nothing for a month with no transactions,
 * so the balance carries over from the last month that had some. The bank lists
 * transactions newest first, so the first row's Balance is the closing balance.
 * Returns undefined when no CSV at or before `month` exists.
 */
export function closingBalance(transactionsDir: string, currencyCode: string, month: Date): string | undefined {
    const pattern = new RegExp(`^(\\d{4}-\\d{2})-01-${currencyCode}-transactions\\.csv$`);
    const target = formatYYYYMM(month);
    const candidates = fs
        .readdirSync(transactionsDir)
        .map(f => ({ file: f, month: pattern.exec(f)?.[1] }))
        .filter((c): c is { file: string; month: string; } => c.month !== undefined && c.month <= target)
        .sort((a, b) => b.month.localeCompare(a.month));

    for (const { file } of candidates) {
        const filePath = path.join(transactionsDir, file);
        const lines = fs.readFileSync(filePath, 'utf8').trim().split(/\r?\n/);
        if (!lines[0].endsWith(',Balance')) {
            throw new Error(`Unexpected transactions CSV header in ${filePath}: ${lines[0]}`);
        }
        if (lines.length < 2) continue;

        const firstRow = lines[1];
        const balance = firstRow.slice(firstRow.lastIndexOf(',') + 1);
        if (!/^-?\d+\.\d{2}$/.test(balance)) {
            throw new Error(`Unexpected balance "${balance}" in first row of ${filePath}`);
        }
        return balance;
    }
    return undefined;
}
