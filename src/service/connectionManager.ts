import * as path from "path";
import * as vscode from "vscode";
import { Global } from "../common/global";
import type { ConnectionNode } from "../model/database/connectionNode";
import { Node } from "../model/interface/node";
import { QueryUnit } from "./queryUnit";
import { SSHConfig } from "../model/interface/sshConfig";
import { DatabaseCache } from "./common/databaseCache";
import { NodeUtil } from "../model/nodeUtil";
import { SSHTunnelService } from "./tunnel/sshTunnelService";
import { DbTreeDataProvider } from "../provider/treeDataProvider";
import { IConnection } from "./connect/connection";
import { driverOf } from "./drivers";
import { Console } from "@/common/Console";
import { ownerIdOf } from "@/common/filesFolder";
import { FileManager } from "@/common/filesManager";
import { protect, readOnlySession } from "./guard";
import { Transactions } from "./transactions";
import { isSql } from "@/shared/sql";
import { DatabaseType } from "@/shared/servers";

interface ConnectionWrapper {
    connection: IConnection;
    ssh: SSHConfig;
    /** When it was last used, and how much is running on it. */
    used: number;
    busy: number;
    node: Node;
    schema?: string
}

export interface GetRequest {
    sessionId?: string;
}

/** Those with a session that a server counts. */
const closesIdle = ({ dbType }: Node) => isSql(dbType) && ![DatabaseType.SQLITE, DatabaseType.DUCKDB, DatabaseType.JDBC].includes(dbType) || dbType == DatabaseType.MONGO_DB;

export class ConnectionManager {

    public static activeNode: Node;
    private static alivedConnection: { [key: string]: ConnectionWrapper } = {};
    private static opening = new Map<string, Promise<ConnectionWrapper>>();
    private static tunnelService = new SSHTunnelService();

    public static tryGetConnection(): Node {

        return this.getByActiveFile() || this.activeNode;
    }

    public static getActiveConnectByKey(key: string): ConnectionWrapper {
        return this.alivedConnection[key]
    }

    /** Ends a connection and those to its databases. `id` is the key of the connection, or the id of its node. */
    public static removeConnection(id: string) {
        const belongs = (key?: string) => key == id || key?.startsWith(`${id}@`);
        Transactions.closed(belongs);
        if (belongs(this.activeNode?.getConnectId())) {
            this.activeNode = null;
            Global.updateStatusBarItems();
        }
        for (const key of this.opening.keys()) if (belongs(key)) this.opening.delete(key);
        for (const [key, alive] of Object.entries(this.alivedConnection)) if (alive && belongs(key)) this.end(key, alive);
        DatabaseCache.clearDatabaseCache(id)
    }

    public static changeActive(connectionNode: Node) {
        this.activeNode = connectionNode;
        Global.updateStatusBarItems(connectionNode);
        DbTreeDataProvider.refresh()
    }

    public static async getConnection(connectionNode: Node, { sessionId }: GetRequest = {}): Promise<IConnection> {
        if (!connectionNode) {
            throw new Error("Connection is dead!")
        }
        NodeUtil.of(connectionNode)
        const key = sessionId || connectionNode.getConnectId();
        Transactions.check(key);
        const alive = this.alivedConnection[key];
        if (alive?.connection.isAlive()) {
            try {
                alive.used = Date.now()
                await this.switchSchema(alive, connectionNode)
                return alive.connection
            } catch (err) {
                this.end(key, alive);
            }
        }
        // the tree asks for the same connection several times at once
        let opening = this.opening.get(key);
        if (!opening) {
            opening = this.open(key, connectionNode).finally(() => {
                if (this.opening.get(key) == opening) this.opening.delete(key)
            });
            this.opening.set(key, opening)
        }
        const opened = await opening;
        await this.switchSchema(opened, connectionNode).catch(error => Console.log(error))
        return opened.connection
    }

    private static async switchSchema(wrapper: ConnectionWrapper, { dialect, schema }: Node) {
        if (wrapper.schema == schema) return;
        const sql = dialect?.pingDataBase(schema);
        if (sql) {
            await QueryUnit.queryPromise(wrapper.connection, sql, false)
        }
        wrapper.schema = schema
    }

    private static async open(key: string, connectionNode: Node): Promise<ConnectionWrapper> {
        const ssh = connectionNode.ssh;
        let connectOption = connectionNode, tunnelError: Error;
        if (connectOption.usingSSH) {
            connectOption = await new Promise<Node>((resolve, reject) => {
                this.tunnelService.createTunnel(connectionNode, (err) => {
                    tunnelError = err;
                    reject(err);
                    if (err.errno == 'EADDRINUSE') { return; }
                    this.alivedConnection[key] = null
                }).then(resolve, reject)
            })
            if (!connectOption) {
                throw tunnelError ?? new Error("The ssh tunnel could not be opened.")
            }
        }
        const connection = await driverOf(connectOption.dbType).connect(connectOption);
        const wrapper: ConnectionWrapper = { connection, ssh, used: Date.now(), busy: 0, node: connectionNode };
        this.alivedConnection[key] = wrapper;
        try {
            await new Promise<void>((resolve, reject) => connection.connect(err => err ? reject(err) : resolve()))
            const setup = readOnlySession(connectionNode)
            if (setup) await QueryUnit.queryPromise(connection, setup, false).catch(() => { }) // not every server of a family has it
            protect(connection, connectionNode)
            this.watch(wrapper)
        } catch (error) {
            this.end(key, wrapper)
            throw tunnelError ?? error // the database only sees its connection drop
        }
        return wrapper
    }

    /** Knows when something runs, so that only what is idle is closed. */
    private static watch(wrapper: ConnectionWrapper) {
        const { connection } = wrapper, { query, runScript } = connection;
        const begin = () => { wrapper.busy++; let done = false; return () => { if (!done) { done = true; wrapper.busy--; wrapper.used = Date.now(); } }; };
        connection.query = ((sql: string, values?: any, callback?: any) => {
            const end = begin(), reply = typeof values == "function" ? values : callback, ended = (...args: any[]) => { end(); return reply(...args); };
            const result: any = values === reply ? query.call(connection, sql, reply && ended) : query.call(connection, sql, values, reply && ended);
            if (!reply) { if (result?.on) for (const event of ["end", "error"]) result.on(event, end); else end(); } // rows one by one
            return result;
        }) as any;
        if (runScript) connection.runScript = async statements => { const end = begin(); try { return await runScript.call(connection, statements); } finally { end(); } };
        this.timer ??= setInterval(() => this.closeIdle(), 60_000).unref();
    }
    private static timer?: NodeJS.Timeout;

    /** Closes what nobody used for a while. The next query opens it again. Files and servers in memory stay, there is no other client to wait for. */
    public static closeIdle(minutes = Global.getConfig<number>("idleTimeout", 30), now = Date.now()) {
        if (!(minutes > 0)) return;
        for (const [key, alive] of Object.entries(this.alivedConnection)) {
            if (!alive || alive.busy || alive.connection.inTransaction || now - alive.used < minutes * 60_000 || !closesIdle(alive.node)) continue;
            Console.log(`${alive.node.dbType} ${alive.node.name ?? alive.node.host}: closed after ${minutes} minutes without a query.`);
            this.end(key, alive);
        }
    }

    /** Runs what does not go through `query`. The connection is in use until that is done. */
    public static async using<T>(node: Node, task: (connection: IConnection) => Promise<T>): Promise<T> {
        const connection = await this.getConnection(node), wrapper = this.alivedConnection[node.getConnectId()];
        if (wrapper) wrapper.busy++;
        try {
            return await task(connection);
        } finally {
            if (wrapper) { wrapper.busy--; wrapper.used = Date.now(); }
        }
    }

    /** Whether there is a connection already. */
    public static isOpen(node: Node): boolean { return !!this.alivedConnection[node.getConnectId()]?.connection.isAlive(); }

    /** Stops what runs on a connection. Where the server cannot be told, the connection is dropped: the next query opens a new one. */
    public static async stop(node: Node) {
        const key = node.getConnectId(), alive = this.alivedConnection[key];
        if (!alive) return;
        const stopped = await alive.connection.cancel?.().then(() => true, () => false);
        if (!stopped) this.end(key, alive);
    }

    /** For connections that were opened with a session id. */
    public static drop(sessionId: string) {
        const alive = this.alivedConnection[sessionId];
        if (alive) this.end(sessionId, alive);
    }
    public static cancel(sessionId: string) {
        this.alivedConnection[sessionId]?.connection.cancel?.().catch(() => { });
    }

    private static end(key: string, connection: ConnectionWrapper) {
        delete this.alivedConnection[key]
        try {
            this.tunnelService.closeTunnel(key)
            connection.connection.end();
        } catch (error) {
        }
    }

    public static getByActiveFile(): Node {
        if (vscode.window.activeTextEditor) {
            const fileName = vscode.window.activeTextEditor.document.fileName;
            if (/\.sqlnb$/i.test(fileName)) return null; // a notebook says itself which database it is for
            const owner = ownerIdOf(path.dirname(fileName));
            if (owner || FileManager.contains(fileName)) {
                // the folder is the id of the database. Where that has slashes, like in http://host, it is several folders
                const folder = owner ? path.normalize(owner) : path.relative(FileManager.storagePath, path.dirname(fileName)).replace(/^query[\\/]/, '').replace(/#.+$/, '');
                const known = Node.nodeCache[folder] ?? (/[\\/]/.test(folder) && Node.nodeCache[Object.keys(Node.nodeCache).find(id => path.normalize(id) == folder)]);
                if (known) return known;
                const queryName = path.basename(owner ?? path.dirname(fileName))
                const [host, port, database, schema] = queryName
                    .replace(/^.*@@/, '') // new connection id
                    .replace(/#.+$/, '').split('@')
                if (host != null) {
                    const node = NodeUtil.of({ key: queryName.split('@@')[0], host, port: parseInt(port), database, schema });
                    if (node.getCache()) {
                        return node.getCache();
                    }
                    // the connection was not opened in the tree yet
                    const connection: ConnectionNode = Node.nodeCache[`${node.key}@@${host}@${port}`];
                    if (database && connection?.databaseNode) return connection.databaseNode(database, schema);
                }
            }
        }
        return null;
    }

}
