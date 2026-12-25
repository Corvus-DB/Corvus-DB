import { SqlDialect } from "./sqlDialect";

export class MssqlDIalect extends SqlDialect {
    variableList(): string { return "SELECT name, CAST(value_in_use AS bigint) AS value, CAST(minimum AS bigint) AS minimum, CAST(maximum AS bigint) AS maximum, description FROM sys.configurations ORDER BY name"; }
    statusList(): string { return "SELECT RTRIM(counter_name) AS counter, RTRIM(instance_name) AS instance, cntr_value AS value, RTRIM(object_name) AS object FROM sys.dm_os_performance_counters ORDER BY object_name, counter_name, instance_name"; }
    processList(): string {
        return `SELECT s.session_id AS [Id], s.login_name AS [User], s.host_name AS [Host], DB_NAME(s.database_id) AS [Database], s.program_name AS [Program], COALESCE(r.status, s.status) AS [State],
    r.wait_type AS [Waits for], NULLIF(r.blocking_session_id, 0) AS [Blocked by], r.total_elapsed_time / 1000 AS [Seconds], t.text AS [Query]
FROM sys.dm_exec_sessions s LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id OUTER APPLY sys.dm_exec_sql_text(r.sql_handle) t
WHERE s.is_user_process = 1 AND s.session_id <> @@SPID ORDER BY s.session_id`;
    }
    counters(): string {
        const counter = (name: string, instance = "") => `(SELECT SUM(cntr_value) FROM sys.dm_os_performance_counters WHERE counter_name = '${name}'${instance && ` AND instance_name = '${instance}'`})`;
        return `SELECT (SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE is_user_process = 1) AS connected,
    (SELECT COUNT(*) FROM sys.dm_exec_requests r JOIN sys.dm_exec_sessions s ON s.session_id = r.session_id WHERE s.is_user_process = 1 AND r.session_id <> @@SPID) AS running,
    (SELECT COUNT(*) FROM sys.dm_exec_requests WHERE blocking_session_id <> 0) AS blocked,
    ${counter("Batch Requests/sec")} AS batches, ${counter("Transactions/sec", "_Total")} AS transactions, ${counter("Page reads/sec")} AS loaded, ${counter("Page writes/sec")} AS written`;
    }
    /** It has no way to stop only the query. */
    endSql(id: number, what: "query" | "session"): string { return what == "session" ? `KILL ${id}` : null; }
    addColumn(table: string): string {
        return `ALTER TABLE
        ${table} 
    ADD 
        [column] [type];`;
    }
    createUser(): string {
        return `CREATE LOGIN [name] WITH PASSWORD = 'password'`;
    }
    updateColumn(table: string, column: string, type: string, comment: string, nullable: string): string {
        const defaultDefinition = nullable == "YES" ? "NULL":"NOT NULL" ;
        comment = comment ? ` comment '${comment}'` : "";
        return `EXEC sp_rename '${table}.${column}', '${column}', 'COLUMN'
ALTER TABLE ${table} ALTER COLUMN ${column} ${type} ${defaultDefinition};
`;
    }
    showUsers(): string {
        return `SELECT name [user] from sys.database_principals where type='S'`
    }
    truncateDatabase(database: string): string {
        return `SELECT Concat('TRUNCATE TABLE [',table_schema,'].[',TABLE_NAME, '];') trun FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE'  AND TABLE_SCHEMA='${database}'`
    }
    createDatabase(database: string): string {
        return `create database ${database}`;
    }
    showTableSource(database: string, table: string): string {
        return ``
    }
    showViewSource(database: string, table: string): string {
        return `SELECT definition 'Create View' FROM sys.sql_modules WHERE object_id = OBJECT_ID('${database}.${table}');`
    }
    showProcedureSource(database: string, name: string): string {
        return `SELECT definition 'Create Procedure','${database}.${name}' "Procedure" FROM sys.sql_modules WHERE object_id = OBJECT_ID('${database}.${name}');`
    }
    showFunctionSource(database: string, name: string): string {
        return `SELECT definition 'Create Function','${database}.${name}' "Function" FROM sys.sql_modules WHERE object_id = OBJECT_ID('${database}.${name}');`
    }
    showTriggerSource(database: string, name: string): string {
        return `SELECT definition 'SQL Original Statement','${database}.${name}' "Trigger" FROM sys.sql_modules WHERE object_id = OBJECT_ID('${database}.${name}');`
    }
    /**
     * remove extra、COLUMN_COMMENT(comment)、COLUMN_KEY(key)
     * mssql table column has primary and unique in same column, so it occur duplicate column.
     */
    showColumns(database: string, table: string): string {
        const id = `OBJECT_ID(QUOTENAME('${database}') + '.' + QUOTENAME('${table}'))`;
        return `SELECT c.COLUMN_NAME "name", c.DATA_TYPE "simpleType", c.DATA_TYPE "type", c.IS_NULLABLE nullable, c.CHARACTER_MAXIMUM_LENGTH "maxLength", c.COLUMN_DEFAULT "defaultValue", '' "comment",
        CASE WHEN COLUMNPROPERTY(${id}, c.COLUMN_NAME, 'IsIdentity') = 1 THEN 'identity' WHEN COLUMNPROPERTY(${id}, c.COLUMN_NAME, 'IsComputed') = 1 THEN 'generated' END "extra",
        CASE k.pk WHEN 1 THEN 'PRIMARY KEY' WHEN 0 THEN 'UNIQUE' END "key" FROM INFORMATION_SCHEMA.COLUMNS c
        LEFT JOIN (SELECT COL_NAME(ic.object_id, ic.column_id) name, MAX(CAST(i.is_primary_key AS int)) pk FROM sys.indexes i
            JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0
            WHERE i.object_id = ${id} AND (i.is_primary_key = 1 OR i.is_unique_constraint = 1) GROUP BY ic.object_id, ic.column_id) k ON k.name = c.COLUMN_NAME
        WHERE c.TABLE_SCHEMA = '${database}' AND c.TABLE_NAME = '${table}' ORDER BY c.ORDINAL_POSITION`;
    }
    showTriggers(database: string): string {
        return `SELECT t.name TRIGGER_NAME FROM SYS.OBJECTS t INNER JOIN sys.schemas s ON t.schema_id = s.schema_id WHERE TYPE = 'TR' and s.name='${database}'`;
    }
    showProcedures(database: string): string {
        return `SELECT ROUTINE_NAME FROM INFORMATION_SCHEMA.ROUTINES WHERE SPECIFIC_SCHEMA = '${database}' and ROUTINE_TYPE='PROCEDURE'`;
    }
    showFunctions(database: string): string {
        return `SELECT ROUTINE_NAME FROM INFORMATION_SCHEMA.ROUTINES WHERE SPECIFIC_SCHEMA = '${database}' and ROUTINE_TYPE='FUNCTION'`;
    }
    showSequences(database: string): string { return `SELECT name, CAST(current_value AS varchar(40)) info FROM sys.sequences WHERE SCHEMA_NAME(schema_id) = ${this.text(database)} ORDER BY name`; }
    showSequenceSource(database: string, name: string): string {
        const number = (column: string) => `CAST(${column} AS varchar(40))`;
        return `SELECT CONCAT('CREATE SEQUENCE ', QUOTENAME(SCHEMA_NAME(schema_id)), '.', QUOTENAME(name), ' AS ', TYPE_NAME(user_type_id), ' START WITH ', ${number("start_value")}, ' INCREMENT BY ', ${number("increment")}, ' MINVALUE ', ${number("minimum_value")}, ' MAXVALUE ', ${number("maximum_value")}, CASE is_cycling WHEN 1 THEN ' CYCLE' END) "Create Sequence" FROM sys.sequences WHERE SCHEMA_NAME(schema_id) = ${this.text(database)} AND name = ${this.text(name)}`;
    }
    showViews(database: string): string {
        return `SELECT name FROM sys.all_views t where SCHEMA_NAME(t.schema_id)='${database}' order by name`;
    }
    buildPageSql(database: string, table: string, pageSize: number): string {
        return `SELECT TOP ${pageSize} * FROM ${database}.${table};`;
    }
    countSql(database: string, table: string): string {
        return `SELECT count(*) count FROM ${database}.${table};`;
    }
    showTables(database: string): string {
        return `SELECT TABLE_NAME 'name'
      FROM
        INFORMATION_SCHEMA.TABLES t
      WHERE
        TABLE_TYPE = 'BASE TABLE'
        AND TABLE_SCHEMA = '${database}' order by TABLE_NAME`
    //     return `SELECT
    //     TABLE_NAME 'name',ds.row_count rows
    //   FROM
    //     INFORMATION_SCHEMA.TABLES t
    //     join sys.dm_db_partition_stats ds on ds.object_id = object_id(t.TABLE_SCHEMA+ '.'+ t.TABLE_NAME)
    //     and ds.index_id IN (0, 1)
    //   WHERE
    //     TABLE_TYPE = 'BASE TABLE'
    //     AND TABLE_SCHEMA = '${database}' order by TABLE_NAME`
    }
    showDatabases(){
        return "SELECT name 'Database' FROM sys.databases"
    }
    showSchemas(): string {
        return "SELECT SCHEMA_NAME [schema] FROM INFORMATION_SCHEMA.SCHEMATA"
    }
    tableTemplate(): string {
        return `CREATE TABLE [name](  
    id int NOT NULL primary key,
    create_time DATETIME,
    update_time DATETIME,
    [column] varchar(255)
);
EXECUTE sp_addextendedproperty N'MS_Description', '[table_comment]', N'user', N'dbo', N'table', N'[table_name]', NULL, NULL;
EXECUTE sp_addextendedproperty N'MS_Description', '[column_comment]', N'user', N'dbo', N'table', N'[table_name]', N'column', N'[column_name]';
`
    }
    viewTemplate(): string {
        return `CREATE
VIEW [name]
AS
(SELECT * FROM ...);`
    }
    procedureTemplate(): string {
        return `CREATE
PROCEDURE [name]
AS
BEGIN

END;`;
    }
    triggerTemplate(): string {
        return `CREATE TRIGGER [name] 
ON [table]
[INSTEAD OF/AFTER] [INSERT/UPDATE/DELETE]
AS
BEGIN

END;`
    }
    functionTemplate(): string {
        return `CREATE FUNCTION [name]() RETURNS [TYPE]
BEGIN
    return [value];
END;`
    }
}