import type { Node } from "@/model/interface/node";
import { DatabaseType, serverOf } from "@/shared/servers";
import { quoteText, wrapByDb } from "@/shared/sql";

/** A foreign key: the columns of a table, and what they point to. */
export interface Relation { table: string; columns: string[]; toSchema?: string; toTable: string; toColumns: string[] }

interface Row { a: string; k: string; c: string; s?: string; t: string; r?: string }
/** Those of a schema, or of one of its tables. a is the table, k tells the keys of one table apart, s, t and r are the schema, table and column it points to. A column per row, in order. */
function relationsQuery(dbType: string, schema: string, table?: string): string | undefined {
    const owner = quoteText(schema, dbType), only = (column: string) => table ? ` AND ${column} = ${quoteText(table, dbType)}` : "";
    switch (serverOf(dbType).family) {
        case "mysql": return `SELECT TABLE_NAME a, CONSTRAINT_NAME k, COLUMN_NAME c, REFERENCED_TABLE_SCHEMA s, REFERENCED_TABLE_NAME t, REFERENCED_COLUMN_NAME r FROM information_schema.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA = ${owner} AND REFERENCED_TABLE_NAME IS NOT NULL${only("TABLE_NAME")} ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`;
        case "postgres": return `SELECT o.relname a, k.conname k, a.attname c, n.nspname s, f.relname t, b.attname r FROM pg_constraint k JOIN pg_class o ON o.oid = k.conrelid JOIN pg_namespace m ON m.oid = o.relnamespace
            JOIN pg_class f ON f.oid = k.confrelid JOIN pg_namespace n ON n.oid = f.relnamespace CROSS JOIN LATERAL generate_series(1, array_length(k.conkey, 1)) i
            JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[i] JOIN pg_attribute b ON b.attrelid = k.confrelid AND b.attnum = k.confkey[i]
            WHERE k.contype = 'f' AND m.nspname = ${owner}${only("o.relname")} ORDER BY 1, 2, i`;
        case "mssql": return `SELECT o.name a, c.name k, p.name c, s.name s, t.name t, r.name r FROM sys.foreign_key_columns k JOIN sys.objects c ON c.object_id = k.constraint_object_id JOIN sys.tables o ON o.object_id = k.parent_object_id
            JOIN sys.columns p ON p.object_id = k.parent_object_id AND p.column_id = k.parent_column_id JOIN sys.tables t ON t.object_id = k.referenced_object_id JOIN sys.schemas s ON s.schema_id = t.schema_id
            JOIN sys.columns r ON r.object_id = k.referenced_object_id AND r.column_id = k.referenced_column_id WHERE o.schema_id = SCHEMA_ID(${owner})${only("o.name")} ORDER BY 1, 2, k.constraint_column_id`;
        case "sqlite": return `SELECT m.name a, p.id k, p."from" c, p."table" t, coalesce(p."to", (SELECT name FROM pragma_table_info(p."table") WHERE pk = p.seq + 1)) r FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) p WHERE m.type = 'table'${only("m.name")} ORDER BY m.name, p.id, p.seq`;
    }
    if (dbType == DatabaseType.ORACLE) {
        return `SELECT c.table_name "a", k.constraint_name "k", c.column_name "c", r.owner "s", r.table_name "t", r.column_name "r" FROM all_constraints k JOIN all_cons_columns c ON c.owner = k.owner AND c.constraint_name = k.constraint_name
            JOIN all_cons_columns r ON r.owner = k.r_owner AND r.constraint_name = k.r_constraint_name AND r.position = c.position
            WHERE k.constraint_type = 'R' AND k.owner = ${owner}${only("k.table_name")} ORDER BY c.table_name, k.constraint_name, c.position`;
    }
    if (dbType == DatabaseType.DUCKDB) {
        return `SELECT table_name a, constraint_index k, unnest(constraint_column_names) c, schema_name s, referenced_table t, unnest(referenced_column_names) r FROM duckdb_constraints() WHERE constraint_type = 'FOREIGN KEY' AND schema_name = ${owner}${only("table_name")} ORDER BY table_name, constraint_index`;
    }
}

const known = new Map<string, Promise<Relation[]>>();
/** The tables may have changed. */
export const forgetForeignKeys = () => known.clear();

/** The foreign keys of a whole schema or of one table, asked once. A server that cannot tell has none. */
export function relationsOf(owner: Node, schema = owner.schema ?? "", table?: string): Promise<Relation[]> {
    const query = relationsQuery(owner.dbType, schema, table);
    if (!query) return Promise.resolve([]);
    const key = JSON.stringify([owner.getConnectId(), schema, table]);
    if (!known.has(key)) known.set(key, owner.execute<Row[]>(query, undefined, false).then(rows => {
        const found = new Map<string, Relation>();
        for (const { a, k, c, s, t, r } of rows) {
            const id = JSON.stringify([a, k]), relation = found.get(id) ?? { table: a, columns: [], toSchema: s && s != schema ? s : undefined, toTable: t, toColumns: [] };
            relation.columns.push(c);
            relation.toColumns.push(r);
            found.set(id, relation);
        }
        return [...found.values()].filter(({ toColumns }) => toColumns.every(Boolean));
    }, () => []));
    return known.get(key);
}

/** Where the values of a column can be looked up: `columns` of its row are `toColumns` there. */
export interface ForeignKey { ref: string; table: string; columns: string[]; toColumns: string[] }

/** The foreign keys of the table of a result, by column. */
export async function foreignKeysOf(node: Node, { tableRef, table, database }: { tableRef?: string; table?: string; database?: string }): Promise<Record<string, ForeignKey>> {
    if (!table) return {};
    const schema = database || tableRef?.replace(/["`[\]]/g, "").split(".").at(-2) || node.schema || "", isPlain = serverOf(node.dbType).tree == "tables";
    // a column can be in several: the one that needs the fewest others wins
    return Object.fromEntries((await relationsOf(node, schema, table)).toSorted((a, b) => b.columns.length - a.columns.length).flatMap(({ columns, toSchema, toTable, toColumns }) => {
        const key: ForeignKey = { ref: [!isPlain && (toSchema ?? schema), toTable].flatMap(name => name ? wrapByDb(name, node.dbType) : []).join("."), table: toTable, columns, toColumns };
        return columns.map(column => [column, key]);
    }));
}
