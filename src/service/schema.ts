import { ModelType } from "@/common/constants";
import type { Node } from "@/model/interface/node";
import type { ColumnNode } from "@/model/other/columnNode";
import { DatabaseType, serverOf } from "@/shared/servers";
import { DatabaseCache } from "./common/databaseCache";

/** Finds schemas, tables and columns by name, through the nodes of the tree. What the tree has loaded is not asked for again. */

const DEFAULT_SCHEMA = /^(public|dbo|default)$/i;
/** What a new session on these servers starts in. */
export const isDefaultSchema = (name: string) => DEFAULT_SCHEMA.test(name);

/** What the server has for itself. */
export const isSystemSchema = (name: string) => /^(information_schema|pg_.*|sys|guest|db_.*)$/i.test(name);

/** The database a table, column or group belongs to. */
export function ownerOf(node?: Node): Node | undefined {
    for (let at = node; at; at = at.parent) {
        if (at.contextValue == ModelType.SCHEMA || at.contextValue == ModelType.CATALOG && at.dbType == DatabaseType.MONGO_DB) return at;
        if (at.contextValue == ModelType.CONNECTION && serverOf(at.dbType).tree == "tables" || at.contextValue == ModelType.ES_CONNECTION) return at;
    }
}

/** The schemas next to this one. */
export async function schemasOf(node: Node): Promise<Node[]> {
    const parent = node.contextValue == ModelType.SCHEMA ? node.parent : node;
    if (!parent || serverOf(node.dbType).tree == "tables") return [];
    const nodes = DatabaseCache.getSchemaListOfConnection(parent.uid) ?? await parent.getChildren();
    return nodes.filter(({ contextValue }) => contextValue == ModelType.SCHEMA);
}

/** The schema a query without one runs in. */
export async function homeOf(node?: Node): Promise<Node | undefined> {
    const owner = ownerOf(node);
    return owner || node?.contextValue != ModelType.CATALOG ? owner : (await schemasOf(node)).find(({ label }) => isDefaultSchema(label));
}

/** The one that is called this, also when only the case differs. */
export function named(nodes: Node[], name: string): Node | undefined {
    const lower = name.toLowerCase();
    return nodes.find(({ label }) => label == name) ?? nodes.find(({ label }) => label.toLowerCase() == lower);
}

async function groupOf(owner: Node, refresh: boolean, ...types: ModelType[]): Promise<Node[]> {
    const groups = (await owner.getChildren()).filter(({ contextValue }) => types.includes(contextValue as ModelType));
    return (await Promise.all(groups.map(group => group.getChildren(refresh)))).flat().filter(({ contextValue }) => contextValue != ModelType.INFO);
}
/** Tables and views. */
export const tablesOf = (owner: Node, refresh = false) => groupOf(owner, refresh, ModelType.TABLE_GROUP, ModelType.VIEW_GROUP);
export const functionsOf = (owner: Node) => groupOf(owner, false, ModelType.FUNCTION_GROUP);
export const proceduresOf = (owner: Node) => groupOf(owner, false, ModelType.PROCEDURE_GROUP);
export const columnsOf = async (table: Node) => (await table.getChildren()).filter((node): node is ColumnNode => !!(node as ColumnNode).column);

/** `["item"]` or `["shop", "item"]`, seen from a database. */
export async function findTable(home: Node, path: readonly string[]): Promise<Node | undefined> {
    const schema = path.at(-2), owner = schema ? named([home, ...await schemasOf(home)], schema) : home;
    return owner && named(await tablesOf(owner), path.at(-1)!);
}
