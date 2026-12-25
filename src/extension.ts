"use strict";

import { dirname } from "path";
import * as vscode from "vscode";
import { CodeCommand, ModelType } from "./common/constants";
import { ConnectionNode } from "./model/database/connectionNode";
import type { Origin } from "./provider/codelen/runMarks";
import { SchemaNode } from "./model/database/schemaNode";
import { UserGroup } from "./model/database/userGroup";
import { CopyAble } from "./model/interface/copyAble";
import { FunctionNode } from "./model/main/function";
import { FunctionGroup } from "./model/main/functionGroup";
import { ProcedureNode } from "./model/main/procedure";
import { ProcedureGroup } from "./model/main/procedureGroup";
import { TableGroup } from "./model/main/tableGroup";
import { TableNode } from "./model/main/tableNode";
import { TriggerNode } from "./model/main/trigger";
import { TriggerGroup } from "./model/main/triggerGroup";
import { ViewGroup } from "./model/main/viewGroup";
import { ViewNode } from "./model/main/viewNode";
import { ColumnNode } from "./model/other/columnNode";
import { chooseFilesFolder } from "./common/filesFolder";
import { Console } from "./common/Console";
// Don't change last order, it will occur circular reference
import { ServiceManager } from "./service/serviceManager";
import { QueryUnit } from "./service/queryUnit";
import { ConnectionManager } from "./service/connectionManager";
import { QueryNode } from "./model/query/queryNode";
import { Node } from "./model/interface/node";
import { DbTreeDataProvider } from "./provider/treeDataProvider";
import { UserNode } from "./model/database/userNode";
import { EsConnectionNode } from "./model/es/model/esConnectionNode";
import { ESIndexNode } from "./model/es/model/esIndexNode";
import { activeEs } from "./model/es/provider/main";
import { RedisConnectionNode } from "./model/redis/redisConnectionNode";
import KeyNode from "./model/redis/keyNode";
import { DiffService } from "./service/diff/diffService";
import { DatabaseCache } from "./service/common/databaseCache";
import { FileNode } from "./model/ssh/fileNode";
import { SSHConnectionNode } from "./model/ssh/sshConnectionNode";
import { FTPFileNode } from "./model/ftp/ftpFileNode";
import type { ResourceNode } from "./model/resource/resourceNode";
import { ConnectService } from "./service/connect/connectService";
import { HistoryRecorder } from "@/service/common/historyRecorder";
import { forgetForeignKeys } from "./service/result/foreignKeys";
import { Cancelled, mayChange } from "./service/guard";
import { Transactions } from "./service/transactions";
import { DatabasePicker } from "./provider/databasePicker";
import { DatabaseFiles } from "./provider/databaseFiles";
import type { ObjectGroup, ObjectNode } from "./model/main/schemaObject";
import { Notebooks } from "./provider/notebooks";
import * as tree from "./provider/treeActions";

export function activate(context: vscode.ExtensionContext) {

    const serviceManager = new ServiceManager(context)
    const picker = new DatabasePicker(serviceManager), files = new DatabaseFiles(serviceManager)

    activeEs(context)

    ConnectionNode.init()
    context.subscriptions.push(...serviceManager.init())
    const notebooks = new Notebooks(picker) // looks for the connection of the one that is open
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(detectActive),
        ConnectService.listenConfig(),
        vscode.window.registerCustomEditorProvider(DatabaseFiles.view, files),
        ...aiTools(),
        ...notebooks.subscriptions,
        ...initCommand({
            // util
            [CodeCommand.Refresh]: async (node: Node) => {
                if (node) {
                    await node.getChildren(true)
                } else {
                    DatabaseCache.clearCache()
                    forgetForeignKeys()
                }
                DbTreeDataProvider.refresh(node)
            },
            "corvusDB.history.open": () => HistoryRecorder.show(),
            "corvusDB.setting.open": openTools,
            "corvusDB.tools.open": openTools,
            "corvusDB.server.info": async (node: ConnectionNode) => (await import("./service/status")).showStatus(node),
            "corvusDB.name.copy": (copyAble: CopyAble) => {
                copyAble.copyName();
            },
            // connection
            "corvusDB.connection.add": (node?: Node) => serviceManager.connectService.openConnect(serviceManager.provider, undefined, node?.contextValue == ModelType.CONNECTION_GROUP ? node.label : undefined),
            "corvusDB.connection.duplicate": (node: Node) => tree.duplicate(node, serviceManager),
            "corvusDB.connection.group": tree.moveToGroup,
            "corvusDB.group.rename": tree.renameGroup,
            "corvusDB.group.remove": tree.ungroup,
            "corvusDB.favorite": tree.toggleFavorite,
            "corvusDB.tree.filter": tree.filter,
            "corvusDB.db.hide": tree.hide,
            "corvusDB.connection.edit": (connectionNode: ConnectionNode) => {
                serviceManager.connectService.openConnect(connectionNode.provider, connectionNode)
            },
            "corvusDB.connection.config": () => {
                serviceManager.connectService.openConfig()
            },
            "corvusDB.connection.open": async (connectionNode: ConnectionNode) => {
                await connectionNode.provider.openConnection(connectionNode)
                await connectionNode.provider.getConnectionNodes();
                detectActive(); // the file in front may be one of its
            },
            "corvusDB.connection.disable": (connectionNode: ConnectionNode) => {
                connectionNode.provider.disableConnection(connectionNode)
            },
            "corvusDB.connection.delete": (connectionNode: ConnectionNode) => {
                connectionNode.deleteConnection(context);
            },
            "corvusDB.host.copy": (connectionNode: ConnectionNode) => {
                connectionNode.copyName();
            },
            // externel data
            "corvusDB.struct.diff": () => {
                new DiffService().startDiff(serviceManager.provider);
            },
            "corvusDB.data.export": (node: SchemaNode | TableNode) => {
                ServiceManager.getDumpService(node.dbType).dump(node, true)
            },
            "corvusDB.struct.export": (node: SchemaNode | TableNode) => {
                ServiceManager.getDumpService(node.dbType).dump(node, false)
            },
            "corvusDB.document.generate": (node: SchemaNode | TableNode) => {
                ServiceManager.getDumpService(node.dbType).generateDocument(node)
            },
            "corvusDB.data.import": (node: SchemaNode | ConnectionNode) => {
                const importService=ServiceManager.getImportService(node.dbType);
                vscode.window.showOpenDialog({ filters: importService.filter(), canSelectMany: false, openLabel: "Select sql file to import", canSelectFiles: true, canSelectFolders: false }).then(async (filePath) => {
                    if (filePath && await mayChange(node, [], { about: `Import ${filePath[0].fsPath}` })) {
                        importService.importSql(filePath[0].fsPath, node)
                        HistoryRecorder.record(node, `-- import ${filePath[0].fsPath}`, "started")
                    }
                });
            },
            "corvusDB.diagram.open": async (node?: Node) => (await import("./service/diagram")).openDiagram(node),
            // ssh
            'corvusDB.ssh.folder.new': (parentNode: SSHConnectionNode) => parentNode.newFolder(),
            'corvusDB.ssh.file.new': (parentNode: SSHConnectionNode) => parentNode.newFile(),
            'corvusDB.ssh.host.copy': (parentNode: SSHConnectionNode) => parentNode.copyIP(),
            'corvusDB.ssh.forward.port': (parentNode: SSHConnectionNode) => parentNode.fowardPort(),
            'corvusDB.ssh.file.upload': (parentNode: SSHConnectionNode) => parentNode.upload(),
            'corvusDB.ssh.folder.open': (parentNode: SSHConnectionNode) => parentNode.openInTeriminal(),
            'corvusDB.ssh.path.copy': (node: Node) => node.copyName(),
            'corvusDB.ssh.socks.port': (parentNode: SSHConnectionNode) => parentNode.startSocksProxy(),
            'corvusDB.ssh.file.delete': (fileNode: FileNode | SSHConnectionNode) => fileNode.delete(),
            'corvusDB.ssh.file.open': (fileNode: FileNode | FTPFileNode) => fileNode.open(),
            'corvusDB.ssh.file.download': (fileNode: FileNode) => fileNode.download(),
            // database
            "corvusDB.db.active": () => Notebooks.active() ? notebooks.choose() : picker.activate(),
            "corvusDB.results.flip": async () => (await import("./service/result/query")).QueryPage.panel.flip(),
            "corvusDB.database.open": () => picker.open(),
            "corvusDB.table.open": () => picker.openTable(),
            "corvusDB.query.new": () => picker.newQuery(),
            "corvusDB.db.truncate": (databaseNode: SchemaNode) => {
                databaseNode.truncateDb();
            },
            "corvusDB.database.add": (connectionNode: ConnectionNode) => {
                connectionNode.createDatabase();
            },
            "corvusDB.db.drop": (databaseNode: SchemaNode) => {
                databaseNode.dropDatatabase();
            },
            // mock
            "corvusDB.mock.table": (tableNode: TableNode) => {
                serviceManager.mockRunner.create(tableNode)
            },
            "corvusDB.mock.run": () => {
                serviceManager.mockRunner.runMock()
            },
            // user node
            "corvusDB.change.user": (userNode: UserNode) => {
                userNode.changePasswordTemplate();
            },
            "corvusDB.user.grant": (userNode: UserNode) => {
                userNode.grandTemplate();
            },
            "corvusDB.user.sql": (userNode: UserNode) => {
                userNode.selectSqlTemplate();
            },
            "corvusDB.transaction.begin": async () => Transactions.begin(await picker.active()),
            "corvusDB.transaction.commit": () => Transactions.finish("commit"),
            "corvusDB.transaction.rollback": () => Transactions.finish("rollback"),
            "corvusDB.transaction.finish": () => Transactions.finish(),
            // query node
            "corvusDB.runQuery": async (sql:string) => {
                if (typeof sql != 'string') { sql = null; }
                QueryUnit.runQuery(sql, await picker.active());
            },
            "corvusDB.runAllQuery": async () => {
                QueryUnit.runQuery(null, await picker.active(), { runAll: true });
            },
            "corvusDB.runRaw": async () => QueryUnit.runQuery(null, await picker.active(), { raw: true, runAll: !!vscode.window.activeTextEditor?.selection.isEmpty }),
            "corvusDB.explain": async () => {
                const { explain } = await import("./service/explain");
                return explain(QueryUnit.inEditor("", false)?.sql ?? "", await picker.active());
            },
            "corvusDB.runQueryInNewTab": async () => QueryUnit.runQuery(null, await picker.active(), { newTab: true }),
            "corvusDB.query.switch": async (databaseOrConnectionNode: SchemaNode | ConnectionNode | EsConnectionNode | ESIndexNode) => {
                if (databaseOrConnectionNode) {
                    await databaseOrConnectionNode.newQuery();
                } else {
                    vscode.workspace.openTextDocument({ language: 'sql' }).then(async (doc) => {
                        vscode.window.showTextDocument(doc)
                    });
                }
            },
            "corvusDB.query.run": (queryNode: QueryNode) => {
                return queryNode.run()
            },
            "corvusDB.query.open": (queryNode: QueryNode) => {
                return queryNode.open()
            },
            "corvusDB.query.add": (node?: Node) => picker.addQuery(node),
            "corvusDB.query.delete": (queryNode: QueryNode) => queryNode.delete(),
            "corvusDB.query.rename": (queryNode: QueryNode) => {
                return queryNode.rename()
            },
            // servers without tables
            "corvusDB.resource.open": (node: ResourceNode) => node.open(),
            "corvusDB.resource.actions": (node: ResourceNode) => node.showActions(),
            ...Object.fromEntries((["up", "down"] as const).map(what => [`corvusDB.compose.${what}`, async (uri: vscode.Uri) => {
                const [{ composeCommand }, { runCommand }] = await Promise.all([import("./service/compose"), import("./model/resource/resourceNode")]);
                await runCommand({ kind: "command", name: `Compose ${what}`, cwd: dirname(uri.fsPath), ...await composeCommand(["-f", uri.fsPath, what, ...what == "up" ? ["-d"] : []]) });
            }])),
            // redis
            "corvusDB.redis.connection.status": (connectionNode: RedisConnectionNode) => connectionNode.showStatus(),
            "corvusDB.connection.terminal": (node: Node) => node.openTerminal(),
            "corvusDB.redis.key.detail": (keyNode: KeyNode) => keyNode.detail(),
            "corvusDB.redis.key.del": (keyNode: KeyNode) => keyNode.delete(),
            // table node
            "corvusDB.show.esIndex": (indexNode: ESIndexNode) => {
                indexNode.viewData()
            },
            "corvusDB.table.copy": async (node: TableNode) => (await import("./service/copyTable")).copyTable(node),
            "corvusDB.dump": async (node: Node) => (await import("./service/backup/backup")).dump(node),
            "corvusDB.restore": async (node: Node) => (await import("./service/backup/backup")).restore(node),
            "corvusDB.es.create": async (group: Node) => (await import("./service/backup/backup")).createEs(group),
            "corvusDB.es.delete": async (node: Node) => (await import("./service/backup/backup")).deleteEs(node),
            "corvusDB.files.folder": () => chooseFilesFolder(),
            "corvusDB.notebook.new": (node?: Node) => notebooks.create(node instanceof Node ? node : undefined),
            "corvusDB.notebook.database": () => notebooks.choose(),
            "corvusDB.search": (node?: Node) => picker.search(node),
            "corvusDB.file.open": async (uri: vscode.Uri) => { if (!await files.open(uri)) vscode.window.showWarningMessage("This is not a SQLite or DuckDB database, and not a Parquet file."); },
            "corvusDB.object.show": (node: ObjectNode) => node.showSource(),
            "corvusDB.object.drop": (node: ObjectNode) => node.drop(),
            "corvusDB.object.template": (group: ObjectGroup) => group.createTemplate(),
            "corvusDB.table.truncate": (tableNode: TableNode) => {
                tableNode.truncateTable();
            },
            "corvusDB.table.drop": (tableNode: TableNode) => {
                tableNode.dropTable();
            },
            "corvusDB.table.source": (tableNode: TableNode) => {
                if (tableNode) { tableNode.showSource(); }
            },
            "corvusDB.view.source": (tableNode: TableNode) => {
                if (tableNode) { tableNode.showSource(); }
            },
            "corvusDB.table.show": (tableNode: TableNode) => {
                if (tableNode) { tableNode.openInNew(); }
            },
            // column node
            "corvusDB.column.up": (columnNode: ColumnNode) => {
                columnNode.moveUp();
            },
            "corvusDB.column.down": (columnNode: ColumnNode) => {
                columnNode.moveDown();
            },
            "corvusDB.column.add": (tableNode: TableNode) => {
                tableNode.addColumnTemplate();
            },
            "corvusDB.column.update": (columnNode: ColumnNode) => {
                columnNode.updateColumnTemplate();
            },
            "corvusDB.column.drop": (columnNode: ColumnNode) => {
                columnNode.dropColumnTemplate();
            },
            // template
            "corvusDB.table.find": (tableNode: TableNode) => {
                tableNode.openTable();
            },
            "corvusDB.codeLens.analyze": async (sql: string) => (await import("./service/explain")).explain(sql, await picker.active()),
            "corvusDB.codeLens.run": async (sql: string, origin?: Origin) => {
                QueryUnit.runQuery(sql, await picker.active(), { origin })
            },
            "corvusDB.table.design": (tableNode: TableNode) => {
                tableNode.designTable();
            },
            // show source
            "corvusDB.show.procedure": (procedureNode: ProcedureNode) => {
                procedureNode.showSource();
            },
            "corvusDB.show.function": (functionNode: FunctionNode) => {
                functionNode.showSource();
            },
            "corvusDB.show.trigger": (triggerNode: TriggerNode) => {
                triggerNode.showSource();
            },
            // create template
            "corvusDB.template.sql": (tableNode: TableNode) => {
                tableNode.selectSqlTemplate();
            },
            "corvusDB.template.table": (tableGroup: TableGroup) => {
                tableGroup.createTemplate();
            },
            "corvusDB.template.procedure": (procedureGroup: ProcedureGroup) => {
                procedureGroup.createTemplate();
            },
            "corvusDB.template.view": (viewGroup: ViewGroup) => {
                viewGroup.createTemplate();
            },
            "corvusDB.template.trigger": (triggerGroup: TriggerGroup) => {
                triggerGroup.createTemplate();
            },
            "corvusDB.template.function": (functionGroup: FunctionGroup) => {
                functionGroup.createTemplate();
            },
            "corvusDB.template.user": (userGroup: UserGroup) => {
                userGroup.createTemplate();
            },
            // drop template
            "corvusDB.delete.user": (userNode: UserNode) => {
                userNode.drop();
            },
            "corvusDB.delete.view": (viewNode: ViewNode) => {
                viewNode.drop();
            },
            "corvusDB.delete.procedure": (procedureNode: ProcedureNode) => {
                procedureNode.drop();
            },
            "corvusDB.delete.function": (functionNode: FunctionNode) => {
                functionNode.drop();
            },
            "corvusDB.delete.trigger": (triggerNode: TriggerNode) => {
                triggerNode.drop();
            },
        }),
    );

}

/** Settings and tools, loaded on first use. */
const openTools = async () => (await import("./service/tools/toolsPage")).openTools();

export function deactivate() {
}

function detectActive(): void {
    const fileNode = ConnectionManager.getByActiveFile();
    if (fileNode) {
        ConnectionManager.changeActive(fileNode);
    }
}

/** For the AI models in VS Code. Older versions do not have this, and then nothing is offered. */
function aiTools(): vscode.Disposable[] {
    const { lm, LanguageModelToolResult: Result, LanguageModelTextPart: Text } = vscode as any; // newer than the oldest VS Code this runs on
    if (!lm?.registerTool) return [];
    return ["corvusDB_list_databases", "corvusDB_list_tables", "corvusDB_run_query"].map(name => lm.registerTool(name, {
        prepareInvocation: async ({ input }: any) => (await import("./service/aiTools")).prepare(name, input),
        invoke: async ({ input }: any, token: any) => new Result([new Text(await (await import("./service/aiTools")).invoke(name, input, token))]),
    }));
}

function commandWrapper(commandDefinition: any, command: string): (...args: any[]) => any {
    return (...args: any[]) => {
        return Promise.resolve().then(() => commandDefinition[command](...args)).catch(err => {
            if (err instanceof Cancelled) return;
            // a part that is loaded when it is first used, and a rebuild or an update has replaced since
            if (err?.code == "MODULE_NOT_FOUND" && /'\.\/[^']+\.js'/.test(err.message)) return vscode.window.showWarningMessage("The extension was updated while this window was open. Reload the window to go on.", "Reload Window")
                .then(answer => answer && vscode.commands.executeCommand("workbench.action.reloadWindow"));
            Console.log(err);
            // VS Code gives no node for a row that is just being loaded again
            if (err instanceof TypeError && args.length && args[0] == null) return vscode.window.showWarningMessage("The connections were being loaded. Try again.");
            vscode.window.showErrorMessage(err?.message ?? String(err));
        });
    };
}

function initCommand(commandDefinition: any): vscode.Disposable[] {

    const dispose = []

    for (const command in commandDefinition) {
        if (commandDefinition.hasOwnProperty(command)) {
            dispose.push(vscode.commands.registerCommand(command, commandWrapper(commandDefinition, command)))
        }
    }

    return dispose;
}


// refrences
// - when : https://code.visualstudio.com/docs/getstarted/keybindings#_when-clause-contexts