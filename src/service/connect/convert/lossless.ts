/** A number when that keeps every digit, the text otherwise. */
export function lossless(text: string): number | string {
    return text != null && String(Number(text)) === text ? Number(text) : text;
}

/** JSON.parse that returns the integers javascript cannot hold as text. */
export function parseJson(text: string): any {
    return (JSON.parse as any)(text, (_key: string, value: unknown, context?: { source: string }) =>
        typeof value == "number" && !Number.isSafeInteger(value) && /^-?\d+$/.test(context?.source) ? context.source : value);
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/** What the result view can show and edit: plain strings, numbers, booleans and null. */
export function plain(value: any): unknown {
    if (value == null) return null;
    if (typeof value == "bigint") return lossless(String(value));
    if (typeof value != "object") return value;
    if (value instanceof Date) {
        if (isNaN(+value)) return null;
        const ms = value.getMilliseconds();
        return `${pad(value.getFullYear(), 4)}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}${ms ? `.${pad(ms, 3)}` : ""}`;
    }
    if (value instanceof Uint8Array) return `0x${Buffer.from(value).toString("hex")}`;
    return JSON.stringify(value, (_key, inner) => typeof inner == "bigint" ? plain(inner) : inner);
}

/** Rows given as arrays, with one name per column. Names used twice get a number, so that no column is lost. */
export function toRows(names: string[], values: unknown[][]): { names: string[], rows: Record<string, unknown>[] } {
    const seen = new Set<string>();
    names = names.map(name => {
        let unique = name;
        for (let i = 1; seen.has(unique); i++) unique = `${name}_${i}`;
        seen.add(unique);
        return unique;
    });
    return { names, rows: values.map(row => Object.fromEntries(names.map((name, i) => [name, row[i]]))) };
}
