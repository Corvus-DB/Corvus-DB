import { ModelType } from "@/common/constants";
import { GlobalState } from "@/common/state";
import type { ConnectionNode } from "@/model/database/connectionNode";
import type { Node } from "@/model/interface/node";
import { TableGroup } from "@/model/main/tableGroup";
import { TableNode } from "@/model/main/tableNode";
import { ViewGroup } from "@/model/main/viewGroup";
import { ViewNode } from "@/model/main/viewNode";
import { MongoTableGroup } from "@/model/mongo/mongoTableGroup";
import { MongoTableNode } from "@/model/mongo/mongoTableNode";
import { DatabaseType, serverOf } from "@/shared/servers";
import { TreeItemCollapsibleState } from "vscode";

/** A database, table or view that is one click away. Connections have it as a setting of their own. */
export interface Favorite { key: string; type: string; database?: string; schema?: string; name: string }
const FAVORITES = "corvusDB.favorites";

export const favorites = () => GlobalState.get<Favorite[]>(FAVORITES, []);
export const describe = ({ key, contextValue: type, database, schema, label: name }: Node): Favorite => ({ key, type: type!, database, schema, name });
const same = (a: Favorite, b: Favorite) => (["key", "type", "database", "schema", "name"] as const).every(part => (a[part] ?? "") == (b[part] ?? ""));

/** Adds it, or takes it away when it is there. */
export async function toggle(node: Node) {
    const all = favorites(), it = describe(node), others = all.filter(each => !same(each, it));
    await GlobalState.update(FAVORITES, others.length < all.length ? others : [...all, it]);
}

/** Its node, without asking the server for anything. */
export function nodeOf({ type, database, schema, name }: Favorite, connection: ConnectionNode): Node {
    const { tree } = serverOf(connection.dbType), isMongo = connection.dbType == DatabaseType.MONGO_DB, meta: any = { name };
    const owner = tree == "tables" ? connection : tree == "schemas" ? connection.databaseNode(schema!) : connection.databaseNode(database!, isMongo || type == ModelType.CATALOG ? undefined : schema);
    let node: Node = owner;
    if (type == ModelType.MONGO_TABLE) { node = new MongoTableNode(meta, new MongoTableGroup(owner)); node.schema = database!; }
    else if (type == ModelType.VIEW) node = new ViewNode(meta, new ViewGroup(owner));
    else if (type == ModelType.TABLE) node = new TableNode(meta, new TableGroup(owner));
    const place = [...tree == "catalogs" ? [database] : [], ...isMongo ? [] : [schema]].filter(part => part && part != node.label);
    node.description = [connection.label, place.join(".")].filter(Boolean).join(" · ");
    if (!isMongo || node == owner) node.collapsibleState = TreeItemCollapsibleState.Collapsed; // an open one would connect when the window starts
    return node;
}
