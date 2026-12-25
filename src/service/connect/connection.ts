import { EventEmitter } from "events";
import { FieldInfo } from "@/common/typeDef";
import * as sqlstring from 'sqlstring';

export abstract class IConnection {
    public dumpMode: boolean = false;
    public dead: boolean = false;
    /** What was changed is held back until a commit, see Transactions. An error must not end the connection then. */
    public inTransaction = false;
    /** Changes when the server is reached through another connection than before. */
    public get session(): unknown { return this; }
    abstract query(sql: string, callback?: queryCallback): void | EventEmitter;
    abstract query(sql: string, values: any, callback?: queryCallback): void | EventEmitter;
    abstract connect(callback: (err: Error) => void): void;
    abstract beginTransaction(callback: (err: Error) => void): void;
    abstract rollback(): void | Promise<unknown>;
    /** Rejects when the server did not keep the changes. */
    abstract commit(): void | Promise<unknown>;
    /** How to set a mark in an open transaction, and how to go back to it. */
    get savepoint(): [string, string] { return ["SAVEPOINT corvusDB", "ROLLBACK TO SAVEPOINT corvusDB"]; }
    /** For clients without a session: runs all statements in one transaction. */
    runScript?(statements: string[]): Promise<unknown>;
    /** Stops the running query and keeps the connection. */
    cancel?(): Promise<unknown>;
    abstract end(): void;
    abstract isAlive(): boolean;
    convertToDump(row: any): any {
        for (const key in row) {
            const element = row[key];
            if (element == null) {
                row[key] = 'NULL'
            } else {
                row[key] = sqlstring.escape(element)
            }
        }
        return row;
    }
}


/**
 * fieldInfo, need name/orgTable
 */
/** Thrown by a commit that ended the transaction without keeping it. */
export class RolledBack extends Error { }

export type queryCallback = (err: Error | null, results?: any, fields?: FieldInfo[], total?: number) => void;

export interface QueryFunction {

    (options: string, callback?: queryCallback);

    (options: string, values: any, callback?: queryCallback);
}


