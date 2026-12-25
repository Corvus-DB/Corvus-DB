import { SqlDialect } from "./sqlDialect";

export class SqliTeDialect extends SqlDialect {
    showSchemas(): string { return null; }
    showTables(): string { return "SELECT name, type FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;"; }
    showViews(): string { return "SELECT name, type FROM sqlite_master WHERE type='view' ORDER BY name;"; }
    showColumns(database: string, table: string): string {
        const columns = `pragma_table_xinfo(${this.text(table)})`; // unlike table_info it has the computed ones
        return `SELECT name, type, CASE WHEN "notnull" THEN 'NO' ELSE 'YES' END nullable, dflt_value "defaultValue", CASE WHEN pk THEN 'PRI' ELSE '' END key,
            CASE WHEN hidden > 1 THEN 'generated' WHEN pk AND upper(type) = 'INTEGER' AND (SELECT count(*) FROM ${columns} WHERE pk) = 1 THEN 'auto_increment' ELSE '' END extra FROM ${columns} WHERE hidden <> 1 ORDER BY cid`;
    }
    showTableSource(database: string, table: string): string { return `SELECT sql "Create Table" FROM sqlite_master where name=${this.text(table)} and type='table';`; }
    showViewSource(database: string, table: string): string { return `SELECT sql "Create View" FROM sqlite_master where name=${this.text(table)} and type='view';`; }
    createDatabase(): string { return null; }
    tableTemplate(): string { return "CREATE TABLE [name](  \n    id INTEGER NOT NULL primary key,\n    [column] TEXT\n);"; }
}
