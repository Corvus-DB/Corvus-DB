
/**
 * The sql one kind of server wants. The defaults are standard sql over
 * information_schema; null means the server has no such thing, and whatever
 * depends on it is left out of the tree or reported as not supported.
 */
export class SqlDialect {
    protected readonly quote: string = "\"";

    protected id(name: string): string { return this.quote + name.split(this.quote).join(this.quote + this.quote) + this.quote; }
    protected text(value: string): string { return `'${String(value).replace(/'/g, "''")}'`; }
    /** `expression AS "name"` pairs. */
    protected select(columns: Record<string, string>): string {
        return `SELECT ${Object.entries(columns).map(([name, expression]) => `${expression} AS ${this.id(name)}`).join(", ")}`;
    }

    // tree
    showDatabases(): string { return null; }
    showSchemas(): string { return `${this.select({ schema: "schema_name" })} FROM information_schema.schemata ORDER BY 1`; }
    showTables(database: string): string {
        return `${this.select({ name: "table_name" })} FROM information_schema.tables WHERE table_schema = ${this.text(database)} AND table_type NOT LIKE '%VIEW%' ORDER BY 1`;
    }
    showViews(database: string): string {
        return `${this.select({ name: "table_name" })} FROM information_schema.tables WHERE table_schema = ${this.text(database)} AND table_type LIKE '%VIEW%' ORDER BY 1`;
    }
    showColumns(database: string, table: string): string {
        return `${this.select({ name: "column_name", type: "data_type", nullable: "is_nullable", defaultValue: "column_default" })} FROM information_schema.columns`
            + ` WHERE table_schema = ${this.text(database)} AND table_name = ${this.text(table)} ORDER BY ordinal_position`;
    }
    showUsers(): string { return null; }
    showTriggers(database: string): string { return null; }
    showProcedures(database: string): string { return null; }
    showFunctions(database: string): string { return null; }
    showIndex(database: string, table: string): string { return null; }
    /** `name`, and in `info` what is worth knowing about it. */
    showEvents(database: string): string | null { return null; }
    showSequences(database: string): string | null { return null; }

    // sources, the statement is in the column "Create Table", "Create View"...
    showTableSource(database: string, table: string): string { return null; }
    showViewSource(database: string, table: string): string {
        return `${this.select({ "Create View": "view_definition" })} FROM information_schema.views WHERE table_schema = ${this.text(database)} AND table_name = ${this.text(table)}`;
    }
    showProcedureSource(database: string, name: string): string { return null; }
    showFunctionSource(database: string, name: string): string { return null; }
    showTriggerSource(database: string, name: string): string { return null; }
    showEventSource(database: string, name: string): string | null { return null; }
    showSequenceSource(database: string, name: string): string | null { return null; }

    // data, tables come quoted
    buildPageSql(database: string, table: string, pageSize: number): string { return `SELECT * FROM ${table} LIMIT ${pageSize};`; }
    countSql(database: string, table: string): string { return `SELECT count(*) count FROM ${table};`; }

    // changes
    pingDataBase(database: string): string { return null; }
    createDatabase(database: string): string { return `CREATE DATABASE ${this.id(database)}`; }
    truncateDatabase(database: string): string { return null; }
    updateColumn(table: string, column: string, type: string, comment: string, nullable: string): string {
        return `ALTER TABLE ${table} RENAME COLUMN ${column} TO [newColumnName];`;
    }
    addColumn(table: string): string { return `ALTER TABLE ${table} ADD COLUMN [column] [type];`; }
    dropTriggerTemplate(name: string): string { return `DROP TRIGGER IF EXISTS ${name}`; }

    // templates
    createUser(): string { return "CREATE USER [name];"; }
    tableTemplate(): string { return "CREATE TABLE [name](\n    id INTEGER NOT NULL,\n    [column] VARCHAR(255)\n);"; }
    viewTemplate(): string { return "CREATE VIEW [name]\nAS\nSELECT * FROM ...;"; }
    procedureTemplate(): string { return "CREATE PROCEDURE [name]() ..."; }
    triggerTemplate(): string { return "CREATE TRIGGER [name] ..."; }
    functionTemplate(): string { return "CREATE FUNCTION [name]() ..."; }

    eventTemplate(): string { return "CREATE EVENT [name]\nON SCHEDULE EVERY 1 DAY\nDO\n    [statement];"; }
    sequenceTemplate(): string { return "CREATE SEQUENCE [name] START WITH 1 INCREMENT BY 1;"; }

    // status page
    /** `simple`: for servers that only resemble the one it was written for. Needs a numeric "Id" for `endSql`. */
    processList(simple?: boolean): string { return null; }
    /** Names and numbers for the charts, see status.ts. */
    counters(): string { return null; }
    /** Stops what a session runs, or ends all of it. */
    endSql(id: number, what: "query" | "session"): string { return null; }
    variableList(): string { return null; }
    statusList(): string { return null; }
}
