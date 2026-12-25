import { EventEmitter } from "events";
import { FieldInfo } from "@/common/typeDef";
import { IConnection, queryCallback } from "./connection";
import { plain } from "./convert/lossless";
import { MetadataKind, parseMetadataRequest } from "./metadata";

export interface QueryRows {
    rows?: Record<string, unknown>[];
    /** Column names, or fields when the driver knows more about them. */
    fields?: (string | Partial<FieldInfo>)[];
    /** Set for statements that return no rows. */
    affectedRows?: number;
}

/** Base of the promise based drivers: implement open, run and close, the callback protocol is handled here. */
export abstract class SimpleConnection extends IConnection {

    private opened = false;

    protected abstract open(): Promise<unknown>;
    protected abstract run(sql: string): Promise<QueryRows>;
    protected close(): unknown { return null; }
    /** Answers the requests of a MetadataDialect. */
    protected metadata(kind: MetadataKind, ...args: string[]): Promise<QueryRows> { return Promise.reject(new Error("Not supported.")); }

    connect(callback: (err: Error) => void): void {
        this.open().then(() => { this.opened = true; callback(null); }, error => callback(toError(error)));
    }

    query(sql: string, values?: any, callback?: queryCallback): EventEmitter {
        if (typeof values == "function") callback = values;
        const event = new EventEmitter();
        const metadata = parseMetadataRequest(sql);
        (metadata ? this.metadata(...metadata) : this.run(sql.trim().replace(/;\s*$/, ""))).then(({ rows, fields, affectedRows }) => {
            if (affectedRows != null) {
                callback ? callback(null, { affectedRows }) : event.emit("end");
                return;
            }
            rows ??= [];
            const info = (fields ?? Object.keys(rows[0] ?? {})).map(field => typeof field == "string" ? { name: field } : field) as FieldInfo[];
            for (const row of rows) for (const key in row) row[key] = plain(row[key]);
            if (callback) return callback(null, rows, info);
            if (!rows.length) event.emit("end");
            rows.forEach((row, i) => event.emit("result", this.convertToDump(row), i == rows.length - 1));
        }, error => callback ? callback(toError(error)) : event.emit("error", toError(error).message));
        return event;
    }

    // ponytail: most of these engines have no transactions; override in the ones that do
    beginTransaction(callback: (err: Error) => void): void { callback(null); }
    commit(): void | Promise<unknown> { }
    rollback(): void | Promise<unknown> { }

    isAlive(): boolean { return this.opened && !this.dead; }

    end(): void {
        this.dead = true;
        Promise.resolve(this.close()).catch(() => { });
    }
}

/** Node wraps the reason a connection failed; show that instead of "fetch failed" or an empty message. */
function toError(error: any): Error {
    const reason = error?.cause?.errors?.[0] ?? error?.errors?.[0] ?? (error?.message == "fetch failed" ? error.cause : null) ?? error;
    return new Error(reason?.message || reason?.code || String(reason), { cause: error });
}
