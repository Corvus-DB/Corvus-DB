import { SqlDialect } from "./sqlDialect";

const text = (name: string) => `'${name.replace(/[\\']/g, "\\$&")}'`;

export class MongoDialect extends SqlDialect {
    showDatabases(): string { return "show dbs"; }
    buildPageSql(database: string, collection: string, pageSize: number): string { return `db(${text(database)}).collection(${text(collection)}).find({}).limit(${pageSize}).toArray()`; }
}
