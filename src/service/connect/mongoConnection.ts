import * as fs from "fs";
import { Node } from "@/model/interface/node";
import { Binary, MongoClient, MongoClientOptions, ObjectId as MObjectId } from "mongodb";
import { IConnection, queryCallback } from "./connection";

export class MongoConnection extends IConnection {
    private conneted: boolean;
    private client: MongoClient;
    private option: MongoClientOptions;
    constructor(private node: Node) {
        super()
        this.option = {
            connectTimeoutMS: this.node.connectTimeout || 5000, waitQueueTimeoutMS: this.node.requestTimeout,
            ssl: this.node.useSSL, sslValidate: false,
            sslCert: (node.clientCertPath) ? fs.readFileSync(node.clientCertPath) : null,
            sslKey: (node.clientKeyPath) ? fs.readFileSync(node.clientKeyPath) : null,
        } as MongoClientOptions;
    }

    connect(callback: (err: Error) => void): void {
        const { useConnectionString, srv } = this.node;
        // connections saved by old versions have only the url
        let url = useConnectionString === false ? null : this.node.connectionUrl;
        if (url) {
          this.option = { useNewUrlParser: true, connectTimeoutMS: this.option.connectTimeoutMS, serverSelectionTimeoutMS: this.option.connectTimeoutMS } as MongoClientOptions
        } else {
          const address = srv ? this.node.host : `${this.node.host}:${this.node.port}`, scheme = srv ? "mongodb+srv" : "mongodb";
          url = `${scheme}://${address}`;
          if (this.node.user || this.node.password) {
            const escapedUser = encodeURIComponent(this.node.user)
            const escapedPassword = encodeURIComponent(this.node.password)
            url = `${scheme}://${escapedUser}:${escapedPassword}@${address}`;
          }
        }
        MongoClient.connect(url, this.option, (err, client) => {
          if (!err) {
            this.client = client;
            this.conneted = true;
          }
          callback(err)
        })
      }

    run(callback: (client: MongoClient) => void) {

        callback(this.client)
    }


    beginTransaction(callback: (err: Error) => void): void {
    }
    rollback(): void {
    }
    commit(): void {
    }
    end(): void {
        this.conneted = false;
        this.client?.close().catch(() => { });
    }
    isAlive(): boolean {
        return this.conneted && this.client && this.client.isConnected();
    }

    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: any, callback?: queryCallback): void;
    async query(sql: any, values?: any, callback?: any) {
        if (!callback && values instanceof Function) {
            callback = values;
        }
        if (sql == 'show dbs') {
            this.client.db().admin().listDatabases().then((res) => {
                callback(null, res.databases.map((db: any) => ({ Database: db.name })))
            }, callback)
        } else {
            try {
                const result = await new Function('client', 'ObjectID', 'return client.' + sql)(this.client, ObjectID)
                if (result == null) {
                    callback(null)
                } else if (Number.isInteger(result)) {
                    callback(null, result)
                } else if (result.insertedCount != undefined) {
                    callback(null, { affectedRows: result.insertedCount })
                } else if (result.modifiedCount != undefined) {
                    callback(null, { affectedRows: result.modifiedCount })
                } else if (result.deletedCount != undefined) {
                    callback(null, { affectedRows: result.deletedCount })
                } else {
                    const { rows, fields } = documentsOf(Array.isArray(result) ? result : [result]);
                    callback(null, rows, fields);
                }
            } catch (error) {
                callback(error)
            }
        }
    }

}

function ObjectID(objectId: string) {
    return new MObjectId(objectId)
}

const TYPES = { string: "string", number: "number", boolean: "bool", bigint: "number" };
const typeOf = (value: unknown) => Array.isArray(value) ? "array" : value instanceof Date ? "datetime" : value instanceof MObjectId ? "objectId" : value instanceof Binary || Buffer.isBuffer(value) ? "bytes" : TYPES[typeof value] ?? "object";

/** What a document holds, with the values json has no word for as `{"$oid":…}` and `{"$date":…}`. */
function inner(value: any): unknown {
    if (value instanceof MObjectId) return { $oid: String(value) };
    if (value instanceof Date) return { $date: value.toISOString() };
    if (Array.isArray(value)) return value.map(inner);
    return value && Object.getPrototypeOf(value) == Object.prototype ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, inner(one)])) : value;
}

/** Documents as rows. They need not have the same fields: there is a column for every one that occurs. */
export function documentsOf(documents: unknown[]): { rows: Record<string, unknown>[]; fields: any[] } {
    const types = new Map<string, string | undefined>();
    const rows = documents.map(document => Object.fromEntries(Object.entries(document && typeOf(document) == "object" ? document : { value: document }).map(([name, value]) => {
        types.set(name, types.get(name) ?? (value == null ? undefined : typeOf(value)));
        return [name, value instanceof MObjectId ? `ObjectID('${value}')` : value instanceof Date ? value.toISOString() : value instanceof Binary ? Buffer.from(value.buffer) : inner(value)];
    })));
    return { rows, fields: [...types].map(([name, type = "text"]) => ({ name, type, nullable: "YES" })) };
}
