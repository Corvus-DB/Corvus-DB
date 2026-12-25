import { CacheKey, DatabaseType, ModelType } from "@/common/constants";
import { SqlCodeLensProvider } from "@/provider/codelen/sqlCodeLensProvider";
import * as vscode from "vscode";
import { ExtensionContext } from "vscode";
import { FileManager } from "../common/filesManager";
import { GlobalState, WorkState } from "../common/state";
import { Global } from "../common/global";
import { CompletionProvider } from "../provider/complete/completionProvider";
import { SqlFormattingProvider } from "../provider/sqlFormattingProvider";
import { registerTableWindows } from "./tableWindow";
import { TableInfoHoverProvider } from "../provider/tableInfoHoverProvider";
import { DbTreeDataProvider } from "../provider/treeDataProvider";
import { ConnectService } from "./connect/connectService";
import { ConnectionStore } from "./common/connectionStore";
import { DatabaseCache } from "./common/databaseCache";
import { serverOf } from "@/shared/servers";
import { driverOf } from "./drivers";
import { SqlDialect } from "./dialect/sqlDialect";
import { DumpService } from "./dump/dumpService";
import { MysqlImportService } from "./import/mysqlImportService";
import { PostgresqlImortService } from "./import/postgresqlImortService";
import { SqlServerImportService } from "./import/sqlServerImportService";
import { MockRunner } from "./mock/mockRunner";
import { PageService } from "./page/pageService";
import ConnectionProvider from "@/model/ssh/connectionProvider";
import { HighlightCreator } from "@/provider/codelen/highlightCreator";
import { RunMarks } from "@/provider/codelen/runMarks";
import { NameCheck } from "@/provider/nameCheck";
import { SQLSymbolProvide } from "@/provider/sqlSymbolProvide";
import { MysqlDumpService } from "./dump/mysqlDumpService";
import { QueryPage } from "./result/query";
import { ResultsPanel } from "./result/resultsPanel";
import { Node } from "@/model/interface/node";
import { services } from "@/model/interface/services";
import { NodeUtil } from "@/model/nodeUtil";
import { ConnectionManager } from "./connectionManager";
import { QueryUnit } from "./queryUnit";
import { Transactions } from "./transactions";
import * as guard from "./guard";
import { connectionOf } from "./guard";
import { putInGroup } from "@/provider/treeActions";

/** The type VS Code gives to what is dragged in our tree. */
const DRAGGED = "application/vnd.code.tree.corvusdb.connections";

/** NoSQL connections had a list of their own: puts them in the common one, in the order they were made. */
export function mergeOldConnections(state: typeof GlobalState | typeof WorkState) {
    const old = state.get<Record<string, Node>>(CacheKey.OLD_NOSQL_CONNECTIONS);
    if (!old) return;
    const all = Object.entries(state.get<Record<string, Node>>(CacheKey.CONNECTIONS, {}));
    const taken = new Set(all.map(([key]) => key));
    for (const [key, node] of Object.entries(old)) {
        const free = taken.has(key) ? `${key}-nosql` : key;
        all.push([free, { ...node, key: free } as Node]);
    }
    all.sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
    state.update(CacheKey.CONNECTIONS, Object.fromEntries(all));
    state.update(CacheKey.OLD_NOSQL_CONNECTIONS, undefined);
}

export class ServiceManager {

    public static instance: ServiceManager;
    public connectService = new ConnectService();
    public mockRunner: MockRunner;
    public provider: DbTreeDataProvider;
    public codeLenProvider: SqlCodeLensProvider;
    private tree: vscode.TreeView<Node>;
    private isInit = false;

    constructor(private readonly context: ExtensionContext) {
        // not at the top level: some of these classes are not loaded yet when this module is
        Object.assign(services, { NodeUtil, DbTreeDataProvider, ConnectionManager, QueryUnit, ServiceManager, guard, ConnectionStore });
        Global.context = context;
        this.mockRunner = new MockRunner();
        DatabaseCache.initCache();
        for (const state of [GlobalState, WorkState]) mergeOldConnections(state);
        FileManager.init(context)
        ConnectionStore.start().catch(error => console.error(error))
        new ConnectionProvider();
    }

    public init(): vscode.Disposable[] {
        if (this.isInit) { return [] }
        const codeLenProvider = new SqlCodeLensProvider();
        this.codeLenProvider = codeLenProvider;
        const res: vscode.Disposable[] = [
            new HighlightCreator(),
            new RunMarks(),
            ...new NameCheck().subscriptions,
            vscode.languages.registerDocumentRangeFormattingEditProvider('sql', new SqlFormattingProvider()),
            vscode.languages.registerCodeLensProvider('sql', codeLenProvider),
            vscode.languages.registerDocumentSymbolProvider('sql', new SQLSymbolProvide()),
            ...registerTableWindows(),
            vscode.languages.registerHoverProvider('sql', new TableInfoHoverProvider()),
            vscode.languages.registerCompletionItemProvider('sql', new CompletionProvider(), ' ', '.', ">", "<", "=", "(")
        ]

        this.createTree();
        res.push(this.tree, vscode.window.registerFileDecorationProvider(DbTreeDataProvider.marks), vscode.window.registerWebviewViewProvider(ResultsPanel.viewId, QueryPage.panel, { webviewOptions: { retainContextWhenHidden: true } }),
            vscode.workspace.onDidChangeConfiguration(change => { if (["corvusDB.result", "corvusDB.countRows"].some(name => change.affectsConfiguration(name))) QueryPage.panel.broadcast(); }),
            Transactions.onDidChange(({ rolledBack }) => QueryPage.panel.broadcast([QueryPage.transactions(rolledBack)])));
        ServiceManager.instance = this;
        this.isInit = true
        return res
    }


    private createTree() {
        this.provider = new DbTreeDataProvider(this.context);
        this.tree = vscode.window.createTreeView("corvusDB.connections", {
            treeDataProvider: this.provider,
            dragAndDropController: {
                dragMimeTypes: [], dropMimeTypes: [DRAGGED],
                handleDrag: ([node], data) => { if (connectionOf(node) == node) data.set(DRAGGED, new vscode.DataTransferItem(node)); },
                handleDrop: async (target, data) => {
                    const node = data.get(DRAGGED)?.value as Node, over = target && (target.contextValue == ModelType.FAVORITES || target.contextValue == ModelType.CONNECTION_GROUP ? target : connectionOf(target));
                    if (!node || over?.key == node.key && node.key) return;
                    const toFavorites = over?.contextValue == ModelType.FAVORITES || !!over?.favorite;
                    await putInGroup(node, toFavorites ? node.group ?? "" : over?.contextValue == ModelType.CONNECTION_GROUP ? over.label : over?.group ?? "", toFavorites);
                },
            },
        });
        this.tree.onDidCollapseElement(({ element }) => DatabaseCache.storeElementState(element, vscode.TreeItemCollapsibleState.Collapsed));
        this.tree.onDidExpandElement(({ element }) => DatabaseCache.storeElementState(element, vscode.TreeItemCollapsibleState.Expanded));
    }

    /** Shows a node in the tree and unfolds it. */
    public async reveal(node: Node) {
        await this.tree.reveal(node, { focus: true, expand: true });
    }

    public static getDumpService(dbType: DatabaseType): DumpService {
        return serverOf(dbType).family == "mysql" ? new MysqlDumpService() : new DumpService()
    }

    public static getImportService(dbType: DatabaseType) {
        switch (serverOf(dbType).family) {
            case "mssql": return new SqlServerImportService();
            case "postgres": return new PostgresqlImortService();
            default: return new MysqlImportService();
        }
    }

    public static getDialect(dbType: DatabaseType): SqlDialect {
        return new (driverOf(dbType).dialect)();
    }

    public static getPageService(databaseType: DatabaseType): PageService {
        return new (driverOf(databaseType).page)();
    }

}
