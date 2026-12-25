import * as fs from "fs";
import { Node } from "@/model/interface/node";
import { Client, ClientConfig, FieldDef, QueryArrayResult, types } from "pg";
import { DatabaseType } from "@/shared/servers";
import { literal, quoteText } from "@/shared/sql";
import { IConnection, queryCallback, RolledBack } from "./connection";
import { EventEmitter } from "events";

/**
 * https://www.npmjs.com/package/pg
 */
export class PostgreSqlConnection extends IConnection {
    private client: Client;
    private config: ClientConfig;
    constructor(node: Node) {
        super()
        let config = {
            host: node.host, port: node.port,
            user: node.user, password: node.password,
            database: node.database,
            connectionTimeoutMillis: node.connectTimeout || 5000,
            statement_timeout: node.requestTimeout || 10000,
        } as ClientConfig;
        if (node.useSSL) {
            config.ssl = {
                rejectUnauthorized: false,
                ca: (node.caPath) ? fs.readFileSync(node.caPath) : null,
                cert: (node.clientCertPath) ? fs.readFileSync(node.clientCertPath) : null,
                key: (node.clientKeyPath) ? fs.readFileSync(node.clientKeyPath) : null,
            }
        }
        this.config = config;
        this.client = this.createClient(config);
    }
    async cancel() {
        const other = this.createClient(this.config);
        await other.connect();
        try { await other.query(`SELECT pg_cancel_backend(${Number((this.client as any).processID)})`); } finally { other.end(); }
    }
    protected createClient(config: ClientConfig): Client {
        return new Client(config);
    }
    isAlive(): boolean {
        const temp = this.client as any;
        return !this.dead && temp._connected && !temp._ending && temp._queryable;
    }
    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: any, callback?: queryCallback): void;
    query(sql: any, values?: any, callback?: any) {

        if (!callback && values instanceof Function) {
            callback = values;
        }
        const event = new EventEmitter()
        this.client.query(sql, (err, res) => {
            if (err) {
                if (!this.inTransaction) this.end() // before the callback: it may ask for the next connection
                if(callback) callback(err)
                if (!callback) event.emit("error", err.message)
            } else if (!callback) {
                if (res.rows.length == 0) {
                    event.emit("end")
                }
                for (let i = 1; i <= res.rows.length; i++) {
                    const row = res.rows[i - 1];
                    event.emit("result", dumped(row as any, res.fields), res.rows.length == i)
                }
            } else {
                if (res instanceof Array) {
                    callback(null, res.map(row => this.adaptResult(row)), res.map(row => row.fields))
                } else {
                    callback(null, this.adaptResult(res), res.fields)
                }
            }
        })
        return event;
    }
    
    adaptResult(res: QueryArrayResult<any>) {
        // EXPLAIN has rows too. What RETURNING gives is not shown: a refresh of it would run the change again
        if (res.command != 'SELECT' && res.command != 'SHOW' && (!res.fields?.length || /^(INSERT|UPDATE|DELETE|MERGE)$/.test(res.command))) {
            return { affectedRows: res.rowCount }
        }
        return res.rows;
    }

    connect(callback: (err: Error) => void): void {
        this.client.connect(err => {
            callback(err)
            if (!err) {
                this.client.on("error", () => this.end())
                this.client.on("end", () => { this.dead = true })
            }
        })
    }
    async beginTransaction(callback: (err: Error) => void) {
        this.client.query("BEGIN", callback)
    }
    async rollback() {
        await this.client.query("ROLLBACK")
    }
    async commit() {
        const { command } = await this.client.query("COMMIT")
        if (command == "ROLLBACK") throw new RolledBack("A statement of the transaction failed, so the server rolled all of it back.")
    }
    end(): void {
        this.dead = true;
        this.client.end()
    }



}

/** The values of a row as they go into a backup. */
function dumped(row: Record<string, unknown>, fields: FieldDef[]) {
    return Object.fromEntries(fields.map(({ name, dataTypeID }) => {
        const value = row[name];
        return [name, typeof value == "string" ? quoteText(value, DatabaseType.PG) : literal(value, Array.isArray(value) && dataTypeID != TypeId.JSONB ? "ARRAY" : "", DatabaseType.PG)];
    }));
}

enum TypeId {
    BOOL = 16,
    BYTEA = 17,
    CHAR = 18,
    INT8 = 20,
    INT2 = 21,
    INT4 = 23,
    REGPROC = 24,
    TEXT = 25,
    OID = 26,
    TID = 27,
    XID = 28,
    CID = 29,
    JSON = 114,
    XML = 142,
    PG_NODE_TREE = 194,
    SMGR = 210,
    PATH = 602,
    POLYGON = 604,
    CIDR = 650,
    FLOAT4 = 700,
    FLOAT8 = 701,
    ABSTIME = 702,
    RELTIME = 703,
    TINTERVAL = 704,
    CIRCLE = 718,
    MACADDR8 = 774,
    MONEY = 790,
    MACADDR = 829,
    INET = 869,
    ACLITEM = 1033,
    BPCHAR = 1042,
    VARCHAR = 1043,
    DATE = 1082,
    TIME = 1083,
    TIMESTAMP = 1114,
    TIMESTAMPTZ = 1184,
    INTERVAL = 1186,
    TIMETZ = 1266,
    BIT = 1560,
    VARBIT = 1562,
    NUMERIC = 1700,
    REFCURSOR = 1790,
    REGPROCEDURE = 2202,
    REGOPER = 2203,
    REGOPERATOR = 2204,
    REGCLASS = 2205,
    REGTYPE = 2206,
    UUID = 2950,
    TXID_SNAPSHOT = 2970,
    PG_LSN = 3220,
    PG_NDISTINCT = 3361,
    PG_DEPENDENCIES = 3402,
    TSVECTOR = 3614,
    TSQUERY = 3615,
    GTSVECTOR = 3642,
    REGCONFIG = 3734,
    REGDICTIONARY = 3769,
    JSONB = 3802,
    REGNAMESPACE = 4089,
    REGROLE = 4096
}

types.setTypeParser(TypeId.TIMESTAMP, (val) => val)
types.setTypeParser(TypeId.TIMESTAMPTZ, (val) => val)
types.setTypeParser(TypeId.DATE, (val) => val)
types.setTypeParser(TypeId.JSON, (val) => val)
/** Its text when a number has more digits than javascript keeps: saving it would change them. */
types.setTypeParser(TypeId.JSONB, text => /[\d.]{16,}|\d[eE]/.test(text.replace(/"(?:[^"\\]|\\.)*"/g, "")) ? text : JSON.parse(text))
// as the server writes them: pg makes objects of these, which cannot be saved again
const POINT = 600, TIME_ZONES = 1185, TEXTS = 1009
for (const type of [TypeId.INTERVAL, POINT, TypeId.CIRCLE]) types.setTypeParser(type as number, text => text)
// arrays of numerics, bytes, json, points, dates, timestamps with and without time zone, intervals and jsonb: lists of texts
for (const list of [1231, 1001, 199, 1017, 1182, 1115, TIME_ZONES, 1187, 3807]) types.setTypeParser(list, types.getTypeParser(TEXTS as number))
