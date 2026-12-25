import { SqlDialect } from "./sqlDialect";

export class PostgreSqlDialect extends SqlDialect {
    variableList(): string {
        return 'SHOW ALL'
    }
    statusList(): string {
        return `SELECT
        'db_numbackends' AS db,
        pg_stat_get_db_numbackends(datid) AS status
      FROM
        pg_stat_database
      WHERE
        datname = current_database()
      UNION ALL
      SELECT
        'db_xact_commit',
        pg_stat_get_db_xact_commit(datid)
      FROM
        pg_stat_database
      WHERE
        datname = current_database()
      UNION ALL
      SELECT
        'db_xact_rollback',
        pg_stat_get_db_xact_rollback(datid)
      FROM
        pg_stat_database
      WHERE
        datname = current_database()
      UNION ALL
      SELECT
        'db_blocks_fetched',
        pg_stat_get_db_blocks_fetched(datid)
      FROM
        pg_stat_database
      WHERE
        datname = current_database()
      UNION ALL
      SELECT
        'db_blocks_hit',
        pg_stat_get_db_blocks_hit(datid)
      FROM
        pg_stat_database
      WHERE
        datname = current_database()`
    }
    processList(simple?: boolean): string {
        const waits = simple ? "" : `
    CASE WHEN state = 'active' THEN wait_event_type END AS "Waits for", CASE WHEN wait_event_type = 'Lock' THEN array_to_string(pg_blocking_pids(pid), ', ') END AS "Blocked by",`;
        return `SELECT pid AS "Id", usename AS "User", CAST(client_addr AS text) AS "Host", datname AS "Database", application_name AS "Program", state AS "State",${waits}
    CAST(extract(epoch FROM clock_timestamp() - query_start) AS int) AS "Seconds", query AS "Query"
FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND state IS NOT NULL ORDER BY pid`;
    }
    counters(): string {
        const sessions = (where: string) => `(SELECT count(*) FROM pg_stat_activity WHERE ${where})`;
        return `SELECT ${sessions("state IS NOT NULL")} AS connected, ${sessions("state = 'active' AND pid <> pg_backend_pid()")} AS running, ${sessions("state LIKE 'idle in transaction%'")} AS waiting,
    sum(xact_commit) AS commits, sum(xact_rollback) AS rollbacks, sum(tup_inserted) AS inserted, sum(tup_updated) AS updated, sum(tup_deleted) AS deleted, sum(blks_hit) AS cached, sum(blks_read) AS loaded
FROM pg_stat_database`;
    }
    endSql(id: number, what: "query" | "session"): string { return `SELECT ${what == "query" ? "pg_cancel_backend" : "pg_terminate_backend"}(${id})`; }
    addColumn(table: string): string {
        return `ALTER TABLE
        ${table} 
    ADD 
        COLUMN [column] [type];`;
    }
    createUser(): string {
        return `CREATE USER [name] WITH PASSWORD 'password'`
    }
    updateColumn(table: string, column: string, type: string, comment: string, nullable: string): string {
        comment = comment ? ` comment '${comment}'` : "";
        return `ALTER TABLE ${table} ALTER COLUMN ${column} TYPE ${type};
ALTER TABLE ${table} ALTER RENAME COLUMN ${column} TO [newColumnName];`;
    }
    showUsers(): string {
        return `SELECT usename "user" from pg_user `;
    }
    pingDataBase(database: string): string {
        if (!database) {
            return "select 1";
        }
        // not SET SCHEMA, which CockroachDB and Redshift do not have
        return `set search_path to ${this.id(database)};`;
    }
    truncateDatabase(database: string): string {
        return `SELECT Concat('TRUNCATE TABLE "',TABLE_NAME, '";') trun FROM INFORMATION_SCHEMA.TABLES WHERE  table_schema ='${database}' AND table_type='BASE TABLE';`
    }
    createDatabase(database: string): string {
        return `create database "${database}"`;
    }
    showTableSource(database: string, table: string): string {
        return '';
        // return `SHOW CREATE TABLE "${database}"."${table}";`
    }
    showViewSource(database: string, table: string): string {
        return `SELECT CONCAT('CREATE VIEW ',table_name,'\nAS\n(',regexp_replace(view_definition,';$',''),')') "Create View",table_name,view_definition from information_schema.views where table_schema='${database}' and table_name='${table}';`
    }
    showProcedureSource(database: string, name: string): string {
        return `select pg_get_functiondef('${database}.${name}' :: regproc) "Create Procedure",'${name}' "Procedure";`;
    }
    showFunctionSource(database: string, name: string): string {
        return `select pg_get_functiondef('${database}.${name}' :: regproc) "Create Function",'${name}' "Function";`;
    }
    showTriggerSource(database: string, name: string): string {
        return `select pg_get_triggerdef(oid) "SQL Original Statement",'${database}.${name}' "Trigger" from pg_trigger where tgname = '${name}';`;
    }
    /** Which columns fill themselves. */
    protected readonly extra: string = "CASE WHEN c.is_identity = 'YES' THEN 'identity' WHEN c.is_generated = 'ALWAYS' THEN 'generated' END";
    /** The values of its enum, quoted, as MySQL has them in the type. */
    protected readonly choices: string = "(SELECT string_agg('''' || replace(e.enumlabel, '''', '''''') || '''', ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = f.atttypid)";
    showColumns(database: string, table: string): string {
        // pg_constraint and not information_schema: that shows constraints to the owner of the table only
        return `SELECT c.column_name "name", c.data_type "simpleType", COALESCE(format_type(f.atttypid, f.atttypmod), c.data_type) "type", ${this.choices} "choices", c.is_nullable "nullable", c.character_maximum_length "maxLength", c.column_default "defaultValue", '' "comment", ${this.extra} "extra",
        CASE k.type WHEN 'p' THEN 'PRIMARY KEY' WHEN 'u' THEN 'UNIQUE' END "key" FROM information_schema.columns c
        LEFT JOIN (SELECT n.nspname, t.relname, a.attname, a.atttypid, a.atttypmod FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE a.attnum > 0 AND t.relkind IN ('r', 'p', 'v', 'm', 'f')) f ON f.nspname = c.table_schema AND f.relname = c.table_name AND f.attname = c.column_name
        LEFT JOIN (SELECT n.nspname, t.relname, a.attname, min(k.contype::text) AS type FROM pg_constraint k
            JOIN pg_class t ON t.oid = k.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(k.conkey)
            WHERE k.contype IN ('p', 'u') GROUP BY n.nspname, t.relname, a.attname) k ON k.nspname = c.table_schema AND k.relname = c.table_name AND k.attname = c.column_name
        WHERE c.table_schema = '${database}' AND c.table_name = '${table.split('.')[1] ?? table}' ORDER BY c.ordinal_position;`;
    }
    showSequences(database: string): string | null {
        // those of an identity belong to its column
        return `SELECT s.sequencename "name", s.last_value "info" FROM pg_sequences s WHERE s.schemaname = ${this.text(database)} AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = (quote_ident(s.schemaname) || '.' || quote_ident(s.sequencename))::regclass AND d.deptype = 'i') ORDER BY 1`;
    }
    showSequenceSource(database: string, name: string): string {
        return `SELECT 'CREATE SEQUENCE ' || quote_ident(schemaname) || '.' || quote_ident(sequencename) || ' AS ' || data_type || ' START WITH ' || start_value || ' INCREMENT BY ' || increment_by || ' MINVALUE ' || min_value || ' MAXVALUE ' || max_value || CASE WHEN cycle THEN ' CYCLE' ELSE '' END "Create Sequence" FROM pg_sequences WHERE schemaname = ${this.text(database)} AND sequencename = ${this.text(name)}`;
    }
    showTriggers(database: string): string {
        return `SELECT TRIGGER_NAME "TRIGGER_NAME" FROM information_schema.TRIGGERS WHERE trigger_schema = '${database}'`;
    }
    showProcedures(database: string): string {
        return `SELECT ROUTINE_NAME "ROUTINE_NAME" FROM information_schema.routines WHERE ROUTINE_SCHEMA = '${database}' and ROUTINE_TYPE='PROCEDURE'`;
    }
    showFunctions(database: string): string {
        return `SELECT ROUTINE_NAME "ROUTINE_NAME" FROM information_schema.routines WHERE ROUTINE_SCHEMA = '${database}' and ROUTINE_TYPE='FUNCTION'`;
    }
    showViews(database: string): string {
        return `select table_name "name" from information_schema.tables where table_schema='${database}' and table_type='VIEW' order by "name";`
    }
    buildPageSql(database: string, table: string, pageSize: number): string {
        return `SELECT * FROM ${table} LIMIT ${pageSize};`;
    }
    countSql(database: string, table: string): string {
        return `SELECT count(*) FROM ${table};`;
    }
    showTables(database: string): string {
        return `  SELECT t.table_name "name", pg_catalog.obj_description(pgc.oid, 'pg_class') "comment"
        FROM information_schema.tables t
        JOIN pg_catalog.pg_class pgc ON t.table_name = pgc.relname 
        JOIN pg_catalog.pg_namespace pgn ON pgn.oid=pgc.relnamespace and pgn.nspname=t.table_schema
        WHERE t.table_type='BASE TABLE'
        AND t.table_schema='${database}' order by t.table_name;`
    }
    showDatabases(){
        return `SELECT datname "Database" FROM pg_database WHERE datistemplate = false;`
    }
    showSchemas(): string {
        return `select catalog_name "Database",schema_name "schema" from information_schema.schemata;`
    }
    tableTemplate(): string {
        return `CREATE TABLE [name](  
    id SERIAL NOT NULL primary key,
    create_time DATE,
    update_time DATE,
    [column] varchar(255)
);
COMMENT ON TABLE [table] IS '[comment'];
COMMENT ON COLUMN [table].[column] IS '[comment]';`
    }
    viewTemplate(): string {
        return `CREATE VIEW [name]
AS
(SELECT * FROM ...);`
    }
    procedureTemplate(): string {
        return `CREATE PROCEDURE [name]()
LANGUAGE SQL
as $$
[content]
$$`;
    }
    triggerTemplate(): string {
        return `CREATE FUNCTION [tri_fun]() RETURNS TRIGGER AS 
$body$
BEGIN
    RETURN [value];
END;
$body$ 
LANGUAGE plpgsql;

CREATE TRIGGER [name] 
[BEFORE/AFTER/INSTEAD OF] [INSERT/UPDATE/DELETE]
ON [table]
FOR EACH ROW
EXECUTE PROCEDURE [tri_fun]();`
    }
    dropTriggerTemplate(name: string) {
        return `DROP TRIGGER ${name} on [table_name]`;
    }
    functionTemplate(): string {
        return `CREATE FUNCTION [name]() 
RETURNS [type] AS $$
BEGIN
    return [type];
END;
$$ LANGUAGE plpgsql;`
    }
}

/** Its catalog is the one of PostgreSQL 8.0: identity columns are not listed there. */
export class RedshiftDialect extends PostgreSqlDialect {
    showSequences(): null { return null; }
    protected readonly extra = "NULL";
    protected readonly choices = "NULL"; // and there are no enums
}
