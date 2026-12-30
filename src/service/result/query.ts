import { commands, env, workspace, window } from "vscode";
import { FieldInfo } from "@/common/typeDef";
import { Util } from "@/common/util";
import { homeOf, named, schemasOf, tablesOf } from "@/service/schema";
import { ServiceManager } from "@/service/serviceManager";
import { hasTransactions } from "@/shared/policy";
import { serverOf } from "@/shared/servers";
import { linkOf } from "@/shared/links";
import type { Values } from "@/shared/parameters";
import { countSql, literal, tableIn, wrapByDb, type RowCheck } from "@/shared/sql";
import { WorkState } from "@/common/state";
import { CacheKey, ConfigKey, DatabaseType, MessageType, ModelType } from "../../common/constants";
import { Global } from "../../common/global";
import { Node } from "../../model/interface/node";
import { ColumnNode } from "../../model/other/columnNode";
import { HistoryRecorder } from "../common/historyRecorder";
import { ConnectionManager } from "../connectionManager";
import { connectionOf, guardOf, policyOf } from "../guard";
import { Transactions } from "../transactions";
import { QueryOption, QueryUnit } from "../queryUnit";
import { editInEditor, readCell, writeCell } from "./cellFiles";
import { foreignKeysOf } from "./foreignKeys";
import { DataResponse } from "./queryResponse";
import { ResultMessage, ResultsPanel } from "./resultsPanel";

export interface QueryParam<T> {
    connection: Node;
    type: MessageType;
    res: T;
    queryOption?: QueryOption;
}

/** What the host knows about one tab of the results view. */
interface Session {
    id: string;
    /** Missing in a tab from before a restart, until it is used. */
    node?: Node;
    /** The query as it was written. */
    sql?: string;
    title?: string;
    /** What was typed for its parameters. */
    values?: Values;
    /** Number of the run whose messages are shown. Older ones arrive too late. */
    run: number;
    /** Kept as it is: the next query gets a tab of its own. */
    pinned?: boolean;
    /** For a page that is loaded after the fact. */
    last?: ResultMessage;
    data?: DataResponse;
    saved?: SavedTab;
}

/** A tab as it survives a restart. */
interface SavedTab { id: string; sql: string; title: string; dbType: string; pinned?: boolean; connection: string; database?: string; schema?: string }

type Action = (session: Session, content: any) => unknown;

/** Sends query results to the results view and answers what its page asks for. */
export class QueryPage {

    private static sessions = new Map<string, Session>();
    private static restored = false;
    private static tabs = 0;

    /** Where a query shows its result: the last tab that is not pinned, or a new one. Tabs that were asked for are never taken over. */
    static tabFor(newTab = false): string {
        this.restore();
        const free = newTab ? undefined : [...this.sessions.values()].reverse().find(({ id, pinned }) => !pinned && /^query-\d+$/.test(id) && !this.panel.isUndocked(id));
        return free?.id ?? `${newTab ? "tab" : "query"}-${++this.tabs}`;
    }

    /** Where a plan is shown: next to the results, and in the same place as the last one. */
    static planTab(): string {
        for (let at = 1; ; at++) {
            const id = at == 1 ? "plan" : `plan.${at}`;
            if (!this.sessions.get(id)?.pinned && !this.panel.isUndocked(id)) return id;
        }
    }

    /** The tabs for the results of a script: the first one, and then those next to it, which the next run uses again. */
    static tabsAfter(id: string): () => string {
        let at = 0;
        const name = () => ++at == 1 ? id : `${id}.${at}`;
        return () => {
            let next = name();
            while (next != id && this.sessions.get(next)?.pinned) next = name();
            return next;
        };
    }

    /** False when a run was stopped, a later one took its tab, or the tab was closed. */
    static isCurrent(id: string, run: number) { return this.sessions.get(id)?.run == run; }

    static readonly panel = new ResultsPanel(
        message => QueryPage.receive(message),
        () => { QueryPage.restore(); return [...QueryPage.sessions.values()].flatMap(session => QueryPage.lastOf(session) ?? []); },
        () => [{ type: "STYLE", content: { ...Global.getConfig<object>("result"), countRows: Global.getConfig(ConfigKey.COUNT_ROWS) } }, QueryPage.transactions()]);

    /** The open transactions, and the connection of the one that was just rolled back: what its tabs show is outdated. */
    static transactions = (rolledBack?: string): ResultMessage => ({ type: "TRANSACTIONS", content: { open: Transactions.state(), rolledBack } });

    /** For a page that missed what came before, so with the query as it was written. */
    private static lastOf = ({ last, pinned, sql }: Session): ResultMessage | undefined => last && { ...last, content: { ...last.content, pinned, base: sql } };

    public static async send({ connection, type, res, queryOption = {} }: QueryParam<any>) {
        const id = String(queryOption.viewId ?? this.tabFor()), { run, quiet, background, flipped } = queryOption;
        if (type == MessageType.DATA && !res.readonly) await this.describe(connection, res);

        const known = this.sessions.get(id);
        if (run != null && (known ? run < known.run : type != MessageType.RUN && !background)) return; // outdated, or the tab was closed
        const session: Session = Object.assign(known ?? { id, run: 0 }, { node: connection, run: run ?? known?.run ?? 0, saved: undefined });
        this.sessions.set(id, session);
        if (type == MessageType.RUN || background) Object.assign(session, { sql: res.sql, values: queryOption.values });
        session.data = type == MessageType.DATA ? res : [MessageType.RUN, MessageType.ERROR, MessageType.MESSAGE].includes(type) ? session.data : undefined; // an error leaves the rows on screen
        session.title = res.title ?? res.table;
        session.last = { type, tab: id, content: { ...res, dbType: connection.dbType, title: session.title, place: placeOf(connection), guard: guardOf(connection), quiet, background, flipped } };

        if (!quiet && (type == MessageType.RUN || run == null)) this.panel.reveal(id);
        this.panel.post(session.last);
        if (type != MessageType.RUN && !quiet) this.save();
        if (type == MessageType.DATA && res.table && !res.readonly) {
            const keys = await foreignKeysOf(connection, res);
            if (Object.keys(keys).length && session.data == res) {
                session.last.content.foreignKeys = keys;
                this.post(session, "FOREIGN_KEYS", keys);
            }
        }
    }

    private static async receive({ type, tab, content }: ResultMessage) {
        if (type == "style") return Promise.all(Object.entries(content).map(([name, value]) => Global.updateConfig(`result.${name}`, value ?? undefined)));
        if (type == "panelPosition") return commands.executeCommand(content == "right" ? "workbench.action.positionPanelRight" : "workbench.action.positionPanelBottom");
        if (type == "copy") return Util.copyToBoard(content);
        if (type == "openLink") return linkOf(content) && env.openExternal(content); // as a text: a Uri would write its escapes in another way
        const session = this.sessions.get(tab);
        if (!session) return;
        try {
            if (!session.node && type != "close" && type != "pin") session.node = await nodeOf(session.saved);
            await this.actions[type]?.(session, content);
        } catch (error) {
            this.post(session, MessageType.ERROR, { message: error?.message ?? String(error) });
        }
    }

    private static post(session: Session, type: string, content?: any) {
        this.panel.post({ type, tab: session.id, content });
    }

    private static readonly actions: Record<string, Action> = {
        // with other filters or by a timer it is the same query, so the values stay
        execute: ({ id, node, values }, { sql, quiet, ask }) => QueryUnit.runQuery(sql, node, { viewId: id, quiet, inBox: ask, values: ask ? undefined : values }),
        explain: async ({ id, node }, sql) => (await import("../explain")).explain(sql, node, /^plan\b/.test(id) ? id : undefined),
        definition: async ({ node }, { sql, offset }) => (await import("../tableWindow")).openTableAt(node, sql, offset),
        stop: async session => {
            session.run = QueryUnit.nextRun(); // what still arrives is dropped
            await ConnectionManager.stop(session.node);
            this.post(session, "STOPPED");
        },
        page: async (session, { page, size }) => {
            const { node, data, run } = session, start = Date.now();
            const sql = ServiceManager.getPageService(node.dbType).build(data.sql, page, size);
            const rows = await node.execute<any[]>(sql);
            if (session.run != run || session.data != data) return;
            Object.assign(data, { data: rows, page, pageSize: size });
            Object.assign(session.last.content, { data: rows, page, pageSize: size });
            this.post(session, MessageType.NEXT_PAGE, { sql, rows, page, size, costTime: Date.now() - start });
        },
        count: async (session) => {
            const { node, data } = session;
            const mongo = node.dbType == DatabaseType.MONGO_DB;
            const sql = mongo ? data.sql.replace(/(.+?find\(.*?\))\s*(\.(limit|skip|sort|toArray)\(.*)?;?\s*$/is, "$1").replace(/\.find\(/, ".count(") : countSql(data.sql);
            if (!sql) return;
            // the total is a convenience: an engine that cannot count this query still shows its rows
            const rows: any = await node.execute(sql).catch(() => null);
            const total = Number(Array.isArray(rows) ? Object.values(rows[0] ?? {})[0] : rows);
            if (rows != null && !isNaN(total) && session.data == data) this.post(session, "COUNT", { total, sql });
        },
        complete: async (session, { sql, offset, request }: { sql: string; offset: number; request: number }) => {
            const { suggestionsAt } = await import("@/provider/complete/completionProvider");
            this.post(session, "COMPLETIONS", { request, ...await suggestionsAt(sql, offset, session.node) });
        },
        /** `unseen` is what to show when nobody has confirmed the statements: production always asks. */
        mutate: async (session, { statements, checks = [], unseen }: { statements: string[]; checks?: RowCheck[]; unseen?: object }) => {
            const { node } = session;
            if (unseen && policyOf(node).environment == "production") {
                this.post(session, "DATABASE", { place: placeOf(node), guard: guardOf(node) }); // the page may know it from before
                return this.post(session, "REVIEW", unseen);
            }
            try {
                for (const { sql, expected } of checks) {
                    const [row] = await node.execute<any[]>(sql, undefined, false), found = Number(Object.values(row)[0]);
                    if (found != expected) throw new Error(found < expected ? "Nothing was changed: a row is not there any more as it is shown here. Refresh to see it as it is now."
                        : `Nothing was changed: ${found} rows have these values${expected > 1 ? `, and not ${expected}` : ""}. The table has no primary key that tells them apart.`);
                }
                await HistoryRecorder.run(node, statements, () => this.apply(node, statements));
                this.post(session, "MUTATED", { count: statements.length });
            } catch (error) {
                Transactions.acknowledge(node, error);
                this.post(session, "MUTATE_FAILED", { message: error?.message ?? String(error) });
            }
        },
        begin: ({ node }) => Transactions.begin(node),
        commit: ({ node }) => Transactions.end(node, "commit"),
        rollback: ({ node }) => Transactions.end(node, "rollback"),
        export: async (session, option) => {
            try {
                const { ExportService } = await import("../export/exportService");
                await new ExportService().export({ ...option, node: session.node, data: session.data });
            } finally {
                this.post(session, "EXPORTED");
            }
        },
        importFile: async session => {
            const { readFile } = await import("../import/rowsImport");
            const [file] = await window.showOpenDialog({ title: `Import into ${session.data.table}`, filters: { "Rows": ["csv", "tsv", "txt", "json", "xlsx", "xls"] } }) ?? [];
            if (file) this.post(session, "IMPORT_FILE", await readFile(file.fsPath, true));
        },
        import: async (session, option) => {
            const { importRows, previewImport } = await import("../import/rowsImport");
            const { node, data } = session, { preview, ...content } = option;
            const target = { ...data, dbType: node.dbType, columns: data.columnList, primaryKeys: data.primaryKeyList };
            try {
                if (preview) {
                    this.post(session, "REVIEW", { ...await previewImport({ ...content, target }), title: `Import into ${data.table}`, send: { type: "import", content } });
                    return;
                }
                const count = await importRows({ ...content, target }, (query, statements) => HistoryRecorder.run(node, query, () => this.apply(node, statements)));
                this.post(session, "MUTATED", { count, imported: true });
            } catch (error) {
                this.post(session, "MUTATE_FAILED", { message: error?.message ?? String(error) });
            }
        },
        paste: async session => this.post(session, "PASTE", await env.clipboard.readText()),
        openText: async (_, { text, language }) => window.showTextDocument(await workspace.openTextDocument({ content: text, language })),
        editCell: (session, cell) => editInEditor(cell, value => this.post(session, "CELL", { ...cell, value })),
        loadCell: async (session, cell) => {
            const value = await readCell();
            if (value !== undefined) this.post(session, "CELL", { ...cell, value });
        },
        saveCell: (_, { name, value }) => writeCell(name, value),
        /** Always in a tab of its own, so that neither the row it came from nor another one goes away. */
        related: async ({ node, data }, { column, values }: { column: string; values: unknown[] }) => {
            const { ref, toColumns } = (await foreignKeysOf(node, data))[column];
            return QueryUnit.runQuery(`SELECT * FROM ${ref} WHERE ${toColumns.map((to, i) => `${wrapByDb(to, node.dbType)} = ${literal(values[i], "", node.dbType)}`).join(" AND ")}`, node, { viewId: this.tabFor(true) });
        },
        database: async session => {
            const { DatabasePicker } = await import("@/provider/databasePicker");
            const node = await new DatabasePicker(ServiceManager.instance).sibling(session.node);
            if (!node) return;
            Object.assign(session, { node, data: undefined, last: undefined });
            this.post(session, "DATABASE", { place: placeOf(node), guard: guardOf(node) });
        },
        undock: (session, state) => this.panel.undock(session.id, session.title ?? "Query", state, () => this.lastOf(session)),
        dock: (session, state) => this.panel.dock(session.id, state),
        pageSize: (_, size) => Global.updateConfig(ConfigKey.DEFAULT_LIMIT, size),
        pin: (session, pinned: boolean) => { session.pinned = pinned; this.save(); },
        close: ({ id }) => { this.sessions.delete(id); this.save(); },
    };

    /** All or none, where the server has transactions. */
    private static async apply(node: Node, statements: string[]) {
        if ([DatabaseType.ES, DatabaseType.MONGO_DB].includes(node.dbType)) {
            for (const statement of statements) await node.execute(statement);
        } else {
            await QueryUnit.runBatch(await node.getConnection(), statements);
        }
    }

    private static save() {
        if (!Global.getConfig(ConfigKey.RESTORE_TABS)) return;
        const tabs = [...this.sessions.values()].flatMap(({ id, node, sql, title, pinned, data, saved }): SavedTab[] => {
            if (saved) return [{ ...saved, pinned }];
            if (!sql || /^plan\b/.test(id) || data?.readonly || sql.length > 100_000) return [];
            return [{ id, sql, title: title ?? "Query", pinned, dbType: node.dbType, connection: connectionOf(node).key, database: node.database, schema: node.schema }];
        });
        WorkState.update(CacheKey.RESULT_TABS, tabs.slice(-20));
    }

    /** The tabs of the last time, without their rows: nothing is connected or run until they are used. */
    private static restore() {
        if (this.restored) return;
        this.restored = true;
        if (!Global.getConfig(ConfigKey.RESTORE_TABS)) return;
        for (const saved of WorkState.get<SavedTab[]>(CacheKey.RESULT_TABS, [])) {
            const { id, sql, title, dbType, pinned, schema, database } = saved;
            this.sessions.set(id, { id, sql, title, pinned, run: 0, saved, last: { type: "RESTORED", tab: id, content: { sql, title, dbType, place: schema ?? database, guard: { ...policyOf({ key: saved.connection, dbType } as Node), session: "", connection: "", transactions: false } } } });
            this.tabs = Math.max(this.tabs, Number(/\d+/.exec(id)?.[0] ?? 0));
        }
    }

    /** Adds what the grid needs to know about the table: its columns and primary key. */
    private static async describe(connection: Node, res: DataResponse) {
        const { dbType } = connection;
        res.columnList = [];
        res.primaryKeyList = [];
        if (dbType == DatabaseType.ES) {
            res.table = res.sql.split(" ")[1].split("/")[1];
            res.columnList = (res.fields.length == 1 ? res.fields : res.fields.slice(4)) as any[]; // one field: a count
            if (res.fields.length > 1) res.primaryKeyList = [{ name: "_id" }] as any[];
        } else if (dbType == DatabaseType.MONGO_DB) {
            const [, database, table] = res.sql.match(/db\('(.+?)'\)\.collection\(['"](.+?)['"]\)/) ?? [];
            Object.assign(res, { database, table, columnList: res.fields, primaryKeyList: [{ name: "_id" }] });
        } else {
            await this.describeTable(connection, res);
        }
        const names = new Set(res.fields.map(field => field.name));
        res.byValues = !!res.byValues && !res.primaryKeyList.length;
        if (!res.table || !res.primaryKeyList.every(key => names.has(key.name))) res.primaryKeyList = [];
        res.primaryKey = res.primaryKeyList[0]?.name;
        const pageSize = ServiceManager.getPageService(dbType).getPageSize(res.sql);
        res.pageSize = Math.max(pageSize, res.data?.length ?? 0);
    }

    private static async describeTable(connection: Node, res: DataResponse) {
        const found = tableIn(res.sql);
        if (!found) return;
        const [field] = res.fields as Partial<FieldInfo>[];
        res.table = field?.orgTable || found.name; // mysql tells where a column comes from
        res.database = field?.orgTable ? field.schema || field.db : undefined;
        res.tableRef = found.ref;

        const path = found.ref.replace(/["`[\]]/g, "").split(".");
        const schema = res.database || path.at(-2);
        const owner = schema && schema != connection.schema ? named(await schemasOf(connection).catch(() => []), schema) : connection;
        // the rows are shown without it, they just cannot be edited
        const tableNode = owner && await this.findTable(owner, res.table, found.ref).catch((): undefined => undefined);
        if (!tableNode) return;
        res.table = tableNode.label;
        const columns = (await tableNode.getChildren()).filter((node): node is ColumnNode => !!(node as ColumnNode).column);
        res.columnList = columns.map(({ column }) => column);
        res.byValues = found.count == 1 && tableNode.contextValue == ModelType.TABLE && (hasTransactions(connection.dbType) || serverOf(connection.dbType).family == "sqlite" || connection.dbType == DatabaseType.DUCKDB);
        if (found.count == 1) res.primaryKeyList = columns.filter(node => node.isPrimaryKey).map(({ column }) => column);
        if (!res.fields.length) res.fields = res.columnList as any as FieldInfo[]; // sqlite has no header for no rows
    }

    /** The tree was never opened, or the table is newer than it: then the table list of the schema is read. */
    private static async findTable(owner: Node, name: string, ref: string): Promise<Node | undefined> {
        if (serverOf(owner.dbType).tree == "resources") return undefined;
        const home = await homeOf(owner) ?? owner, find = async (refresh = false) => {
            const tables = await tablesOf(home, refresh);
            return /["`[]/.test(ref) ? tables.find(({ label }) => label == name) : named(tables, serverOf(owner.dbType).family == "postgres" ? name.toLowerCase() : name); // it folds what is not quoted
        };
        return await find() ?? find(true);
    }

}

/** The name of the database a query runs on. */
const placeOf = (node: Node) => node.schema ?? node.database ?? connectionOf(node).label;

/** The database a saved tab belongs to. */
export async function nodeOf({ connection: key, database, schema }: Pick<SavedTab, "connection" | "database" | "schema">): Promise<Node> {
    const connection: any = (await ServiceManager.instance.provider.getConnectionNodes()).find(node => node.key == key);
    if (!connection) throw new Error("The connection of this tab was deleted.");
    const { tree } = serverOf(connection.dbType);
    if (tree == "catalogs" && database) return connection.databaseNode(database, schema);
    return tree == "schemas" && schema ? connection.databaseNode(schema) : connection;
}
