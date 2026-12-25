import { commands, languages, LocationLink, Range, Uri, window, workspace, type CancellationToken, type CustomDocument, type CustomReadonlyEditorProvider, type DefinitionProvider, type Disposable, type Position, type TextDocument, type TextDocumentContentProvider, type WebviewPanel } from "vscode";
import { ModelType } from "@/common/constants";
import { Util } from "@/common/util";
import { ViewManager } from "@/common/viewManager";
import type { Node } from "@/model/interface/node";
import type { TableNode } from "@/model/main/tableNode";
import { abilitiesOf, changesOf, typesOf, type Definition } from "@/shared/definition";
import { tableAt } from "@/shared/scope";
import { serverOf } from "@/shared/servers";
import { isSql } from "@/shared/sql";
import { commitsByItself } from "@/shared/writes";
import { HistoryRecorder } from "./common/historyRecorder";
import { ConnectionManager } from "./connectionManager";
import { connectionOf, labelOf, policyOf } from "./guard";
import { QueryUnit } from "./queryUnit";
import { forgetForeignKeys } from "./result/foreignKeys";
import { nodeOf } from "./result/query";
import { columnsOf, findTable, homeOf, ownerOf, tablesOf } from "./schema";
import { Transactions } from "./transactions";

const SCHEME = "corvusdb-table", VIEW = "corvusDB.table";
interface Address { connection: string; database?: string; schema?: string; table: string }

const addressOf = (uri: Uri): Address => JSON.parse(uri.query);
/** The name is the title of the tab. */
const uriOf = (owner: Node, table: string, schema = owner.schema) => Uri.from({ scheme: SCHEME, path: `/${table.replaceAll("/", "∕")}`, query: JSON.stringify({ connection: connectionOf(owner).key, database: owner.database, schema, table } satisfies Address) });
async function tableOf(uri: Uri): Promise<TableNode> {
    const { table, ...place } = addressOf(uri), owner = await nodeOf(place), home = await homeOf(owner) ?? owner;
    let node = await findTable(home, [table]);
    if (!node) { await tablesOf(home, true); node = await findTable(home, [table]); }
    if (!node) throw new Error(`There is no table ${table} in ${home.label}.`);
    return node as TableNode;
}
const definitionOf = async (node: Node) => (await import("./definition")).definitionOf(node);

/** Tables that were asked for. Others are there because VS Code opened its tabs of the last time, and wait until they are looked at. */
const wanted = new Set<string>();

export async function openTableWindow(node: Node) {
    const uri = uriOf(ownerOf(node) ?? node, node.label);
    wanted.add(uri.toString());
    await commands.executeCommand("vscode.openWith", uri, VIEW, { preview: false });
}

/** Opens the table at a place in a query. */
export async function openTableAt(node: Node, sql: string, offset: number) {
    const found = isSql(node.dbType) && tableAt(sql, offset, node.dbType), home = found && await homeOf(node), table = home && await findTable(home, found.path);
    if (table) await openTableWindow(table);
}

/** Cmd or Ctrl and a click on the name of a table: its definition is a window where it can be changed. */
class TableWindows implements DefinitionProvider, TextDocumentContentProvider, CustomReadonlyEditorProvider {

    async provideDefinition(document: TextDocument, position: Position): Promise<LocationLink[] | undefined> {
        const node = ConnectionManager.tryGetConnection();
        if (!node || !isSql(node.dbType)) return undefined;
        const found = tableAt(document.getText(), document.offsetAt(position), node.dbType);
        if (!found) return undefined;
        // this is also asked when the pointer only passes by: that opens no connection
        let target: Uri | undefined;
        if (ConnectionManager.isOpen(node)) {
            const home = await homeOf(node), table = home && await findTable(home, found.path);
            if (table) target = uriOf(ownerOf(table) ?? table, table.label);
        } else if (found.sure && ownerOf(node)) target = uriOf(ownerOf(node), found.path.at(-1)!, found.path.at(-2) ?? ownerOf(node).schema);
        if (!target) return undefined;
        wanted.add(target.toString());
        const start = new Range(0, 0, 0, 0);
        return [{ originSelectionRange: new Range(document.positionAt(found.from), document.positionAt(found.to)), targetUri: target, targetRange: start }];
    }

    /** What is shown at the pointer, while the key is down. */
    async provideTextDocumentContent(uri: Uri): Promise<string> {
        const { table, ...place } = addressOf(uri);
        try { return ConnectionManager.isOpen(await nodeOf(place)) ? (await definitionOf(await tableOf(uri))).ddl : `-- ${table}: click to open it`; } catch (error) { return `-- ${error.message}`; }
    }

    openCustomDocument(uri: Uri): CustomDocument { return { uri, dispose() { wanted.delete(uri.toString()); } }; }

    resolveCustomEditor({ uri }: CustomDocument, panel: WebviewPanel, _: CancellationToken) {
        let node: TableNode, source: Awaited<ReturnType<typeof definitionOf>>, reviewed: string[] = [], renamedTo = "";
        ViewManager.attach(panel, handler => {
            const read = async () => {
                node = await tableOf(uri);
                source = await definitionOf(node);
            };
            const show = async () => {
                await read();
                const { dbType } = node, isView = node.contextValue != ModelType.TABLE, { environment, readOnly } = policyOf(node);
                const ddl = isView ? await node.execute<any[]>(node.dialect.showViewSource(node.schema, node.label), undefined, false).then(([row]) => String(row?.["Create View"] ?? source.ddl), () => source.ddl) : source.ddl;
                handler.emit("design-data", {
                    definition: source.definition, ddl, dbType, types: typesOf(dbType), abilities: abilitiesOf(dbType), locked: isView ? "This is a view. Its columns come from its query." : readOnly ? "This connection is read-only." : undefined,
                    place: [connectionOf(node).label, serverOf(dbType).tree != "tables" && ownerOf(node)?.label].filter(Boolean).join(" › "), environment, label: labelOf(environment),
                    tables: (await tablesOf(ownerOf(node) ?? node.parent)).filter(({ contextValue }) => contextValue == ModelType.TABLE).map(({ label }) => label),
                });
            };
            handler.on("init", () => handler.emit("route", "design"))
                .on("route-design", async () => {
                    const { table, ...place } = addressOf(uri);
                    if (!wanted.has(uri.toString()) && !ConnectionManager.isOpen(await nodeOf(place))) handler.emit("asleep", table); else await show();
                })
                .on("refresh", show)
                .on("columnsOf", async ({ table, schema }: { table: string; schema?: string }) => {
                    const home = ownerOf(node) ?? node.parent, found = await findTable(home, schema ? [schema, table] : [table]), columns = found ? await columnsOf(found) : [];
                    handler.emit("columns", { table: schema ? `${schema}.${table}` : table, names: columns.map(({ column }) => column.name), keys: columns.filter(({ isPrimaryKey }) => isPrimaryKey).map(({ column }) => column.name) });
                })
                .on("review", (draft: Definition) => {
                    try {
                        renamedTo = draft.name;
                        reviewed = changesOf(source.definition, draft, node.dbType, { triggers: source.triggers, addColumn: serverOf(node.dbType).family == "other" ? node.dialect.addColumn(node.wrap(node.label)) : undefined });
                        handler.emit("review", { statements: reviewed });
                    } catch (error) { handler.emit("problem", error.message); }
                })
                .on("apply", async () => {
                    const statements = reviewed; // exactly what was shown
                    try {
                        if (Transactions.isOpen(node) && statements.some(sql => commitsByItself(sql, node.dbType))) throw new Error("There is an open transaction on this connection, and this would commit it. Commit or roll it back first.");
                        await HistoryRecorder.run(node, statements, async () => QueryUnit.runBatch(await node.getConnection(), statements));
                    } catch (error) {
                        Transactions.acknowledge(node, error);
                        await read().catch(() => { }); // some of it may have gone through: the next try is compared with what is there now
                        handler.emit("failed", error?.message ?? String(error));
                        return;
                    }
                    forgetForeignKeys();
                    const { parent } = node, old = node.label, names = (await parent.getChildren(true)).map(({ label }) => label);
                    node.provider?.reload(parent);
                    if (!names.includes(old)) { // it has another name now, and so another window
                        const renamed = await findTable(ownerOf(parent) ?? parent, [renamedTo]);
                        if (renamed) await openTableWindow(renamed);
                        panel.dispose();
                        return;
                    }
                    await node.getChildren(true);
                    await show();
                    handler.emit("applied");
                })
                .on("rows", () => node.openTable())
                .on("copy", (text: string) => Util.copyToBoard(text))
                .on("openText", async (content: string) => window.showTextDocument(await workspace.openTextDocument({ content, language: "sql" })));
        });
    }
}

export function registerTableWindows(): Disposable[] {
    const windows = new TableWindows();
    return [languages.registerDefinitionProvider("sql", windows), workspace.registerTextDocumentContentProvider(SCHEME, windows), window.registerCustomEditorProvider(VIEW, windows, { webviewOptions: { retainContextWhenHidden: true } })];
}
