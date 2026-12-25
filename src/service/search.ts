import { ProgressLocation, QuickPickItemKind, window, type QuickPickItem } from "vscode";
import { ModelType } from "@/common/constants";
import { Global } from "@/common/global";
import type { Node } from "@/model/interface/node";
import { serverOf } from "@/shared/servers";
import { conditionOf, foundSql, searchSql } from "@/shared/search";
import { isSql } from "@/shared/sql";
import { ConnectionManager } from "./connectionManager";
import { connectionOf, policyOf } from "./guard";
import { QueryUnit } from "./queryUnit";
import { columnsOf, isSystemSchema, ownerOf, schemasOf, tablesOf } from "./schema";

export interface Found { columns: { name: string; count: number }[]; /** There are more rows than were looked at. */ more: boolean; sql: string }

/** Where a table has the text, in its first rows. */
export async function findIn(table: Node, text: string, limit: number, sessionId?: string): Promise<Found | undefined> {
    const columns = (await columnsOf(table)).flatMap(({ column }) => { const condition = conditionOf(column, text, table.dbType!); return condition ? [{ name: column.name, condition }] : []; });
    if (!columns.length) return undefined;
    const page = table.dialect!.buildPageSql(table.wrap(table.schema), table.wrap(table.label), limit);
    const [row] = await table.execute<any[]>(searchSql(page, columns.map(({ condition }) => condition)), sessionId, false), [total, ...counts] = Object.values(row).map(Number);
    const hits = columns.map(({ name, condition }, i) => ({ name, condition, count: counts[i] || 0 })).filter(({ count }) => count);
    return hits.length ? { columns: hits.map(({ name, count }) => ({ name, count })), more: total >= limit, sql: foundSql(page, hits.map(({ condition }) => condition)) } : undefined;
}

interface Item extends QuickPickItem { table?: Node; found?: Found }

/** Asks for a text and lists the tables that have it, while it goes through them. Choosing one shows its rows, and the list stays. */
export async function searchDatabase(node: Node) {
    if (!isSql(node.dbType!)) throw new Error(`${serverOf(node.dbType).label} cannot be searched like this.`);
    const text = await window.showInputBox({ title: `Search all tables of ${node.label}`, prompt: "Text that a value contains, or a number", validateInput: value => value.trim() ? undefined : "Enter what to look for." });
    if (!text?.trim()) return;
    const owners = node.contextValue == ModelType.CATALOG ? (await schemasOf(node)).filter(({ label }) => !isSystemSchema(label)) : [ownerOf(node) ?? node];
    const tables = await window.withProgress({ location: ProgressLocation.Notification, title: `Reading the tables of ${node.label}` }, async () => (await Promise.all(owners.map(owner => tablesOf(owner)))).flat().filter(({ contextValue }) => contextValue == ModelType.TABLE));
    if (!tables.length) throw new Error(`${node.label} has no tables.`);
    const limit = Global.getConfig<number>("searchRowLimit", 100_000), rows = limit.toLocaleString();
    if (policyOf(node).environment == "production" && await window.showWarningMessage(`Search ${tables.length} tables on production?`, { modal: true, detail: `${connectionOf(node).label} › ${node.label}\n\nIt reads up to ${rows} rows of each table, one table after the other. corvusDB.searchRowLimit sets how many.` }, "Search") != "Search") return;

    const pick = window.createQuickPick<Item>(), sessionId = `${node.getConnectId()}@search`, items: Item[] = [], failed: Item[] = [];
    let open = true;
    pick.ignoreFocusOut = pick.keepScrollPosition = pick.matchOnDescription = pick.busy = true;
    pick.placeholder = "Choose a table to see its rows";
    pick.onDidAccept(() => { const [{ table, found }] = pick.selectedItems; if (table && found) QueryUnit.runQuery(found.sql, table, { newTab: true }); });
    pick.onDidHide(() => { open = false; ConnectionManager.cancel(sessionId); pick.dispose(); });
    pick.show();
    const show = (done: number) => {
        const [active] = pick.activeItems, ended = done == tables.length;
        pick.title = `"${text}" in ${node.label}: ${items.length} of ${done} tables${ended ? "" : `, ${tables.length - done} to go`}`;
        pick.items = [...items, ...failed.length ? [{ label: "Could not be searched", kind: QuickPickItemKind.Separator }, ...failed] : [], ...ended && !items.length ? [{ label: "Nothing found", alwaysShow: true }] : []];
        if (active) pick.activeItems = [active];
    };
    try {
        for (const [i, table] of tables.entries()) {
            const label = owners.length > 1 ? `${table.schema}.${table.label}` : table.label;
            show(i);
            try {
                const found = await findIn(table, text, limit, sessionId);
                if (found) items.push({ label: `$(table) ${label}`, description: found.columns.map(({ name, count }) => `${count.toLocaleString()} in ${name}`).join(", "), detail: found.more ? `Only the first ${rows} rows were searched` : undefined, table, found });
            } catch (error) { failed.push({ label: `$(warning) ${label}`, description: error?.message ?? String(error) }); }
            if (!open) return;
        }
        show(tables.length);
        pick.busy = false;
    } finally { ConnectionManager.drop(sessionId); }
}
