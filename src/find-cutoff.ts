import fs from 'node:fs';
import { MetroBankApi, parseCurl } from './api';
import { loadConfig, resolvePath } from './config';
import { endOfMonth, formatYYYYMM, formatYYYYMMDD, parseMonthYear } from './dates';

// Finds the earliest month available for both transactions and PDF statements.
// Usage: npm run find-cutoff

const config = loadConfig(resolvePath(process.argv[2] ?? 'config.json'));

const curlText = fs.readFileSync(config.curlFile, 'utf8');
const auth = parseCurl(curlText);
const api = new MetroBankApi(auth);

function monthToDate(m: number): Date {
    return new Date(Math.floor(m / 12), m % 12, 1);
}

async function testTransactionMonth(entityId: string, accountId: string, currencyCode: string, date: Date): Promise<boolean> {
    const start = new Date(date.getFullYear(), date.getMonth(), 1);
    const end = endOfMonth(date);
    try {
        await api.downloadTransactions({
            accountId,
            currencyCode,
            transactionStartDate: formatYYYYMMDD(start),
            transactionEndDate: formatYYYYMMDD(end),
            entityId,
        });
        return true;
    } catch {
        return false;
    }
}

async function findTransactionCutoff(entityId: string, accountId: string, currencyCode: string, lo: number, hi: number): Promise<Date> {
    while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        const date = monthToDate(mid);

        process.stdout.write(`  Testing ${formatYYYYMM(date)}... `);
        const ok = await testTransactionMonth(entityId, accountId, currencyCode, date);
        console.log(ok ? 'OK' : 'FAILED');

        if (ok) {
            hi = mid;
        } else {
            lo = mid + 1;
        }
    }
    return monthToDate(lo);
}

async function findStatementCutoff(entityId: string, accountId: string): Promise<Date | null> {
    console.log('  Fetching document list...');
    try {
        const { documentsList } = await api.listDocuments(entityId, accountId);
        const statements = documentsList.filter(d => d.documentType === 'monthlyStatement');
        if (statements.length === 0) return null;

        const earliest = statements[statements.length - 1];
        return parseMonthYear(earliest.monthYear);
    } catch (err) {
        console.log(`  Failed: ${(err as Error).message}`);
        return null;
    }
}

async function main() {
    console.log('Discovering accounts...');
    const accounts = await api.discoverAccounts(config.accounts.map(a => a.accountId));

    const now = new Date();
    const lo = (now.getFullYear() - 10) * 12 + now.getMonth();
    const hi = now.getFullYear() * 12 + (now.getMonth() - 1);

    for (const { entityId, accountId, accountName, currencyCode } of accounts) {
        console.log(`\n=== ${accountName} (${currencyCode}, ${accountId}) ===\n`);

        console.log('Transactions:');
        const txCutoff = await findTransactionCutoff(entityId, accountId, currencyCode, lo, hi);
        console.log(`  Earliest: ${formatYYYYMM(txCutoff)}\n`);

        console.log('PDF Statements:');
        const pdfCutoff = await findStatementCutoff(entityId, accountId);
        if (pdfCutoff) {
            console.log(`  Earliest: ${formatYYYYMM(pdfCutoff)}\n`);
        } else {
            console.log('  Could not determine\n');
        }

        const overall = pdfCutoff && pdfCutoff < txCutoff ? pdfCutoff : txCutoff;
        console.log(`Suggested cutoffDate: "${formatYYYYMM(overall)}"`);
    }
}

main().catch(err => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
});
