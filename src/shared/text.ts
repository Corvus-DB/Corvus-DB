import { bytesOf, hex, insertSql, type Row, type Target } from "./sql";

/** Rows as text and back: the clipboard, exports and imports. Pure, so both sides and the tests share it. */

export type Format = "tsv" | "csv" | "json" | "markdown" | "sql";
export interface FormatOptions { header?: boolean; delimiter?: string; target?: Target }

/** A cell as text, or as a number where a spreadsheet can calculate with it. */
export function plain(value: unknown): string | number | boolean | null {
    if (value == null) return null;
    if (typeof value == "number" || typeof value == "boolean") return value;
    const bytes = bytesOf(value);
    if (bytes) return `0x${hex(bytes)}`;
    return value instanceof Date ? value.toISOString() : typeof value == "object" ? JSON.stringify(value) : String(value);
}

export function formatRows(format: Format, names: readonly string[], rows: readonly Row[], { header = true, delimiter = ",", target }: FormatOptions = {}): string {
    const line = (mark: string) => (cells: readonly unknown[]) => cells.map(cell => quoted(String(plain(cell) ?? ""), mark)).join(mark);
    const cells = [...header ? [names] : [], ...rows.map(row => names.map(name => row[name]))];
    switch (format) {
        case "tsv": return cells.map(line("\t")).join("\n");
        case "csv": return cells.map(line(delimiter)).join("\r\n") + "\r\n";
        case "json": return JSON.stringify(rows.map(row => Object.fromEntries(names.map(name => [name, row[name] ?? null]))), null, 2);
        case "markdown": {
            const escape = (cell: unknown) => String(plain(cell) ?? "").replaceAll("\\", "\\\\").replaceAll("|", "\\|").replace(/\r?\n/g, "<br>");
            return [names, names.map(() => "---"), ...rows.map(row => names.map(name => row[name]))].map((row, i) => `| ${row.map(i == 1 ? String : escape).join(" | ")} |\n`).join("");
        }
        case "sql": return rows.map(row => `${insertSql(target!, Object.fromEntries(names.filter(name => name in row).map(name => [name, row[name] ?? null])))};\n`).join("");
    }
}

const quoted = (text: string, delimiter: string) => text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

/** Reads csv, and what a spreadsheet puts on the clipboard. */
export function parseDelimited(text: string, delimiter = delimiterOf(text)): string[][] {
    const lines: string[][] = [];
    let line: string[] = [], cell = "", inQuotes = false;
    const end = () => { line.push(cell); cell = ""; };
    for (let i = text.charCodeAt(0) == 0xfeff ? 1 : 0; i < text.length; i++) {
        const char = text[i];
        if (inQuotes) {
            if (char != '"') cell += char;
            else if (text[i + 1] == '"') { cell += '"'; i++; } else inQuotes = false;
        } else if (char == '"' && !cell) inQuotes = true;
        else if (char == delimiter) end();
        else if (char == "\n") { end(); lines.push(line); line = []; } else if (char != "\r" || text[i + 1] != "\n") cell += char;
    }
    if (cell || line.length) { end(); lines.push(line); }
    return lines;
}

/** The one that is most often in the first line. */
const delimiterOf = (text: string) => {
    const [first] = text.split("\n", 1), count = (mark: string) => first.split(mark).length;
    return [",", ";", "\t", "|"].reduce((best, mark) => count(mark) > count(best) ? mark : best);
};

/** One row per column, for reading wide rows. */
export function flip(names: readonly string[], rows: readonly Row[]): { names: string[]; rows: Row[] } {
    return { names: ["column", ...rows.map((_, i) => `row ${i + 1}`)], rows: names.map(name => ({ column: name, ...Object.fromEntries(rows.map((row, i) => [`row ${i + 1}`, row[name]])) })) };
}

export interface Summary { count: number; numbers: number; sum: number; average: number; min: number; max: number }

/** For the status bar. ponytail: adds as doubles, use BigInt if the last digits of huge ids matter. */
export function summarize(values: readonly unknown[]): Summary {
    const numbers = values.filter(value => typeof value == "number" || typeof value == "string" && value.trim() && isFinite(+value)).map(Number);
    const round = (value: number) => Number(value.toPrecision(15)), sum = round(numbers.reduce((total, value) => total + value, 0));
    const pick = (by: (a: number, b: number) => number) => numbers.length ? numbers.reduce(by) : NaN;
    return { count: values.length, numbers: numbers.length, sum, average: round(sum / numbers.length), min: pick((a, b) => a < b ? a : b), max: pick((a, b) => a > b ? a : b) };
}
