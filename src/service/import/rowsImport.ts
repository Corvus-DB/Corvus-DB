import { readFile as read } from "fs/promises";
import { basename, extname } from "path";
import { ProgressLocation, window } from "vscode";
import { canUpsert, foreignKeySwitch, insertSql, upsertSql, type Row, type Target } from "@/shared/sql";
import { parseDelimited } from "@/shared/text";

export interface ImportFile { file: string; name: string; columns: string[]; count: number; sample: Row[]; rows?: Row[] }
export interface ImportOption {
    file: string;
    /** Which column of the table takes which column of the file. */
    mapping: Record<string, string>;
    upsert?: boolean;
    skipKey?: boolean;
    skipChecks?: boolean;
    emptyIsNull?: boolean;
    encoding?: string;
    target: Target;
}

/** The rows of a file. For the preview only the first ones are returned. */
export async function readFile(file: string, preview = false, encoding = "utf8"): Promise<ImportFile> {
    const rows = await parseFile(await read(file), extname(file).toLowerCase(), encoding);
    const columns = [...new Set(rows.slice(0, 1000).flatMap(row => Object.keys(row)))];
    if (!rows.length || !columns.length) throw new Error(`${basename(file)} has no rows.`);
    return { file, name: basename(file), columns, count: rows.length, sample: rows.slice(0, 5), rows: preview ? undefined : rows };
}

/** Exported for the tests. */
export async function parseFile(content: Buffer, type: string, encoding = "utf8"): Promise<Row[]> {
    const text = async () => encoding == "utf8" ? content.toString() : (await import("iconv-lite")).default.decode(content, encoding);
    if (type == ".json") {
        const source = (await text()).trim();
        const value = source.startsWith("[") ? JSON.parse(source) : source.split("\n").filter(line => line.trim()).map(line => JSON.parse(line)); // or one object per line
        if (!value.every((row: unknown) => row && typeof row == "object" && !Array.isArray(row))) throw new Error("The file has to be a list of objects.");
        return value;
    }
    const lines: unknown[][] = type.startsWith(".xls") ? (await import("node-xlsx")).default.parse(content)[0]?.data ?? [] : parseDelimited(await text(), type == ".tsv" ? "\t" : undefined);
    const [head = [], ...rest] = lines.filter(line => line.some(cell => cell != null && cell !== ""));
    return rest.map(line => Object.fromEntries(Array.from(head, (name, i): [string, unknown] => [String(name ?? `column ${i + 1}`).trim(), line[i] ?? null])));
}

/** Exported for the tests. */
export function importSql(rows: readonly Row[], { mapping, target, upsert, skipKey, emptyIsNull }: Omit<ImportOption, "file">): string[] {
    const isKey = (name: string) => target.primaryKeys.some(key => key.name == name);
    const columns = Object.entries(mapping).filter(([to, from]) => from && !(skipKey && isKey(to)));
    if (!columns.length) throw new Error("Choose at least one column to import.");
    const build = upsert && !skipKey && canUpsert(target) ? upsertSql : insertSql;
    return rows.map(row => build(target, Object.fromEntries(columns.map(([to, from]) => [to, emptyIsNull && row[from] === "" ? null : row[from] ?? null]))));
}

/** What `importRows` would run: the first statements, and how many there are. */
export async function previewImport(option: ImportOption, limit = 200): Promise<{ statements: string[]; count: number }> {
    const { rows } = await readFile(option.file, false, option.encoding), checks = option.skipChecks ? foreignKeySwitch(option.target) : undefined;
    const first = importSql(rows.slice(0, limit), option), whole = rows.length <= limit;
    return { statements: [...checks ? [checks.off] : [], ...first, ...checks && whole ? [checks.on] : []], count: rows.length + (checks ? 2 : 0) };
}

/** Adds the rows of a file to a table, all of them or none where the server has transactions. Returns how many. */
export async function importRows(option: ImportOption, apply: (query: string, statements: string[]) => Promise<unknown>): Promise<number> {
    const { file, target, skipChecks, encoding } = option;
    return window.withProgress({ title: `Importing ${basename(file)} into ${target.table}`, location: ProgressLocation.Notification }, async () => {
        const { rows } = await readFile(file, false, encoding), statements = importSql(rows, option);
        const checks = skipChecks ? foreignKeySwitch(target) : undefined;
        if (checks) await apply(checks.off, [checks.off]);
        try {
            await apply(`-- import ${rows.length} rows of ${file} into ${target.table}`, statements);
        } finally {
            if (checks) await apply(checks.on, [checks.on]);
        }
        return rows.length;
    });
}
