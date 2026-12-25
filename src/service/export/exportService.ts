import { writeFile } from "fs/promises";
import { askWhereToSave } from "@/common/saveDialog";
import * as vscode from "vscode";
import { DatabaseType } from "@/common/constants";
import { Node } from "@/model/interface/node";
import { bytesOf, isNumeric, unlimitedSql } from "@/shared/sql";
import { flip, formatRows, plain } from "@/shared/text";
import { QueryUnit } from "../queryUnit";
import { DataResponse } from "../result/queryResponse";

export type ExportType = "xlsx" | "sql" | "csv" | "json" | "markdown" | "parquet";

interface Look { delimiter?: string; header?: boolean; flipped?: boolean; encoding?: string }
export interface ExportOption extends Look {
    type: ExportType;
    /** Export every row of the query, not only the ones its limit allows. */
    unlimited: boolean;
    /** Otherwise: which of the loaded rows, in which order. */
    rows?: number[];
    columns?: string[];
    to?: "file" | "editor" | "clipboard";
    node: Node;
    data: DataResponse;
}

const EXTENSION: Partial<Record<ExportType, string>> = { markdown: "md" };

export class ExportService {

    public async export(option: ExportOption) {
        const { type, node, data, to = "file" } = option, extension = EXTENSION[type] ?? type;
        const create = async () => {
            const { rows, names } = await this.load(option);
            return render(type, rows, option.columns ? names.filter(name => option.columns.includes(name)) : names, data, node.dbType, option);
        };
        if (to != "file") {
            const text = String(await vscode.window.withProgress({ title: "Exporting", location: vscode.ProgressLocation.Notification }, create));
            if (to == "clipboard") {
                await vscode.env.clipboard.writeText(text);
                vscode.window.showInformationMessage("Copied to the clipboard.");
            } else {
                await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: text, language: { csv: "csv", json: "json", sql: "sql", markdown: "markdown" }[type as string] }));
            }
            return;
        }
        const target = await askWhereToSave(`${data.table || data.title || "result"}.${extension}`, { saveLabel: "Export", filters: { [type]: [extension] } });
        if (!target) return;
        await vscode.window.withProgress({ title: `Exporting to ${target.fsPath}`, location: vscode.ProgressLocation.Notification }, async () => writeFile(target.fsPath, await encode(await create(), option.encoding)));
        if (await vscode.window.showInformationMessage(`Exported to ${target.fsPath}`, "Open")) {
            vscode.commands.executeCommand("vscode.open", target);
        }
    }

    private async load({ data, unlimited, rows: chosen, node }: ExportOption) {
        const names = data.fields.map(field => field.name);
        if (data.readonly || !unlimited) return { rows: chosen ? chosen.map(index => data.data[index]) : data.data, names };
        const sql = node.dbType == DatabaseType.MONGO_DB ? data.sql.replace(/\.limit\(\d+\)/g, "") : unlimitedSql(data.sql);
        const { rows, fields } = await QueryUnit.queryPromise<any[]>(await node.getConnection(), sql);
        return { rows, names: fields?.length ? fields.map(field => field.name) : names };
    }

}

/** Spreadsheets only read UTF-8 when a mark says so. Exported for the tests. */
export async function encode(content: string | Buffer, encoding = "utf8"): Promise<string | Buffer> {
    if (typeof content != "string" || encoding == "utf8") return content;
    return encoding == "utf8bom" ? "\ufeff" + content : (await import("iconv-lite")).default.encode(content, encoding);
}

/** Exported for the tests. */
export async function render(type: ExportType, rows: any[], names: string[], data: Partial<DataResponse>, dbType: string, { delimiter, header = true, flipped }: Look = {}): Promise<string | Buffer> {
    if (type == "xlsx" || type == "parquet") { // these have numbers, some drivers do not. What has more digits than a double holds stays text
        const numeric = new Set((data.columnList ?? []).filter(isNumeric).map(column => column.name));
        if (numeric.size) rows = rows.map(row => Object.fromEntries(names.map(name => [name, numeric.has(name) && /^-?\d+(\.\d+)?$/.test(row[name]) && String(row[name]).length < 16 ? Number(row[name]) : row[name]])));
    }
    if (flipped && type != "sql") ({ names, rows } = flip(names, rows));
    switch (type) {
        case "xlsx": {
            const { default: nodeXlsx } = await import("node-xlsx");
            return Buffer.from(nodeXlsx.build([{ name: "Result", data: [...header ? [names] : [], ...rows.map(row => names.map(name => plain(row[name])))], options: {} }]));
        }
        case "parquet": {
            const { parquetWriteBuffer } = await import("hyparquet-writer");
            return Buffer.from(parquetWriteBuffer({ columnData: names.map(name => ({ name, ...parquetColumn(rows.map(row => row[name] ?? null)) })) }));
        }
        default: {
            const target = { dbType, database: data.database, table: data.table || "result", tableRef: data.tableRef, columns: data.columnList ?? [], primaryKeys: [] as any[] };
            return formatRows(type, names, rows, { header, delimiter, target });
        }
    }
}

/** Numbers, booleans and bytes keep their type when a whole column has it. */
function parquetColumn(values: unknown[]): { type: "BOOLEAN" | "DOUBLE" | "BYTE_ARRAY" | "STRING"; data: any[] } {
    const filled = values.filter(value => value != null), all = (test: (value: unknown) => boolean) => filled.length > 0 && filled.every(test);
    if (all(value => typeof value == "boolean")) return { type: "BOOLEAN", data: values };
    if (all(value => typeof value == "number")) return { type: "DOUBLE", data: values };
    if (all(value => !!bytesOf(value))) return { type: "BYTE_ARRAY", data: values.map(value => value == null ? null : Uint8Array.from(bytesOf(value)!)) };
    return { type: "STRING", data: values.map(value => value == null ? null : String(plain(value))) };
}
