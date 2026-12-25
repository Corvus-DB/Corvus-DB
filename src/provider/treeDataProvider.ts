import { serverOf } from "@/shared/servers";
import { ResourceConnectionNode } from "@/model/resource/resourceNode";
import { EsConnectionNode } from "@/model/es/model/esConnectionNode";
import { FTPConnectionNode } from "@/model/ftp/ftpConnectionNode";
import { InfoNode } from "@/model/other/infoNode";
import { RedisConnectionNode } from "@/model/redis/redisConnectionNode";
import { SSHConnectionNode } from "@/model/ssh/sshConnectionNode";
import * as vscode from "vscode";
import { GlobalState } from "@/common/state";
import { ConnectionFolder } from "@/model/other/connectionFolder";
import { matcher } from "@/shared/match";
import { favorites, nodeOf } from "./favorites";
import { colorOf, connectionOf, labelOf, policyOf } from "@/service/guard";
import type { Environment } from "@/shared/policy";
import { DatabaseType, ModelType } from "../common/constants";
import { ConnectionNode } from "../model/database/connectionNode";
import { CommandKey, Node } from "../model/interface/node";
import { ConnectionStore } from "../service/common/connectionStore";
import { DatabaseCache } from "../service/common/databaseCache";

const MARKS = "corvusDB-environment", FAVORITES = "Favorites";
/** What is shown of a node of the tree, by uid. */
export const FILTERS = "corvusDB.treeFilters";
export const filterOf = (node: Node): string | undefined => GlobalState.get<Record<string, string>>(FILTERS, {})[node.uid];
/** These stay, whatever the filter is. */
const ALWAYS: string[] = [ModelType.QUERY_GROUP, ModelType.INFO];

/** These share a node with sql servers, but not what can be done with them. */
const MONGO_MENUS: Record<string, string> = { [ModelType.CONNECTION]: "mongoConnection", [ModelType.CATALOG]: "mongoCatalog" };

export class DbTreeDataProvider implements vscode.TreeDataProvider<Node> {

    public _onDidChangeTreeData: vscode.EventEmitter<Node> = new vscode.EventEmitter<Node>();
    public readonly onDidChangeTreeData: vscode.Event<Node> = this._onDidChangeTreeData.event;
    public static instances: DbTreeDataProvider[] = []

    constructor(protected context: vscode.ExtensionContext) {
        DbTreeDataProvider.instances.push(this)
    }

    public getTreeItem(element: Node): vscode.TreeItem {
        const item = this.marked(element), { dbType, contextValue } = element;
        const menu = dbType == DatabaseType.MONGO_DB ? MONGO_MENUS[contextValue] : dbType == DatabaseType.ES && contextValue == ModelType.TABLE_GROUP ? "esIndexGroup" : undefined;
        return menu ? { ...item, contextValue: menu } : item;
    }

    private marked(element: Node): vscode.TreeItem {
        if (!element.key) return element;
        const filter = filterOf(element), description = [element.description, filter && `only ${filter}`].filter(Boolean).join(" · ");
        const { environment, readOnly } = policyOf(element), isConnection = connectionOf(element) == element;
        if (!environment && !readOnly || !isConnection && ![ModelType.CATALOG, ModelType.SCHEMA].includes(element.contextValue as ModelType)) return filter ? { ...element, description } : element;
        const notes = isConnection ? [labelOf(environment)?.toLowerCase(), readOnly && "read-only"] : [];
        return { ...element, description: [...notes, description].filter(Boolean).join(" · "), resourceUri: environment && vscode.Uri.parse(`${MARKS}:/${environment}${isConnection ? "/connection" : ""}`) };
    }

    /** The color and the letter of an environment. */
    public static readonly marks: vscode.FileDecorationProvider = {
        provideFileDecoration: ({ scheme, path }) => {
            if (scheme != MARKS) return undefined;
            const [, environment, badge] = path.split("/") as [string, Environment, string?];
            return { color: new vscode.ThemeColor(colorOf(environment)), badge: badge && labelOf(environment)[0], tooltip: labelOf(environment) };
        },
    };

    public getParent(element?: Node) {
        if (!element || element instanceof ConnectionFolder) return undefined;
        if (connectionOf(element) == element) return element.favorite ? this.folder(FAVORITES, false) : element.group ? this.folder(element.group) : undefined;
        return element.parent;
    }

    /** What did not answer in time. While the tree reloads no button of any row works, so these are not waited for again. */
    private readonly late = new Set<string>();

    public async getChildren(element?: Node): Promise<Node[]> {
        return new Promise(async (res, rej) => {
            if (!element) {
                res(this.top())
                return;
            }
            try {
                let mark = setTimeout(() => {
                    res([new InfoNode(`Connect time out!`)])
                    mark = null;
                    this.late.add(element.uid);
                }, this.late.has(element.uid) ? 300 : element.connectTimeout || 5000);
                const all = await element.getChildren();
                this.late.delete(element.uid);
                const filter = filterOf(element), shown = filter && matcher(filter, true);
                const children = shown ? all.filter(node => ALWAYS.includes(node.contextValue) || shown(node.label)) : all;
                if (all.length && !children.length) children.push(new InfoNode("Nothing matches the filter"));
                if (mark) {
                    clearTimeout(mark)
                    if (!(element instanceof ConnectionFolder)) for (const child of children) {
                        child.parent = element;
                    }
                    res(children);
                } else {
                    this.reload(element)
                }
            } catch (error) {
                res([new InfoNode(error)])
            }
        })
    }

    public async openConnection(connectionNode: ConnectionNode) {
        connectionNode.disable = false;
        await connectionNode.indent({ command: CommandKey.update })
    }

    public async disableConnection(connectionNode: ConnectionNode) {
        connectionNode.disable = true;
        await connectionNode.indent({ command: CommandKey.update })
    }

    public async addConnection(node: Node) {

        node.context = node.global ? this.context.globalState : this.context.workspaceState

        const isGlobal = (node as any).isGlobal;
        if (isGlobal == node.global) {
            await node.indent({ command: CommandKey.update })
            return;
        }

        // it moves between the user's and the workspace's connections
        if (isGlobal != null) {
            node.context = isGlobal ? this.context.globalState : this.context.workspaceState
            await node.indent({ command: CommandKey.delete, refresh: false })
            node.context = node.global ? this.context.globalState : this.context.workspaceState
        }

        DatabaseCache.storeElementState(this.getNode(node, node.key, node.global), vscode.TreeItemCollapsibleState.Expanded) // it was just opened
        await node.indent({ command: CommandKey.add })

    }

    public reload(element?: Node) {
        this._onDidChangeTreeData.fire(element);
    }

    /**
     * refresh treeview context
     */
    public static refresh(element?: Node): void {
        for (const instance of this.instances) {
            instance._onDidChangeTreeData.fire(element);
        }
    }

    /** Favorites, groups by name, then the connections that are in none. */
    private async top(): Promise<Node[]> {
        const nodes = await this.getConnectionNodes(), known = new Set(nodes.map(({ key }) => key));
        const hasFavorites = nodes.some(({ favorite }) => favorite) || favorites().some(({ key }) => known.has(key));
        return [...hasFavorites ? [this.folder(FAVORITES, false)] : [], ...(await this.groups(nodes)).map(group => this.folder(group)), ...nodes.filter(({ group, favorite }) => !group && !favorite)];
    }

    /** Their names. A group is there as long as a connection is in it. */
    public async groups(nodes?: Node[]): Promise<string[]> {
        const names = (nodes ?? await this.getConnectionNodes()).filter(({ group, favorite }) => group && !(nodes && favorite)).map(({ group }) => group);
        return [...new Set(names)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    }

    private folder(name: string, isGroup = true): ConnectionFolder {
        const folder = new ConnectionFolder(name, isGroup, async () => {
            const nodes = await this.getConnectionNodes();
            if (isGroup) return nodes.filter(({ group, favorite }) => group == name && !favorite);
            return [...nodes.filter(({ favorite }) => favorite), ...await this.favoriteNodes()];
        });
        folder.provider = this;
        return folder;
    }

    private async favoriteNodes(): Promise<Node[]> {
        const [work, user] = await Promise.all([this.context.workspaceState, this.context.globalState].map(state => ConnectionStore.load(state)));
        return favorites().filter(({ key }) => work[key] ?? user[key]).map(favorite => {
            const { key } = favorite;
            // one that was closed by hand opens again from here
            return nodeOf(favorite, this.getNode({ ...work[key] ?? user[key], disable: false } as Node, key, !work[key]) as ConnectionNode);
        });
    }

    public async getConnectionNodes(): Promise<Node[]> {
        const globalConnections = await ConnectionStore.load(this.context.globalState);
        const workspaceConnections = await ConnectionStore.load(this.context.workspaceState);

        return Object.keys(workspaceConnections).map(key => this.getNode(workspaceConnections[key], key, false)).concat(
            Object.keys(globalConnections).map(key => this.getNode(globalConnections[key], key, true))
        )
    }

    private getNode(connectInfo: Node, key: string, global: boolean) {
        // 兼容老版本的连接信息
        if (!connectInfo.dbType) connectInfo.dbType = DatabaseType.MYSQL
        let node: Node;
        if (connectInfo.dbType == DatabaseType.ES) {
            node = new EsConnectionNode(key, connectInfo);
        } else if (connectInfo.dbType == DatabaseType.REDIS) {
            node = new RedisConnectionNode(key, connectInfo)
        } else if (connectInfo.dbType == DatabaseType.SSH) {
            connectInfo.ssh.key = connectInfo.key
            node = new SSHConnectionNode(key, connectInfo, connectInfo.ssh, connectInfo.name)
        } else if (connectInfo.dbType == DatabaseType.FTP) {
            node = new FTPConnectionNode(key, connectInfo)
        } else if (serverOf(connectInfo.dbType).tree == "resources") {
            node = new ResourceConnectionNode(key, connectInfo)
        } else {
            node = new ConnectionNode(key, connectInfo)
        }
        node.provider = this
        node.global = global;
        node.context = node.global ? this.context.globalState : this.context.workspaceState;
        if (!node.global) {
            node.description = `${node.description || ''} workspace`
        }
        return node;
    }

}
