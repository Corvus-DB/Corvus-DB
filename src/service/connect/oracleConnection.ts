import type { Connection } from "oracledb";
import type { Node } from "@/model/interface/node";
import { lossless, toRows } from "./convert/lossless";
import { QueryRows, SimpleConnection } from "./simpleConnection";
const oracledb: any = require("oracledb");

/** node-oracledb's thin mode, needs Oracle 12.1 or newer and no client libraries. */
export class OracleConnection extends SimpleConnection {
    private client: Connection;
    private transaction = false;

    constructor(private readonly node: Node) { super(); }

    protected async open() {
        const { host, port, database, user, password, connectTimeout, requestTimeout } = this.node;
        const timeout = Math.max(1, Math.round((connectTimeout || 5000) / 1000));
        this.client = await oracledb.getConnection({ user, password, connectString: `${host}:${port}/${database}?connect_timeout=${timeout}&transport_connect_timeout=${timeout}` });
        if (requestTimeout) this.client.callTimeout = requestTimeout;
        (this.client as any).on("error", () => { this.dead = true; });
    }

    protected async run(sql: string): Promise<QueryRows> {
        // PL/SQL blocks keep the semicolon that was cut off
        if (/^\s*(begin|declare|create\s+(or\s+replace\s+)?((non)?editionable\s+)?(procedure|function|trigger|package|type))\b/i.test(sql) && /\bend(\s+\w+)?$/i.test(sql)) sql += ";";
        const { metaData, rows: data, rowsAffected } = await this.client.execute<unknown[]>(sql, [], {
            autoCommit: !this.transaction, outFormat: oracledb.OUT_FORMAT_ARRAY, fetchTypeHandler,
        } as any);
        if (!metaData) return { affectedRows: rowsAffected ?? 0 };
        const { names, rows } = toRows(metaData.map(({ name }) => name), data);
        return { rows, fields: names.map((name, i) => ({ name, type: metaData[i].dbTypeName as any })) };
    }

    beginTransaction(callback: (err: Error) => void): void { this.transaction = true; callback(null); }
    commit() { this.transaction = false; return this.client.commit(); }
    rollback() { this.transaction = false; return this.client.rollback(); }
    isAlive(): boolean { return super.isAlive() && (this.client as any).isHealthy(); }
    protected close() { return this.client?.close(); }
}

function fetchTypeHandler({ dbType }: { dbType: unknown }) {
    switch (dbType) {
        case oracledb.DB_TYPE_NUMBER: return { type: oracledb.DB_TYPE_VARCHAR, converter: lossless };
        case oracledb.DB_TYPE_CLOB: case oracledb.DB_TYPE_NCLOB: return { type: oracledb.DB_TYPE_VARCHAR };
        case oracledb.DB_TYPE_BLOB: return { type: oracledb.DB_TYPE_RAW };
        default: return undefined;
    }
}
