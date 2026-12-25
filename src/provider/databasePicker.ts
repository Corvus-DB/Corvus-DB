import * as vscode from "vscode";
import { DatabaseType, ModelType } from "@/common/constants";
import { Node } from "@/model/interface/node";
import { addQueryFile } from "@/model/query/queryFiles";
import { QueryGroup } from "@/model/query/queryGroup";
import { ConnectionManager } from "@/service/connectionManager";
import { Cancelled } from "@/service/guard";
import { isDefaultSchema, isSystemSchema, ownerOf } from "@/service/schema";
import { ServiceManager } from "@/service/serviceManager";
import { serverOf } from "@/shared/servers";
import { isSql } from "@/shared/sql";

interface Item extends vscode.QuickPickItem { node: Node }

/** The active one on top, the rest by name. */
export function activeFirst<T>(items: readonly T[], label: (item: T) => string, isActive: (item: T) => boolean): T[] {
    return [...items].sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || label(a).localeCompare(label(b), undefined, { numeric: true, sensitivity: "base" }));
}

const DATABASES: string[] = [ModelType.CATALOG, ModelType.SCHEMA];
const TABLES: string[] = [ModelType.TABLE, ModelType.VIEW, ModelType.MONGO_TABLE, ModelType.ES_INDEX];

/** The commands that lead to a database or table without using the tree. */
export class DatabasePicker {

    constructor(private readonly services: ServiceManager) { }

    /** Asks for the connection, then for one of its databases, makes it the active one and opens its query file. */
    async open() {
        const connection = await this.pickConnection();
        if (!connection) return;
        if (serverOf(connection.dbType).tree == "resources" || [DatabaseType.REDIS, DatabaseType.SSH, DatabaseType.FTP].includes(connection.dbType)) {
            await this.services.reveal(connection); // these have no databases: show what they do have
            return;
        }
        const database = await this.pickDatabase(connection);
        if (!database) return;
        ConnectionManager.changeActive(database);
        await (database as any).newQuery();
    }

    /** The same, for the file that is being edited. */
    async activate() {
        if (ConnectionManager.getByActiveFile()) return this.open(); // a query file belongs to its database
        const database = await this.choose();
        if (database) ConnectionManager.changeActive(database);
    }

    /** Where a query of the editor runs. Asks when no database is active, and the answer becomes the active one. */
    async active(): Promise<Node> {
        const known = ConnectionManager.tryGetConnection();
        if (known) return known;
        const database = await this.choose();
        if (!database) throw new Cancelled();
        ConnectionManager.changeActive(database);
        return database;
    }

    /** Asks for a database that queries can run in. */
    async choose(): Promise<Node | undefined> {
        const connection = await this.pickConnection(node => serverOf(node.dbType).tree != "resources" && node.dbType != DatabaseType.SSH && node.dbType != DatabaseType.FTP);
        return connection && this.pickDatabase(connection);
    }

    /** Asks for another database of the same connection. */
    async sibling(node: Node) {
        let connection = node;
        while (connection.parent && !/connection$/i.test(connection.contextValue)) connection = connection.parent;
        return this.pickDatabase(connection);
    }

    /** Asks what to look for in all tables of a database: of the tree, or the active one. */
    async search(node?: Node) {
        let owner = node ?? ownerOf(ConnectionManager.tryGetConnection()) ?? await this.pickConnection(({ dbType }) => isSql(dbType));
        if (owner && owner.contextValue == ModelType.CONNECTION) owner = await this.pickDatabase(owner);
        if (owner) await (await import("@/service/search")).searchDatabase(owner);
    }

    /** Asks for a table of the active database and shows its rows. */
    async openTable() {
        const connection = ConnectionManager.tryGetConnection() ?? await this.pickConnection();
        if (!connection) return;
        const owner = ownerOf(connection) ?? await this.pickDatabase(connection);
        if (!owner) return;
        const picked = await this.pick(this.tablesOf(owner), `Tables of ${owner.label}`, "Table or view");
        const command = picked?.node.command;
        if (command) await vscode.commands.executeCommand(command.command, ...command.arguments);
    }

    /** Opens the query file of the active database. */
    async newQuery() {
        const owner = ownerOf(ConnectionManager.tryGetConnection()) as any;
        if (owner?.newQuery) await owner.newQuery();
        else await this.open();
    }

    /** Asks for a name and opens a new query file, for a node of the tree or for the active database. */
    async addQuery(node?: Node) {
        let owner = node instanceof QueryGroup ? node.parent : node ?? ownerOf(ConnectionManager.tryGetConnection());
        if (!owner) {
            const connection = await this.pickConnection(({ dbType }) => serverOf(dbType).tree != "resources" && ![DatabaseType.REDIS, DatabaseType.SSH, DatabaseType.FTP].includes(dbType));
            owner = connection && await this.pickDatabase(connection);
        }
        if (owner) await addQueryFile(owner);
    }

    private async pickConnection(filter: (node: Node) => boolean = () => true): Promise<Node | undefined> {
        const nodes = (await this.services.provider.getConnectionNodes()).filter(filter);
        if (!nodes.length) {
            if (await vscode.window.showInformationMessage("There is no connection yet.", "Add connection")) vscode.commands.executeCommand("corvusDB.connection.add");
            return;
        }
        const active = ConnectionManager.tryGetConnection()?.key;
        const isActive = (node: Node) => node.key == active;
        const items = activeFirst(nodes, node => node.label, isActive).map((node): Item => ({
            node, label: `$(${isActive(node) ? "pass-filled" : node.favorite ? "star-full" : "plug"}) ${node.label}`,
            description: [node.group, serverOf(node.dbType).label, node.label.includes(node.host) ? "" : node.host].filter(Boolean).join(" · "), detail: undefined,
        }));
        const node = (await this.pick(withHeadings(items, items.filter(item => isActive(item.node)).length, "active", "connections"), "Open database (1/2)", "Connection"))?.node;
        if (node?.disable) await node.provider.openConnection(node as any); // it was closed by hand
        return node;
    }

    private async pickDatabase(connection: Node): Promise<Node | undefined> {
        if (!["schemas", "catalogs"].includes(serverOf(connection.dbType).tree)) return connection; // the connection is the database
        const active = ConnectionManager.tryGetConnection();
        const isActive = (node: Node) => active?.key == node.key && [active.database, active.schema].includes(node.label);
        const load = async () => {
            const databases = (await connection.getChildren()).filter(node => DATABASES.includes(node.contextValue));
            const items = activeFirst(databases, node => node.label, isActive).map((node): Item => ({ node, label: `$(database) ${node.label}`, description: isActive(node) ? "active" : "" }));
            return withHeadings(items, items.filter(item => isActive(item.node)).length, "active", "databases");
        };
        const database = (await this.pick(load(), `Open database (2/2): ${connection.label}`, "Database"))?.node;
        if (!database || serverOf(connection.dbType).tree != "catalogs" || connection.dbType == DatabaseType.MONGO_DB) return database;
        const schemas = (await database.getChildren()).filter(node => node.contextValue == ModelType.SCHEMA);
        return schemas.find(({ label }) => isDefaultSchema(label)) ?? schemas.find(({ label }) => !isSystemSchema(label)) ?? database;
    }

    private async tablesOf(owner: Node): Promise<Item[]> {
        const children = await owner.getChildren();
        const nodes = (await Promise.all(children.map(node => !node.contextValue || /^(table|view)Group$/.test(node.contextValue) ? node.getChildren() : [node]))).flat();
        return activeFirst(nodes.filter(node => TABLES.includes(node.contextValue)), node => node.label, () => false)
            .map((node): Item => ({ node, label: `$(${node.contextValue == ModelType.VIEW ? "eye" : "table"}) ${node.label}`, description: String(node.description ?? "").trim() }));
    }

    /** `items` may still be loading: the prompt is there at once and fills up. */
    private async pick(items: (Item | vscode.QuickPickItem)[] | Promise<(Item | vscode.QuickPickItem)[]>, title: string, placeHolder: string): Promise<Item | undefined> {
        try {
            return await vscode.window.showQuickPick(items, { title, placeHolder, matchOnDescription: true }) as Item | undefined;
        } catch (error) {
            vscode.window.showErrorMessage(error?.message ?? String(error));
        }
    }

}

function withHeadings(items: Item[], active: number, first: string, rest: string): (Item | vscode.QuickPickItem)[] {
    const heading = (label: string) => ({ label, kind: vscode.QuickPickItemKind.Separator });
    return active ? [heading(first), ...items.slice(0, active), heading(rest), ...items.slice(active)] : items;
}
