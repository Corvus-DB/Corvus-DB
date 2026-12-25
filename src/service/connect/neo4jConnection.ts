import neo4j, { Driver, isNode, isPath, isRelationship } from "neo4j-driver";
import type { Node } from "@/model/interface/node";
import { QueryRows, SimpleConnection } from "./simpleConnection";
import { parseUse } from "./statelessConnection";

export class Neo4jConnection extends SimpleConnection {
    private driver: Driver;
    private database: string;

    constructor(private readonly node: Node) { super(); }

    protected open() {
        const { host, port, user, password, options, connectTimeout } = this.node;
        const url = /^(bolt|neo4j)(\+s|\+ssc)?:\/\//.test(host) ? host : `bolt${options?.encrypted ? "+s" : ""}://${host}:${port}`;
        this.driver = neo4j.driver(url, user ? neo4j.auth.basic(user, password ?? "") : undefined, {
            useBigInt: true, connectionTimeout: connectTimeout || 5000, connectionAcquisitionTimeout: 10_000, userAgent: "corvusDB",
        } as any);
        return this.driver.verifyConnectivity();
    }

    protected async run(cypher: string): Promise<QueryRows> {
        const use = parseUse(cypher.replace(/^:/, ""));
        if (use) {
            this.database = use.at(-1);
            return { affectedRows: 0 };
        }
        const session = this.driver.session({ database: this.database || this.node.database || undefined });
        try {
            const { records, summary } = await session.run(cypher);
            const keys = records[0]?.keys as string[] ?? [];
            if (!records.length && summary.counters.containsUpdates()) {
                const { nodesCreated, nodesDeleted, relationshipsCreated, relationshipsDeleted, propertiesSet, labelsAdded, labelsRemoved } = summary.counters.updates();
                return { affectedRows: nodesCreated + nodesDeleted + relationshipsCreated + relationshipsDeleted || propertiesSet || labelsAdded + labelsRemoved };
            }
            const rows = records.map(record => {
                const row = Object.fromEntries(keys.map(key => [key, decode(record.get(key))]));
                // RETURN n is a table of the node's properties
                const only = keys.length == 1 && record.get(keys[0]);
                return isNode(only) || isRelationship(only) ? row[keys[0]] as Record<string, unknown> : row;
            });
            return { rows, fields: [...new Set(rows.flatMap(row => Object.keys(row)))] };
        } finally {
            await session.close();
        }
    }

    protected close() { return this.driver?.close(); }
}

function decode(value: any): unknown {
    if (value == null || typeof value != "object") return value;
    if (Array.isArray(value)) return value.map(decode);
    if (isNode(value)) return { _id: value.elementId, _labels: value.labels.join(":"), ...decodeAll(value.properties) };
    if (isRelationship(value)) return { _id: value.elementId, _type: value.type, _from: value.startNodeElementId, _to: value.endNodeElementId, ...decodeAll(value.properties) };
    if (isPath(value)) return value.segments.flatMap(({ start, relationship, end }, i) => [...i ? [] : [decode(start)], decode(relationship), decode(end)]);
    if (value.constructor == Object) return decodeAll(value);
    if (value instanceof Uint8Array) return value;
    return value.toString(); // dates, times, durations and points
}
const decodeAll = (properties: object) => Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, decode(value)]));
