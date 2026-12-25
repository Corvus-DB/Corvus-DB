import { MetadataKind, metadataRequest, pageRequest } from "../connect/metadata";
import { MysqlDialect } from "./mysqlDialect";
import { SqlDialect } from "./sqlDialect";

/** For drivers that answer SimpleConnection.metadata() instead of queries: jdbc, BigQuery and Athena. */
export class MetadataDialect extends SqlDialect {
    protected readonly routines: boolean = false;
    private request(kind: MetadataKind, ...args: string[]) { return metadataRequest(kind, ...args); }
    showSchemas(): string { return this.request("schemas"); }
    showTables(schema: string): string { return this.request("tables", schema); }
    showViews(schema: string): string { return this.request("views", schema); }
    showColumns(schema: string, table: string): string { return this.request("columns", schema, table); }
    showProcedures(schema: string): string { return this.routines ? this.request("procedures", schema) : null; }
    showFunctions(schema: string): string { return this.routines ? this.request("functions", schema) : null; }
    showViewSource(schema: string, name: string): string { return null; }
    pingDataBase(schema: string): string { return schema ? `USE ${this.id(schema)}` : null; }
}

export class JdbcDialect extends MetadataDialect {
    protected readonly routines: boolean = true;
    buildPageSql(schema: string, table: string, pageSize: number): string { return pageRequest(`SELECT * FROM ${table}`, 0, pageSize); }
}

export class HiveDialect extends JdbcDialect {
    protected readonly routines = false;
    protected readonly quote = "`";
    showTableSource(schema: string, table: string): string { return null; }
    addColumn(table: string): string { return `ALTER TABLE ${table} ADD COLUMNS ([column] [type]);`; }
    tableTemplate(): string { return "CREATE TABLE [name](\n    id BIGINT,\n    [column] STRING\n) STORED AS ORC;"; }
}

export class AthenaDialect extends MetadataDialect {
    tableTemplate(): string { return "CREATE EXTERNAL TABLE [name](\n    id BIGINT,\n    [column] STRING\n)\nSTORED AS PARQUET\nLOCATION 's3://[bucket]/[path]/';"; }
    createDatabase(name: string): string { return `CREATE DATABASE \`${name}\``; }
}

export class BigQueryDialect extends MetadataDialect {
    protected readonly quote = "`";
    showViewSource(schema: string, name: string): string { return metadataRequest("source", schema, name); }
    createDatabase(name: string): string { return `CREATE SCHEMA ${this.id(name)}`; }
    tableTemplate(): string { return "CREATE TABLE [name](\n    id INT64 NOT NULL,\n    [column] STRING\n);"; }
}

export class ClickHouseDialect extends SqlDialect {
    protected readonly quote = "`";
    private tables(schema: string, views: boolean) {
        return `SELECT name, comment, total_rows AS rows FROM system.tables WHERE database = ${this.text(schema)} AND engine ${views ? "" : "NOT "}LIKE '%View' AND name NOT LIKE '.inner%' ORDER BY name`;
    }
    showSchemas(): string { return "SELECT name AS schema FROM system.databases WHERE name NOT IN ('INFORMATION_SCHEMA') ORDER BY name"; }
    showTables(schema: string): string { return this.tables(schema, false); }
    showViews(schema: string): string { return this.tables(schema, true); }
    showColumns(schema: string, table: string): string {
        return `SELECT name, type, comment, default_expression AS defaultValue, if(startsWith(type, 'Nullable'), 'YES', 'NO') AS nullable, if(is_in_sorting_key, 'MUL', '') AS key FROM system.columns WHERE database = ${this.text(schema)} AND table = ${this.text(table)} ORDER BY position`;
    }
    showFunctions(): string { return null; }
    showTableSource(schema: string, table: string): string { return `SELECT create_table_query AS \`Create Table\` FROM system.tables WHERE database = ${this.text(schema)} AND name = ${this.text(table)}`; }
    showViewSource(schema: string, table: string): string { return `SELECT create_table_query AS \`Create View\` FROM system.tables WHERE database = ${this.text(schema)} AND name = ${this.text(table)}`; }
    showUsers(): string { return "SELECT name AS user FROM system.users ORDER BY name"; }
    pingDataBase(schema: string): string { return schema ? `USE ${this.id(schema)}` : null; }
    tableTemplate(): string { return "CREATE TABLE [name](\n    id UInt64,\n    [column] String\n)\nENGINE = MergeTree\nORDER BY id;"; }
    processList(): string { return "SELECT query_id, user, address, elapsed, read_rows, memory_usage, query FROM system.processes"; }
    variableList(): string { return "SELECT name, value, description FROM system.settings ORDER BY name"; }
    statusList(): string { return "SELECT metric, value, description FROM system.metrics ORDER BY metric"; }
}

/** Trino and Presto. */
export class TrinoDialect extends SqlDialect {
    showDatabases(): string { return `${this.select({ Database: "catalog_name" })} FROM system.metadata.catalogs ORDER BY 1`; }
    showColumns(schema: string, table: string): string {
        return `${this.select({ name: "column_name", type: "data_type", nullable: "is_nullable", defaultValue: "column_default" })} FROM information_schema.columns WHERE table_schema = ${this.text(schema)} AND table_name = ${this.text(table)} ORDER BY ordinal_position`;
    }
    pingDataBase(schema: string): string { return schema ? `USE ${this.id(schema)}` : null; }
    showTableSource(schema: string, table: string): string { return `SHOW CREATE TABLE ${this.id(schema)}.${this.id(table)}`; }
    createDatabase(): string { return null; }
    processList(): string { return "SELECT query_id, state, \"user\", source, created, query FROM system.runtime.queries"; }
    variableList(): string { return "SHOW SESSION"; }
    statusList(): string { return "SELECT * FROM system.runtime.nodes"; }
}

export class DatabricksDialect extends SqlDialect {
    protected readonly quote = "`";
    showDatabases(): string { return "SELECT catalog_name AS `Database` FROM system.information_schema.catalogs ORDER BY 1"; }
    showTables(schema: string): string { return super.showTables(schema).replace("SELECT ", "SELECT comment, ").replace("ORDER BY 1", "ORDER BY 2"); }
    showColumns(schema: string, table: string): string {
        return `${this.select({ name: "column_name", type: "full_data_type", nullable: "is_nullable", defaultValue: "column_default", comment: "comment" })} FROM information_schema.columns WHERE table_schema = ${this.text(schema)} AND table_name = ${this.text(table)} ORDER BY ordinal_position`;
    }
    showFunctions(schema: string): string { return `${this.select({ ROUTINE_NAME: "routine_name" })} FROM information_schema.routines WHERE routine_schema = ${this.text(schema)} ORDER BY 1`; }
    pingDataBase(schema: string): string { return schema ? `USE ${this.id(schema)}` : null; }
    createDatabase(name: string): string { return `CREATE CATALOG ${this.id(name)}`; }
}

export class SnowflakeDialect extends SqlDialect {
    private tables(schema: string, views: boolean) {
        return `${this.select({ name: "table_name", comment: "comment", rows: "row_count" })} FROM information_schema.tables WHERE table_schema = ${this.text(schema)} AND table_type ${views ? "" : "NOT "}LIKE '%VIEW%' ORDER BY 1`;
    }
    private routine(ddl: string, schema: string, signature: string, column: string) { return `SELECT GET_DDL('${ddl}', ${this.text(`${this.id(schema)}.${signature}`)}) AS ${this.id(column)}`; }
    showDatabases(): string { return `${this.select({ Database: "database_name" })} FROM snowflake.information_schema.databases ORDER BY 1`; }
    showTables(schema: string): string { return this.tables(schema, false); }
    showViews(schema: string): string { return this.tables(schema, true); }
    showColumns(schema: string, table: string): string {
        return `${this.select({ name: "column_name", type: "data_type || COALESCE('(' || character_maximum_length || ')', '(' || numeric_precision || ',' || numeric_scale || ')', '')", simpleType: "data_type", nullable: "is_nullable", defaultValue: "column_default", comment: "comment" })} FROM information_schema.columns WHERE table_schema = ${this.text(schema)} AND table_name = ${this.text(table)} ORDER BY ordinal_position`;
    }
    showProcedures(schema: string): string { return `${this.select({ ROUTINE_NAME: "procedure_name || argument_signature" })} FROM information_schema.procedures WHERE procedure_schema = ${this.text(schema)} ORDER BY 1`; }
    showFunctions(schema: string): string { return `${this.select({ ROUTINE_NAME: "function_name || argument_signature" })} FROM information_schema.functions WHERE function_schema = ${this.text(schema)} ORDER BY 1`; }
    // "add(A NUMBER, B NUMBER)" is listed, GET_DDL wants "add"(NUMBER, NUMBER)
    private signature(name: string) { return name.replace(/^(.*?)\((.*)\)$/, (_, base, args) => `${this.id(base)}(${args.split(",").map((arg: string) => arg.trim().split(" ").slice(1).join(" ")).join(", ")})`); }
    showProcedureSource(schema: string, name: string): string { return this.routine("PROCEDURE", schema, this.signature(name), "Create Procedure"); }
    showFunctionSource(schema: string, name: string): string { return this.routine("FUNCTION", schema, this.signature(name), "Create Function"); }
    showTableSource(schema: string, table: string): string { return this.routine("TABLE", schema, this.id(table), "Create Table"); }
    showViewSource(schema: string, table: string): string { return this.routine("VIEW", schema, this.id(table), "Create View"); }
    pingDataBase(schema: string): string { return schema ? `USE ${this.id(schema)}` : null; }
    variableList(): string { return "SHOW PARAMETERS"; }
}

export class TDengineDialect extends SqlDialect {
    protected readonly quote = "`";
    showSchemas(): string { return "SELECT name AS `schema` FROM information_schema.ins_databases"; }
    /** Super tables first, then the tables that do not belong to one. */
    showTables(schema: string): string {
        const db = `db_name = ${this.text(schema)}`;
        return `SELECT stable_name AS name, table_comment AS \`comment\` FROM information_schema.ins_stables WHERE ${db} UNION ALL SELECT table_name AS name, table_comment AS \`comment\` FROM information_schema.ins_tables WHERE ${db} AND stable_name IS NULL`;
    }
    showViews(): string { return null; }
    showColumns(schema: string, table: string): string {
        return `SELECT col_name AS name, col_type AS \`type\` FROM information_schema.ins_columns WHERE db_name = ${this.text(schema)} AND table_name = ${this.text(table)}`;
    }
    showViewSource(): string { return null; }
    showTableSource(schema: string, table: string): string { return `SHOW CREATE TABLE ${this.id(schema)}.${this.id(table)}`; }
    showUsers(): string { return "SELECT name AS `user` FROM information_schema.ins_users"; }
    pingDataBase(schema: string): string { return schema ? `USE ${this.id(schema)}` : null; }
    tableTemplate(): string { return "CREATE TABLE [name](\n    ts TIMESTAMP,\n    [column] DOUBLE\n);"; }
    processList(): string { return "SHOW QUERIES"; }
    variableList(): string { return "SHOW LOCAL VARIABLES"; }
    statusList(): string { return "SHOW DNODES"; }
}

export class DuckDbDialect extends SqlDialect {
    private readonly here = "catalog_name = current_database()";
    showSchemas(): string { return `SELECT schema_name AS "schema" FROM information_schema.schemata WHERE ${this.here} AND schema_name NOT IN ('information_schema', 'pg_catalog') ORDER BY 1`; }
    showTables(schema: string): string { return `SELECT table_name AS "name", comment, estimated_size AS "rows" FROM duckdb_tables() WHERE database_name = current_database() AND schema_name = ${this.text(schema)} ORDER BY 1`; }
    showViews(schema: string): string { return `SELECT view_name AS "name", comment FROM duckdb_views() WHERE database_name = current_database() AND schema_name = ${this.text(schema)} AND NOT internal ORDER BY 1`; }
    showColumns(schema: string, table: string): string {
        const where = `database_name = current_database() AND schema_name = ${this.text(schema)} AND table_name = ${this.text(table)}`;
        return `SELECT column_name AS "name", data_type AS "type", CASE WHEN is_nullable THEN 'YES' ELSE 'NO' END AS "nullable", column_default AS "defaultValue", comment,
CASE WHEN column_name IN (SELECT unnest(constraint_column_names) FROM duckdb_constraints() WHERE constraint_type = 'PRIMARY KEY' AND ${where}) THEN 'PRI' END AS "key" FROM duckdb_columns() WHERE ${where} ORDER BY column_index`;
    }
    showTableSource(schema: string, table: string): string { return `SELECT sql AS "Create Table" FROM duckdb_tables() WHERE database_name = current_database() AND schema_name = ${this.text(schema)} AND table_name = ${this.text(table)}`; }
    showViewSource(schema: string, table: string): string { return `SELECT sql AS "Create View" FROM duckdb_views() WHERE database_name = current_database() AND schema_name = ${this.text(schema)} AND view_name = ${this.text(table)}`; }
    pingDataBase(schema: string): string { return schema ? `USE ${this.id(schema)}` : null; }
    showSequences(schema: string): string { return `SELECT sequence_name AS "name", last_value AS "info" FROM duckdb_sequences() WHERE database_name = current_database() AND schema_name = ${this.text(schema)} ORDER BY 1`; }
    showSequenceSource(schema: string, name: string): string { return `SELECT rtrim(sql, ';') AS "Create Sequence" FROM duckdb_sequences() WHERE database_name = current_database() AND schema_name = ${this.text(schema)} AND sequence_name = ${this.text(name)}`; }
    createDatabase(name: string): string { return `CREATE SCHEMA ${this.id(name)}`; }
    variableList(): string { return "SELECT name, value, description FROM duckdb_settings()"; }
}

/** Oracle 12 and newer. */
export class OracleDialect extends SqlDialect {
    private ddl(type: string, schema: string, name: string, column: string) { return `SELECT DBMS_METADATA.GET_DDL('${type}', ${this.text(name)}, ${this.text(schema)}) AS ${this.id(column)} FROM DUAL`; }
    private objects(schema: string, type: string) { return `SELECT object_name AS "ROUTINE_NAME" FROM all_objects WHERE owner = ${this.text(schema)} AND object_type = '${type}' ORDER BY 1`; }
    showSchemas(): string { return "SELECT username AS \"schema\" FROM all_users WHERE oracle_maintained = 'N' OR username = USER ORDER BY CASE WHEN username = USER THEN 0 ELSE 1 END, username"; }
    showTables(schema: string): string {
        return `SELECT t.table_name AS "name", c.comments AS "comment", t.num_rows AS "rows" FROM all_tables t LEFT JOIN all_tab_comments c ON c.owner = t.owner AND c.table_name = t.table_name WHERE t.owner = ${this.text(schema)} AND t.nested = 'NO' AND t.secondary = 'N' ORDER BY 1`;
    }
    showViews(schema: string): string { return `SELECT view_name AS "name" FROM all_views WHERE owner = ${this.text(schema)} ORDER BY 1`; }
    showColumns(schema: string, table: string): string {
        const where = (alias: string) => `${alias}.owner = ${this.text(schema)} AND ${alias}.table_name = ${this.text(table)}`;
        return `SELECT c.column_name AS "name", c.data_type AS "simpleType", c.data_default AS "defaultValue", m.comments AS "comment",
c.data_type || CASE WHEN c.data_type LIKE '%CHAR%' THEN '(' || c.char_length || ')' WHEN c.data_type = 'NUMBER' AND c.data_precision IS NOT NULL THEN '(' || c.data_precision || ',' || c.data_scale || ')' END AS "type",
CASE c.nullable WHEN 'Y' THEN 'YES' ELSE 'NO' END AS "nullable",
CASE WHEN EXISTS (SELECT 1 FROM all_constraints k JOIN all_cons_columns kc ON kc.owner = k.owner AND kc.constraint_name = k.constraint_name WHERE k.constraint_type = 'P' AND ${where("k")} AND kc.column_name = c.column_name) THEN 'PRI' END AS "key"
FROM all_tab_columns c LEFT JOIN all_col_comments m ON m.owner = c.owner AND m.table_name = c.table_name AND m.column_name = c.column_name WHERE ${where("c")} ORDER BY c.column_id`;
    }
    showIndex(schema: string, table: string): string { return `SELECT i.index_name AS "index_name", i.uniqueness AS "index_type", c.column_name AS "column_name" FROM all_indexes i JOIN all_ind_columns c ON c.index_owner = i.owner AND c.index_name = i.index_name WHERE i.table_owner = ${this.text(schema)} AND i.table_name = ${this.text(table)} ORDER BY 1`; }
    showProcedures(schema: string): string { return this.objects(schema, "PROCEDURE"); }
    showFunctions(schema: string): string { return this.objects(schema, "FUNCTION"); }
    showTriggers(schema: string): string { return `SELECT trigger_name AS "TRIGGER_NAME" FROM all_triggers WHERE owner = ${this.text(schema)} ORDER BY 1`; }
    showUsers(): string { return "SELECT username AS \"user\" FROM all_users ORDER BY 1"; }
    showTableSource(schema: string, name: string): string { return this.ddl("TABLE", schema, name, "Create Table"); }
    showViewSource(schema: string, name: string): string { return this.ddl("VIEW", schema, name, "Create View"); }
    showProcedureSource(schema: string, name: string): string { return this.ddl("PROCEDURE", schema, name, "Create Procedure"); }
    showFunctionSource(schema: string, name: string): string { return this.ddl("FUNCTION", schema, name, "Create Function"); }
    showTriggerSource(schema: string, name: string): string { return this.ddl("TRIGGER", schema, name, "SQL Original Statement"); }
    dropTriggerTemplate(name: string): string { return `DROP TRIGGER ${name}`; }
    buildPageSql(schema: string, table: string, pageSize: number): string { return `SELECT * FROM ${table} FETCH FIRST ${pageSize} ROWS ONLY;`; }
    pingDataBase(schema: string): string { return schema ? `ALTER SESSION SET CURRENT_SCHEMA = ${this.id(schema)}` : null; }
    createDatabase(name: string): string { return `CREATE USER ${this.id(name)} NO AUTHENTICATION QUOTA UNLIMITED ON USERS`; }
    truncateDatabase(schema: string): string { return `SELECT 'TRUNCATE TABLE "' || owner || '"."' || table_name || '"' AS "trun" FROM all_tables WHERE owner = ${this.text(schema)}`; }
    addColumn(table: string): string { return `ALTER TABLE ${table} ADD ([column] [type]);`; }
    createUser(): string { return "CREATE USER [name] IDENTIFIED BY \"[password]\";\nGRANT CONNECT, RESOURCE TO [name];"; }
    tableTemplate(): string { return "CREATE TABLE [name](\n    id NUMBER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,\n    [column] VARCHAR2(255)\n);"; }
    procedureTemplate(): string { return "CREATE OR REPLACE PROCEDURE [name] AS\nBEGIN\n    NULL;\nEND;"; }
    functionTemplate(): string { return "CREATE OR REPLACE FUNCTION [name] RETURN [type] AS\nBEGIN\n    RETURN [value];\nEND;"; }
    triggerTemplate(): string { return "CREATE OR REPLACE TRIGGER [name]\n[BEFORE/AFTER] [INSERT/UPDATE/DELETE] ON [table]\nFOR EACH ROW\nBEGIN\n    NULL;\nEND;"; }
    processList(): string { return "SELECT sid, serial#, username, status, osuser, machine, program FROM v$session WHERE type = 'USER'"; }
    variableList(): string { return "SELECT name, value, description FROM v$parameter ORDER BY name"; }
    statusList(): string { return "SELECT name, value FROM v$sysstat ORDER BY name"; }
}

export class CassandraDialect extends SqlDialect {
    private list(what: string, columns: Record<string, string>, keyspace: string) { return `${this.select(columns)} FROM system_schema.${what} WHERE keyspace_name = ${this.text(keyspace)}`; }
    showSchemas(): string { return `${this.select({ schema: "keyspace_name" })} FROM system_schema.keyspaces`; }
    showTables(keyspace: string): string { return this.list("tables", { name: "table_name", comment: "comment" }, keyspace); }
    showViews(keyspace: string): string { return this.list("views", { name: "view_name", comment: "comment" }, keyspace); }
    showColumns(keyspace: string, table: string): string { return `${this.list("columns", { name: "column_name", type: "type", key: "kind" }, keyspace)} AND table_name = ${this.text(table)}`; }
    showFunctions(keyspace: string): string { return this.list("functions", { ROUTINE_NAME: "function_name" }, keyspace); }
    showFunctionSource(keyspace: string, name: string): string { return `${this.list("functions", { "Create Function": "body" }, keyspace)} AND function_name = ${this.text(name)}`; }
    showTriggers(): string { return null; }
    showTableSource(keyspace: string, table: string): string { return `DESCRIBE TABLE ${this.id(keyspace)}.${this.id(table)}`; }
    showViewSource(keyspace: string, table: string): string { return `DESCRIBE MATERIALIZED VIEW ${this.id(keyspace)}.${this.id(table)}`; }
    buildPageSql(keyspace: string, table: string, pageSize: number): string { return pageRequest(`SELECT * FROM ${table}`, 0, pageSize); }
    pingDataBase(keyspace: string): string { return keyspace ? `USE ${this.id(keyspace)}` : null; }
    createDatabase(name: string): string { return `CREATE KEYSPACE ${this.id(name)} WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1}`; }
    addColumn(table: string): string { return `ALTER TABLE ${table} ADD [column] [type];`; }
    tableTemplate(): string { return "CREATE TABLE [name](\n    id uuid PRIMARY KEY,\n    [column] text\n);"; }
    processList(): string { return "SELECT * FROM system_views.clients"; }
    variableList(): string { return "SELECT * FROM system_views.settings"; }
}

/** Labels are the tables, relationship types the views. The names of the latter are written [:LIKE_THIS]. */
export class Neo4jDialect extends SqlDialect {
    protected readonly quote = "`";
    showSchemas(): string { return "SHOW DATABASES YIELD name, type WHERE type <> 'system' RETURN DISTINCT name AS schema"; }
    showTables(): string { return "CALL db.labels() YIELD label RETURN label AS name ORDER BY name"; }
    showViews(): string { return "CALL db.relationshipTypes() YIELD relationshipType RETURN '[:' + relationshipType + ']' AS name ORDER BY name"; }
    showColumns(database: string, name: string): string {
        const type = /^\[:(.*)\]$/.exec(name)?.[1];
        return type == null
            ? `CALL db.schema.nodeTypeProperties() YIELD nodeLabels, propertyName, propertyTypes, mandatory WITH * WHERE ${this.text(name).replace(/''/g, "\\'")} IN nodeLabels AND propertyName IS NOT NULL RETURN propertyName AS name, head(collect(propertyTypes[0])) AS type, CASE WHEN all(m IN collect(mandatory) WHERE m) THEN 'NO' ELSE 'YES' END AS nullable`
            : `CALL db.schema.relTypeProperties() YIELD relType, propertyName, propertyTypes, mandatory WITH * WHERE relType = ${`':${this.id(type)}'`} AND propertyName IS NOT NULL RETURN propertyName AS name, propertyTypes[0] AS type, CASE WHEN mandatory THEN 'NO' ELSE 'YES' END AS nullable`;
    }
    showViewSource(): string { return null; }
    /** The table comes quoted when its name needs it. */
    buildPageSql(database: string, table: string, pageSize: number): string {
        const type = /^`?\[:(.*?)\]`?$/.exec(table)?.[1];
        return type == null ? `MATCH (n:${table}) RETURN n LIMIT ${pageSize}` : `MATCH ()-[r:${this.id(type)}]->() RETURN r LIMIT ${pageSize}`;
    }
    countSql(database: string, table: string): string { return `MATCH (n:${table}) RETURN count(n) AS count`; }
    pingDataBase(database: string): string { return database ? `USE ${this.id(database)}` : null; }
    showUsers(): string { return "SHOW USERS YIELD user"; }
    tableTemplate(): string { return "CREATE (n:[Label] {id: 1}) RETURN n;"; }
    processList(): string { return "SHOW TRANSACTIONS"; }
    variableList(): string { return "SHOW SETTINGS YIELD name, value, description"; }
}

/** The first page needs the order of the next ones, see DorisPageService. */
export class DorisDialect extends MysqlDialect {
    buildPageSql(_: string, table: string, pageSize: number): string { return `SELECT * FROM ${table} ORDER BY 1 LIMIT ${pageSize};`; }
}
