import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseYYYYMM } from './dates';
import { AccountConfig, SyncConfig } from './types';

export function resolvePath(p: string): string {
    if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
    if (p === '~') return os.homedir();
    return p;
}

function requireString(obj: Record<string, unknown>, key: string, where: string): string {
    const value = obj[key];
    if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`Config ${where}: "${key}" must be a non-empty string`);
    }
    return value;
}

function parseAccount(raw: unknown, index: number): AccountConfig {
    const where = `accounts[${index}]`;
    if (typeof raw !== 'object' || raw === null) throw new Error(`Config ${where} must be an object`);
    const obj = raw as Record<string, unknown>;
    for (const legacy of ['name', 'outputDir']) {
        if (legacy in obj) {
            throw new Error(`Config ${where}: "${legacy}" is no longer supported; use "accountId", "transactionsDir" and "statementsDir"`);
        }
    }
    const cutoffDate = obj.cutoffDate;
    if (cutoffDate !== undefined) {
        if (typeof cutoffDate !== 'string') throw new Error(`Config ${where}: "cutoffDate" must be a YYYY-MM string`);
        try {
            parseYYYYMM(cutoffDate);
        } catch (err) {
            throw new Error(`Config ${where}: "cutoffDate" is invalid`, { cause: err });
        }
    }
    return {
        accountId: requireString(obj, 'accountId', where),
        transactionsDir: resolvePath(requireString(obj, 'transactionsDir', where)),
        statementsDir: resolvePath(requireString(obj, 'statementsDir', where)),
        cutoffDate,
    };
}

/** Reads and validates the config file; paths in the result have `~` expanded. */
export function loadConfig(configPath: string): SyncConfig {
    if (!fs.existsSync(configPath)) {
        throw new Error(`Config file not found: ${configPath}\nCopy config.example.json to config.json and fill in your details.`);
    }
    const raw: unknown = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (typeof raw !== 'object' || raw === null) throw new Error(`Config ${configPath} must be a JSON object`);
    const obj = raw as Record<string, unknown>;
    if (!Array.isArray(obj.accounts) || obj.accounts.length === 0) {
        throw new Error(`Config ${configPath}: "accounts" must be a non-empty array`);
    }
    const accounts = obj.accounts.map(parseAccount);
    // Statement and CSV names identify the month and currency, not the account, so accounts cannot share folders.
    for (const key of ['accountId', 'transactionsDir', 'statementsDir'] as const) {
        const values = accounts.map(a => key === 'accountId' ? a[key] : path.resolve(a[key]));
        const duplicate = values.find((v, i) => values.indexOf(v) !== i);
        if (duplicate) throw new Error(`Config ${configPath}: ${key} "${duplicate}" is used by more than one account`);
    }

    return {
        curlFile: resolvePath(requireString(obj, 'curlFile', configPath)),
        accounts,
    };
}
