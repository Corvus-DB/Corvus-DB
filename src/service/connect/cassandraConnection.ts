import { auth, Client, types } from "cassandra-driver";
import { readFileSync } from "fs";
import type { Node } from "@/model/interface/node";
import { lossless } from "./convert/lossless";
import { parsePageRequest } from "./metadata";
import { QueryRows, SimpleConnection } from "./simpleConnection";

export class CassandraConnection extends SimpleConnection {
    private client: Client;

    constructor(private readonly node: Node) { super(); }

    protected open() {
        const { host, port, user, password, useSSL, caPath, clientCertPath, clientKeyPath, options, connectTimeout, requestTimeout } = this.node;
        const file = (path: string) => path ? readFileSync(path) : undefined;
        this.client = new Client({
            contactPoints: host.split(",").map(point => /:\d+$/.test(point) ? point.trim() : `${point.trim()}:${port}`),
            localDataCenter: String(options?.datacenter || "datacenter1"),
            authProvider: user ? new auth.PlainTextAuthProvider(user, password ?? "") : undefined,
            sslOptions: useSSL ? { rejectUnauthorized: false, ca: file(caPath) as any, cert: file(clientCertPath), key: file(clientKeyPath) } : undefined,
            socketOptions: { connectTimeout: connectTimeout || 5000, readTimeout: requestTimeout || 12000 },
            encoding: { useBigIntAsLong: true, useBigIntAsVarint: true, map: Map, set: Set },
        });
        return this.client.connect();
    }

    protected async run(sql: string): Promise<QueryRows> {
        const page = parsePageRequest(sql);
        const fields: { name: string, type: any }[] = [], rows: Record<string, unknown>[] = [];
        // ponytail: cassandra has no OFFSET, later pages read the earlier ones again. Keep the page state if that gets slow.
        let state: string;
        do {
            const result = await this.client.execute(page.sql, [], { fetchSize: page.limit ? page.start + page.limit : 5000, pageState: state, prepare: false });
            if (!result.columns) return { affectedRows: 0 };
            if (!fields.length) fields.push(...result.columns.map(({ name, type }) => ({ name, type: (types as any).getDataTypeNameByCode(type) })));
            for (const row of result.rows ?? []) rows.push(Object.fromEntries(fields.map(({ name }) => [name, decode(row[name])])));
            state = result.pageState;
        } while (state && !(page.limit && rows.length >= page.start + page.limit));
        return { fields, rows: page.limit ? rows.slice(page.start, page.start + page.limit) : rows };
    }

    protected close() { return this.client?.shutdown(); }
}

/** Collections become arrays and objects, the driver's own types (uuid, inet, decimal...) text. */
function decode(value: any): unknown {
    if (value == null || typeof value != "object" || value instanceof Date || value instanceof Uint8Array) return value;
    if (Array.isArray(value)) return value.map(decode);
    if (value instanceof Set) return [...value].map(decode);
    if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [String(decode(key)), decode(item)]));
    if (value.constructor == Object) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
    return lossless(value.toString());
}
