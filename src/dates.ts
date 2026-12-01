export function formatYYYYMM(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
}

export function formatYYYYMMDD(date: Date): string {
    return `${formatYYYYMM(date)}-${String(date.getDate()).padStart(2, '0')}`;
}

export function endOfMonth(date: Date): Date {
    // Day 0 of next month = last day of this month
    return new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
}

/** Parses "YYYY-MM" (config cutoffDate, --month) to the first of that month, local time. */
export function parseYYYYMM(value: string): Date {
    const m = /^(\d{4})-(\d{2})$/.exec(value);
    const month = m ? Number(m[2]) : 0;
    if (!m || month < 1 || month > 12) throw new Error(`Invalid month "${value}", expected YYYY-MM`);
    return new Date(Number(m[1]), month - 1, 1);
}

/** Parses the API's "Sep 2024" to the first of that month, local time. */
export function parseMonthYear(monthYear: string): Date {
    const date = new Date(`02 ${monthYear}`);
    if (isNaN(date.getTime())) throw new Error(`Cannot parse monthYear: "${monthYear}"`);
    return new Date(date.getFullYear(), date.getMonth(), 1);
}
