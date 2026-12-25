import { NotebookCellOutput, NotebookCellOutputItem, type NotebookCellExecution } from "vscode";
import { MessageType } from "@/common/constants";
import type { Node } from "@/model/interface/node";
import { isSql } from "@/shared/sql";
import { plain } from "./connect/convert/lossless";
import { ConnectionManager } from "./connectionManager";
import { type Outcome, QueryUnit } from "./queryUnit";

const ROWS = 1000, CELL = 1000;
const escape = (text: string) => text.replace(/[&<>"]/g, sign => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);
const count = (many: number, what: string) => `${many.toLocaleString()} ${what}${many == 1 ? "" : "s"}`;

const shorten = (text: string) => text.length > CELL ? `${text.slice(0, CELL)}…` : text;

export function tableOf(names: string[], rows: Record<string, unknown>[], costTime: number): string {
    const shown = rows.slice(0, ROWS).map(row => names.map(name => plain(row[name])));
    // some drivers give numbers as text and no type
    const align = names.map((_, i) => shown.some(row => row[i] !== null) && shown.every(row => row[i] === null || /^-?\d+(\.\d+)?$/.test(String(row[i]))) ? "right" : "left");
    const head = names.map((name, i) => `<th style="text-align:${align[i]}">${escape(name)}</th>`).join("");
    const body = shown.map(row => `<tr>${row.map((value, i) => `<td style="text-align:${align[i]};white-space:pre-wrap">${value === null ? `<i style="opacity:.6">null</i>` : escape(shorten(String(value)))}</td>`).join("")}</tr>`).join("");
    const note = `${count(rows.length, "row")}${rows.length > ROWS ? `, the first ${ROWS.toLocaleString()} are shown` : ""} · ${costTime} ms`;
    return `${names.length ? `<div style="overflow-x:auto"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>` : ""}<div style="opacity:.7">${note}</div>`;
}

function outputOf({ type, res, value }: Outcome, node: Node): NotebookCellOutputItem {
    if (type == MessageType.ERROR) return NotebookCellOutputItem.error({ name: "Error", message: res.message });
    if (type == MessageType.DATA) return NotebookCellOutputItem.text(tableOf(res.fields.map(({ name }: { name: string }) => name), res.data, res.costTime), "text/html");
    // elasticsearch and mongodb also answer with what is not rows
    if (type == MessageType.MESSAGE_BLOCK && !isSql(node.dbType) && value != null) return NotebookCellOutputItem.text(typeof value == "string" ? value : JSON.stringify(value, null, 2));
    return NotebookCellOutputItem.text([res.message ?? "OK", res.affectedRows != null && `${count(res.affectedRows, "row")} changed`, res.costTime != null && `${res.costTime} ms`].filter(Boolean).join(" · "));
}

/** Runs what is in a cell like a query file: with its parameters, the questions before a change, and the history. Tells whether it went well. */
export async function runCell(text: string, node: Node, execution: Pick<NotebookCellExecution, "token" | "appendOutput">): Promise<boolean> {
    if (!text.trim()) return true;
    const { token } = execution, stop = token.onCancellationRequested(() => ConnectionManager.stop(node));
    let shown = 0, went = true;
    const add = (item: NotebookCellOutputItem) => execution.appendOutput(new NotebookCellOutput([item]));
    try {
        await QueryUnit.runQuery(text, node, {
            to: {
                stopped: () => token.isCancellationRequested,
                show: async outcome => { shown++; went &&= outcome.type != MessageType.ERROR; await add(outputOf(outcome, node)); },
            },
        });
        if (!shown) await add(NotebookCellOutputItem.text(token.isCancellationRequested ? "Stopped." : "Not run."));
        return went && !!shown && !token.isCancellationRequested;
    } catch (error) {
        await add(NotebookCellOutputItem.error({ name: "Error", message: error?.message ?? String(error) }));
        return false;
    } finally {
        stop.dispose();
    }
}
