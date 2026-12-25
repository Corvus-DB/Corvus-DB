import { basename } from "path";
import { window } from "vscode";
import { DatabaseType, MessageType } from "@/common/constants";
import { NodeUtil } from "@/model/nodeUtil";
import { QueryPage } from "./result/query";

const STEP = 5000;

/** What the page can be sent: no big numbers, dates as text. */
function plain(value: any): unknown {
    if (typeof value == "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Uint8Array) return Buffer.from(value);
    if (Array.isArray(value)) return value.map(plain);
    return value && typeof value == "object" ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, plain(one)])) : value;
}

/** Some rows of a file, counted from 0. Only the parts of the file that have them are read. */
export async function readParquet(path: string, start = 0, count = STEP) {
    const [{ asyncBufferFromFile, parquetMetadataAsync, parquetReadObjects, parquetSchema }, { compressors }] = await Promise.all([import("hyparquet"), import("hyparquet-compressors")]);
    const file = await asyncBufferFromFile(path), metadata = await parquetMetadataAsync(file), total = Number(metadata.num_rows);
    const rows = start < total ? await parquetReadObjects({ file, metadata, compressors, rowStart: start, rowEnd: Math.min(start + count, total) }) : [];
    const fields = parquetSchema(metadata).children.map(({ element: { name, type, logical_type, converted_type }, children }) => ({ name, type: (children.length ? "json" : logical_type?.type ?? converted_type ?? type ?? "").toLowerCase() }));
    return { rows: rows.map(row => plain(row) as Record<string, unknown>), fields, total };
}

/** Shows the first rows in the results, and offers the others. */
export async function openParquet(path: string, start = 0): Promise<void> {
    const name = basename(path), { rows, fields, total } = await readParquet(path, start), end = start + rows.length;
    // the results belong to a connection. This one is never opened
    const node = Object.assign(NodeUtil.of({ dbType: DatabaseType.SQLITE, key: `parquet:${path}`, host: name, dbPath: path }), { label: name });
    await QueryPage.send({ connection: node, type: MessageType.DATA, queryOption: { viewId: `parquet:${path}` }, res: { sql: "", costTime: 0, data: rows, fields, title: name, readonly: true } });
    if (total <= STEP) return;
    // not awaited: it stays until somebody closes it
    window.showInformationMessage(`${name}: rows ${(start + 1).toLocaleString()} to ${end.toLocaleString()} of ${total.toLocaleString()}.`, ...end < total ? ["Next Rows"] : [], "Go to Row…").then(async answer => {
        if (answer == "Next Rows" && end < total) return openParquet(path, end);
        const row = answer && await window.showInputBox({ title: name, prompt: `First row to show, 1 to ${total}`, value: "1", validateInput: text => +text >= 1 && +text <= total && Number.isInteger(+text) ? undefined : `Enter a number from 1 to ${total}.` });
        if (row) return openParquet(path, Number(row) - 1);
    }).then(undefined, error => window.showErrorMessage(error?.message ?? String(error)));
}
