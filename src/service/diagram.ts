import { writeFile } from "fs/promises";
import { askWhereToSave } from "@/common/saveDialog";
import { commands, window } from "vscode";
import { ModelType } from "@/common/constants";
import { WorkState } from "@/common/state";
import { ViewManager } from "@/common/viewManager";
import type { Node } from "@/model/interface/node";
import type { TableNode } from "@/model/main/tableNode";
import type { Diagram, DiagramRelation, DiagramTable, Places } from "@/shared/diagram";
import { DatabaseType, serverOf } from "@/shared/servers";
import { literal } from "@/shared/sql";
import { ConnectionManager } from "./connectionManager";
import { labelOf, policyOf } from "./guard";
import { forgetForeignKeys, relationsOf } from "./result/foreignKeys";
import { columnsOf, homeOf, tablesOf } from "./schema";

/** Shows the tables around a node of the tree, and how they are linked. */
export async function openDiagram(node?: Node) {
    const owner = await homeOf(node ?? ConnectionManager.tryGetConnection());
    if (!owner) throw new Error("Choose a database first.");
    const kept = `corvusDB.diagram.${owner.uid}`, only = node?.contextValue == ModelType.TABLE ? node.label : undefined, title = [owner.label, labelOf(policyOf(owner).environment)].filter(Boolean).join(" · ");
    ViewManager.createWebviewPanel({
        title: only ? `Diagram of ${only}` : `Diagram of ${owner.label}`, type: `diagram:${owner.uid}${only ? `:${only}` : ""}`,
        eventHandler: handler => {
            const show = async (refresh = false) => {
                if (refresh) forgetForeignKeys();
                handler.emit("diagram", { ...await read(owner, refresh), place: title, only, moved: only ? {} : WorkState.get<Places>(kept, {}) });
            };
            handler.on("init", () => handler.emit("route", "diagram"))
                .on("route-diagram", () => show()).on("refresh", () => show(true))
                .on("moved", (places: Places) => { if (!only) return WorkState.update(kept, places); })
                .on("open", async (name: string) => (await tablesOf(owner)).find((table): table is TableNode => table.label == name && "openTable" in table)?.openTable())
                .on("save", async (svg: string) => {
                    const target = await askWhereToSave(`${only ?? owner.label}.svg`, { filters: { "SVG image": ["svg"] } });
                    if (!target) return;
                    await writeFile(target.fsPath, svg);
                    if (await window.showInformationMessage(`Saved ${target.fsPath}`, "Show") == "Show") await commands.executeCommand("revealFileInOS", target);
                });
        },
    });
}

/** Every column of a schema in one query: a the table, c the column, t its type, k whether it is in the primary key. */
function columnsQuery(dbType: string, schema: string): string | undefined {
    const text = literal(schema, "", dbType);
    switch (serverOf(dbType).family) {
        case "mysql": return `SELECT TABLE_NAME a, COLUMN_NAME c, COLUMN_TYPE t, COLUMN_KEY = 'PRI' k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ${text} ORDER BY TABLE_NAME, ORDINAL_POSITION`;
        case "postgres": return `SELECT r.relname a, c.attname c, format_type(c.atttypid, c.atttypmod) t, CASE WHEN EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = r.oid AND k.contype = 'p' AND c.attnum = ANY(k.conkey)) THEN 1 ELSE 0 END k
            FROM pg_class r JOIN pg_namespace n ON n.oid = r.relnamespace JOIN pg_attribute c ON c.attrelid = r.oid AND c.attnum > 0 AND NOT c.attisdropped WHERE n.nspname = ${text} AND r.relkind IN ('r', 'p', 'f') ORDER BY 1, c.attnum`;
        case "mssql": return `SELECT o.name a, c.name c, TYPE_NAME(c.user_type_id) t, CASE WHEN EXISTS (SELECT 1 FROM sys.index_columns p JOIN sys.indexes i ON i.object_id = p.object_id AND i.index_id = p.index_id AND i.is_primary_key = 1
            WHERE p.object_id = c.object_id AND p.column_id = c.column_id) THEN 1 ELSE 0 END k FROM sys.columns c JOIN sys.tables o ON o.object_id = c.object_id WHERE o.schema_id = SCHEMA_ID(${text}) ORDER BY 1, c.column_id`;
        case "sqlite": return "SELECT m.name a, p.name c, p.type t, p.pk > 0 k FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' ORDER BY m.name, p.cid";
    }
}

/** ponytail: servers without such a query are asked table by table, so of a big schema only the first ones have their columns */
const ASKED = 200, AT_ONCE = 4;

export async function read(owner: Node, refresh = false): Promise<Omit<Diagram, "place">> {
    const nodes = (await tablesOf(owner, refresh)).filter(({ contextValue }) => contextValue == ModelType.TABLE), columns = new Map<string, DiagramTable["columns"]>(nodes.map(({ label }) => [label, []]));
    const query = columnsQuery(owner.dbType, owner.schema ?? ""), [found, rows] = await Promise.all([relationsOf(owner), query ? owner.execute<{ a: string; c: string; t: string; k: unknown }[]>(query, undefined, false) : undefined]);
    if (rows) for (const { a, c, t, k } of rows) columns.get(a)?.push({ name: c, type: String(t ?? "").toLowerCase(), key: Number(k) == 1 || undefined });
    else for (let i = 0; i < Math.min(nodes.length, ASKED); i += AT_ONCE) {
        await Promise.all(nodes.slice(i, i + AT_ONCE).map(async table => { columns.get(table.label)!.push(...(await columnsOf(table)).map(({ column, isPrimaryKey }) => ({ name: column.name, type: String(column.type ?? "").toLowerCase(), key: isPrimaryKey || undefined }))); }));
    }

    const lower = new Map(nodes.map(({ label }) => [label.toLowerCase(), label])), folds = ![DatabaseType.ORACLE].includes(owner.dbType); // sqlite keeps the name as the key spells it
    const tables: DiagramTable[] = nodes.map(({ label }) => ({ name: label, columns: columns.get(label)! })), byName = new Map(tables.map(table => [table.name, table]));
    const relations = found.flatMap(({ table, columns: own, toSchema, toTable, toColumns }): DiagramRelation[] => {
        const from = byName.get(table), to = toSchema ? `${toSchema}.${toTable}` : byName.has(toTable) || !folds ? toTable : lower.get(toTable.toLowerCase()) ?? toTable;
        if (!from) return [];
        for (const column of from.columns) if (own.includes(column.name)) column.link = true;
        if (!byName.has(to)) { const other: DiagramTable = { name: to, columns: [], foreign: true }; byName.set(to, other); tables.push(other); }
        const target = byName.get(to)!;
        if (target.foreign) for (const name of toColumns) if (!target.columns.some(column => column.name == name)) target.columns.push({ name, type: "", key: true });
        return [{ from: table, columns: own, to, toColumns }];
    });
    return { tables, relations };
}
