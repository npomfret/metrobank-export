import fs from 'node:fs';
import path from 'node:path';
import { MetroBankApi, parseCurl } from './api';
import { loadConfig, resolvePath } from './config';
import { endOfMonth, formatYYYYMM, formatYYYYMMDD, parseMonthYear, parseYYYYMM } from './dates';
import { closingBalance, findStatement, statementFileName, transactionsFileName } from './statements';
import { Account, AccountConfig } from './types';

const RATE_LIMIT_MS = 1000;
const DEFAULT_MAX_HISTORY_YEARS = 5;

// --- Date helpers ---

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// --- Sync logic ---

async function syncPdfs(api: MetroBankApi, account: Account, acctConfig: AccountConfig, cutoff: Date, startMonth: Date, force: boolean) {
    // Same range as syncCsvs, so every statement's month has had its transactions synced first.
    const startMonthKey = formatYYYYMM(startMonth);
    const cutoffMonth = formatYYYYMM(cutoff);
    const { entityId, accountId, accountName, currencyCode } = account;

    const dir = acctConfig.statementsDir;
    fs.mkdirSync(dir, { recursive: true });

    console.log(`Syncing PDF statements for ${accountName} (${currencyCode})...`);
    const { documentsList } = await api.listDocuments(entityId, accountId);

    for (const item of documentsList) {
        if (item.documentType !== 'monthlyStatement') continue;

        const date = parseMonthYear(item.monthYear);
        const month = formatYYYYMM(date);

        if (month > startMonthKey) continue;
        if (month < cutoffMonth) break;

        const existing = findStatement(dir, date);
        if (!force && existing) {
            console.log(`  ${item.monthYear} already exists (${existing}), done`);
            break;
        }

        let fileName: string;
        if (existing) {
            // --force: replace the month's existing file in place rather than adding a second one beside it
            fileName = existing;
        } else {
            const balance = closingBalance(acctConfig.transactionsDir, currencyCode, date);
            if (balance === undefined) {
                console.log(`  ${item.monthYear}: no transactions CSV at or before this month, naming without balance`);
            }
            fileName = statementFileName(date, currencyCode, balance);
        }
        const filePath = path.join(dir, fileName);

        console.log(`  ${item.monthYear} -> ${path.basename(filePath)}`);
        const { pdfContent } = await api.downloadDocument(entityId, accountId, item.docId);
        const pdfBuffer = Buffer.from(pdfContent, 'base64');

        fs.writeFileSync(filePath, pdfBuffer);
        const mtime = endOfMonth(date);
        fs.utimesSync(filePath, mtime, mtime);
    }
}

async function syncCsvs(api: MetroBankApi, account: Account, transactionsDir: string, cutoff: Date, startMonth: Date, force: boolean) {
    const { entityId, accountId, accountName, currencyCode } = account;
    const dir = transactionsDir;
    fs.mkdirSync(dir, { recursive: true });

    console.log(`Syncing CSV transactions for ${accountName} (${currencyCode})...`);

    let current = new Date(startMonth);
    while (current >= cutoff) {
        const startDate = formatYYYYMMDD(current);
        const endDate = formatYYYYMMDD(endOfMonth(current));
        const filePath = path.join(dir, transactionsFileName(current, currencyCode));

        if (!force && fs.existsSync(filePath)) {
            console.log(`  ${startDate} already exists, done`);
            break;
        }

        await sleep(RATE_LIMIT_MS);
        console.log(`  ${startDate} to ${endDate}`);

        try {
            const data = await api.downloadTransactions({
                accountId,
                currencyCode,
                transactionStartDate: startDate,
                transactionEndDate: endDate,
                entityId,
            });

            if (data.exp) throw new Error(`Session expired: ${JSON.stringify(data)}`);

            if (data.fileContent) {
                const csvData = Buffer.from(data.fileContent, 'base64').toString('utf8').trim();
                fs.writeFileSync(filePath, csvData, 'utf8');
                const mtime = endOfMonth(current);
                fs.utimesSync(filePath, mtime, mtime);
            } else {
                console.log(`    No data`);
            }
        } catch (err) {
            const msg = (err as Error).message;
            if (msg.includes('HTTP 500')) {
                console.log(`    Server error — likely reached history limit, stopping CSV sync for ${accountName}`);
                break;
            }
            throw err;
        }

        // Move to previous month
        current = new Date(current.getFullYear(), current.getMonth() - 1, 1);
    }
}

// --- Main ---

function parseCliArgs(): { configPath: string; month?: Date; force: boolean; } {
    const args = process.argv.slice(2);
    let configPath = 'config.json';
    let month: Date | undefined;
    let force = false;

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--month') {
            month = parseYYYYMM(args[++i] ?? '');
        } else if (args[i] === '--force') {
            force = true;
        } else {
            configPath = args[i];
        }
    }

    return { configPath: resolvePath(configPath), month, force };
}

async function main() {
    const { configPath, month: monthArg, force } = parseCliArgs();
    const config = loadConfig(configPath);

    const curlText = fs.readFileSync(config.curlFile, 'utf8');
    const auth = parseCurl(curlText);
    const api = new MetroBankApi(auth);

    console.log('Discovering accounts...');
    const accounts = await api.discoverAccounts(config.accounts.map(ac => ac.accountId));

    for (const acctConfig of config.accounts) {
        const account = accounts.find(a => a.accountId === acctConfig.accountId)!;

        console.log(`\n=== ${account.accountName} (${account.currencyCode}, ${account.accountId}) ===`);
        console.log(`Transactions: ${path.resolve(acctConfig.transactionsDir)}`);
        console.log(`Statements:   ${path.resolve(acctConfig.statementsDir)}`);

        const now = new Date();
        let cutoff: Date;
        let startMonth: Date;

        if (monthArg) {
            cutoff = new Date(monthArg);
            startMonth = new Date(cutoff);
            console.log(`Month: ${formatYYYYMM(cutoff)}`);
        } else {
            cutoff = acctConfig.cutoffDate
                ? parseYYYYMM(acctConfig.cutoffDate)
                : new Date(now.getFullYear() - DEFAULT_MAX_HISTORY_YEARS, now.getMonth(), 1);
            startMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            console.log(`Range: ${formatYYYYMM(cutoff)} to ${formatYYYYMM(startMonth)} (current month ${formatYYYYMM(now)} skipped)`);
        }

        console.log('');
        await syncCsvs(api, account, acctConfig.transactionsDir, cutoff, startMonth, force);
        await syncPdfs(api, account, acctConfig, cutoff, startMonth, force);
    }

    console.log('\nDone.');
}

main().catch(err => {
    console.error(`Error: ${err.message}${err.cause instanceof Error ? ` (${err.cause.message})` : ''}`);
    process.exit(1);
});
