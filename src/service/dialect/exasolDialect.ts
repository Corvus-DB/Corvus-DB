import { SqlDialect } from "./sqlDialect";

export class ExasolDialect extends SqlDialect {
    showSchemas(): string { return `${this.select({ schema: "SCHEMA_NAME" })} FROM SYS.EXA_SCHEMAS ORDER BY 1`; }
    showTables(schema: string): string {
        return `${this.select({ name: "TABLE_NAME", comment: "TABLE_COMMENT", rows: "TABLE_ROW_COUNT" })} FROM SYS.EXA_ALL_TABLES WHERE TABLE_SCHEMA = ${this.text(schema)} ORDER BY 1`;
    }
    showViews(schema: string): string {
        return `${this.select({ name: "VIEW_NAME", comment: "VIEW_COMMENT" })} FROM SYS.EXA_ALL_VIEWS WHERE VIEW_SCHEMA = ${this.text(schema)} ORDER BY 1`;
    }
    showColumns(schema: string, table: string): string {
        return `${this.select({ name: "c.COLUMN_NAME", type: "c.COLUMN_TYPE", nullable: "CASE WHEN c.COLUMN_IS_NULLABLE THEN 'YES' ELSE 'NO' END", defaultValue: "c.COLUMN_DEFAULT", comment: "c.COLUMN_COMMENT", key: "k.CONSTRAINT_TYPE" })}
FROM SYS.EXA_ALL_COLUMNS c LEFT JOIN SYS.EXA_ALL_CONSTRAINT_COLUMNS k ON k.CONSTRAINT_TYPE = 'PRIMARY KEY' AND k.CONSTRAINT_SCHEMA = c.COLUMN_SCHEMA AND k.CONSTRAINT_TABLE = c.COLUMN_TABLE AND k.COLUMN_NAME = c.COLUMN_NAME
WHERE c.COLUMN_SCHEMA = ${this.text(schema)} AND c.COLUMN_TABLE = ${this.text(table)} ORDER BY c.COLUMN_ORDINAL_POSITION`;
    }
    showUsers(): string { return `${this.select({ user: "USER_NAME" })} FROM SYS.EXA_ALL_USERS ORDER BY 1`; }
    /** Exasol's procedures are scripts. */
    showProcedures(schema: string): string { return `${this.select({ ROUTINE_NAME: "SCRIPT_NAME" })} FROM SYS.EXA_ALL_SCRIPTS WHERE SCRIPT_SCHEMA = ${this.text(schema)} ORDER BY 1`; }
    showFunctions(schema: string): string { return `${this.select({ ROUTINE_NAME: "FUNCTION_NAME" })} FROM SYS.EXA_ALL_FUNCTIONS WHERE FUNCTION_SCHEMA = ${this.text(schema)} ORDER BY 1`; }
    showViewSource(schema: string, name: string): string { return `${this.select({ "Create View": "VIEW_TEXT" })} FROM SYS.EXA_ALL_VIEWS WHERE VIEW_SCHEMA = ${this.text(schema)} AND VIEW_NAME = ${this.text(name)}`; }
    showProcedureSource(schema: string, name: string): string { return `${this.select({ "Create Procedure": "SCRIPT_TEXT" })} FROM SYS.EXA_ALL_SCRIPTS WHERE SCRIPT_SCHEMA = ${this.text(schema)} AND SCRIPT_NAME = ${this.text(name)}`; }
    showFunctionSource(schema: string, name: string): string { return `${this.select({ "Create Function": "FUNCTION_TEXT" })} FROM SYS.EXA_ALL_FUNCTIONS WHERE FUNCTION_SCHEMA = ${this.text(schema)} AND FUNCTION_NAME = ${this.text(name)}`; }

    pingDataBase(schema: string): string { return schema ? `USE ${this.id(schema)}` : null; }
    createDatabase(schema: string): string { return `CREATE SCHEMA ${this.id(schema)}`; }
    createUser(): string { return "CREATE USER user_name IDENTIFIED BY \"password\";"; }
    processList(): string { return "SELECT SESSION_ID, USER_NAME, STATUS, COMMAND_NAME, DURATION, ACTIVITY FROM SYS.EXA_ALL_SESSIONS"; }
    variableList(): string { return "SELECT PARAMETER_NAME, SESSION_VALUE, SYSTEM_VALUE FROM SYS.EXA_PARAMETERS ORDER BY 1"; }
}
