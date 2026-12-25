import { readFileSync } from "fs";
import { Admin, ConfigResourceTypes, Consumer, Kafka, logLevel, Producer } from "kafkajs";
import type { Node } from "@/model/interface/node";
import { plain } from "./convert/lossless";
import { Resource, ResourceAction, ResourceConnection, ResourceContent } from "./resourceConnection";
import { QueryRows } from "./simpleConnection";

const TOPICS = "Topics", GROUPS = "Consumer groups", BROKERS = "Brokers";
const text = (value: Buffer | null) => value == null ? null : value.toString();

export class KafkaConnection extends ResourceConnection {
    private kafka: Kafka;
    private admin: Admin;
    private producer: Producer;

    constructor(private readonly node: Node) { super(); }

    protected async open() {
        const { host, user, password, options, useSSL, caPath, clientCertPath, clientKeyPath, connectTimeout } = this.node;
        const file = (path: string) => path ? readFileSync(path) : undefined;
        const mechanism = String(options?.mechanism || "none");
        this.kafka = new Kafka({
            clientId: "corvusDB", brokers: host.split(",").map(broker => broker.trim()).filter(Boolean), logLevel: logLevel.NOTHING,
            connectionTimeout: connectTimeout || 5000, retry: { retries: 2 },
            ssl: useSSL ? { rejectUnauthorized: false, ca: file(caPath), cert: file(clientCertPath), key: file(clientKeyPath) } : undefined,
            sasl: mechanism == "none" ? undefined : { mechanism, username: user, password } as any,
        });
        this.admin = this.kafka.admin();
        this.admin.on("admin.disconnect", () => { this.dead = true; });
        await this.admin.connect();
    }

    async list([group, name]: string[]): Promise<Resource[]> {
        if (group == null) return [TOPICS, GROUPS, BROKERS].map(name => ({ name, folder: true }));
        if (name != null) return [];
        if (group == TOPICS) {
            const { topics } = await this.admin.fetchTopicMetadata();
            return topics.map(({ name, partitions }) => ({ name, icon: "output", description: `${partitions.length} partitions` })).sort((a, b) => a.name.localeCompare(b.name));
        }
        if (group == GROUPS) return (await this.admin.listGroups()).groups.map(({ groupId }) => ({ name: groupId, icon: "organization" }));
        const { brokers, controller } = await this.admin.describeCluster();
        return brokers.map(({ nodeId, host, port }) => ({ name: `${nodeId}`, label: `${host}:${port}`, icon: "server", description: nodeId == controller ? "controller" : "" }));
    }

    async read([group, name]: string[]): Promise<ResourceContent> {
        if (group == TOPICS) return { kind: "rows", ...await this.messages(name, 100) };
        if (group == GROUPS) return { kind: "rows", ...await this.lag(name) };
        const { resources } = await this.admin.describeConfigs({ includeSynonyms: false, resources: [{ type: ConfigResourceTypes.BROKER, name }] });
        return { kind: "rows", rows: resources[0].configEntries.map(({ configName, configValue }) => ({ name: configName, value: configValue })) };
    }

    actions([group, name]: string[]): ResourceAction[] {
        if (group == TOPICS && name == null) return [{
            label: "Create topic", icon: "add", inputs: [{ prompt: "Name of the topic" }, { prompt: "Partitions", value: "1" }, { prompt: "Replication factor", value: "1" }],
            run: async (topic, partitions, replication) => { await this.admin.createTopics({ waitForLeaders: true, topics: [{ topic, numPartitions: +partitions, replicationFactor: +replication }] }); },
        }];
        if (group == TOPICS) return [
            { label: "Show latest messages", icon: "eye", inputs: [{ prompt: "How many messages?", value: "100" }], run: async count => ({ kind: "rows", ...await this.messages(name, +count || 100) }) },
            { label: "Show first messages", icon: "eye", inputs: [{ prompt: "How many messages?", value: "100" }], run: async count => ({ kind: "rows", ...await this.messages(name, +count || 100, true) }) },
            {
                label: "Produce message", icon: "send", inputs: [{ prompt: "Key", optional: true }, { prompt: "Value" }],
                run: async (key, value) => {
                    if (!this.producer) {
                        const producer = this.kafka.producer();
                        await producer.connect();
                        this.producer = producer;
                    }
                    const [{ partition, baseOffset }] = await this.producer.send({ topic: name, messages: [{ key: key || null, value }] });
                    return `Written to partition ${partition} at offset ${baseOffset}.`;
                },
            },
            {
                label: "Show partitions", icon: "list-flat", run: async () => {
                    const { topics: [{ partitions }] } = await this.admin.fetchTopicMetadata({ topics: [name] }), offsets = await this.admin.fetchTopicOffsets(name);
                    return { kind: "rows", rows: partitions.map(({ partitionId, leader, replicas, isr }) => ({ partition: partitionId, leader, replicas, isr, ...offsets.find(({ partition }) => partition == partitionId) })) };
                },
            },
            {
                label: "Show settings", icon: "settings", run: async () => {
                    const { resources } = await this.admin.describeConfigs({ includeSynonyms: false, resources: [{ type: ConfigResourceTypes.TOPIC, name }] });
                    return { kind: "rows", rows: resources[0].configEntries.map(({ configName, configValue }) => ({ name: configName, value: configValue })) };
                },
            },
            { label: "Delete", icon: "trash", confirm: `Delete the topic ${name} and all its messages?`, run: async () => { await this.admin.deleteTopics({ topics: [name] }); } },
        ];
        if (group == GROUPS && name != null) return [{ label: "Delete", icon: "trash", confirm: `Delete the consumer group ${name}?`, run: async () => { await this.admin.deleteGroups([name]); } }];
        return [];
    }

    private async lag(groupId: string): Promise<QueryRows> {
        const rows = [];
        for (const { topic, partitions } of await this.admin.fetchOffsets({ groupId })) {
            const ends = new Map((await this.admin.fetchTopicOffsets(topic)).map(({ partition, high }) => [partition, high]));
            for (const { partition, offset } of partitions) rows.push({ topic, partition, offset: BigInt(offset), end: BigInt(ends.get(partition) ?? 0), lag: BigInt(ends.get(partition) ?? 0) - BigInt(offset < "0" ? 0 : offset) });
        }
        return { rows, fields: ["topic", "partition", "offset", "end", "lag"] };
    }

    /** Reads up to `count` messages per partition, from the end or the beginning. Commits nothing. */
    private async messages(topic: string, count: number, first = false): Promise<QueryRows> {
        const fields = ["partition", "offset", "time", "key", "value", "headers"];
        const todo = new Map<number, { from: bigint, last: bigint }>();
        for (const { partition, low, high } of await this.admin.fetchTopicOffsets(topic)) {
            const from = first || BigInt(high) - BigInt(low) < count ? BigInt(low) : BigInt(high) - BigInt(count), end = first && from + BigInt(count) < BigInt(high) ? from + BigInt(count) : BigInt(high);
            if (end > from) todo.set(partition, { from, last: end - 1n });
        }
        if (!todo.size) return { rows: [], fields };
        const groupId = `corvusDB-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const consumer: Consumer = this.kafka.consumer({ groupId, retry: { retries: 2 } });
        const rows: Record<string, unknown>[] = [], pending = new Set(todo.keys());
        try {
            await consumer.connect();
            await consumer.subscribe({ topic, fromBeginning: true });
            await new Promise<void>((resolve, reject) => {
                // compacted topics and transactions leave gaps, then the last offset never comes
                let timer = setTimeout(resolve, 15_000);
                consumer.on("consumer.crash", ({ payload }) => reject(payload.error));
                consumer.run({
                    autoCommit: false, eachBatch: async ({ batch, resolveOffset, heartbeat }) => {
                        const range = todo.get(batch.partition);
                        for (const { offset, timestamp, key, value, headers } of batch.messages) {
                            const position = BigInt(offset);
                            if (range && position >= range.from && position <= range.last) {
                                rows.push({ partition: batch.partition, offset: position, time: plain(new Date(+timestamp)), key: text(key), value: text(value), headers: Object.fromEntries(Object.entries(headers ?? {}).map(([name, value]) => [name, String(value)])) });
                            }
                            resolveOffset(offset);
                        }
                        await heartbeat();
                        if (range && BigInt(batch.lastOffset()) >= range.last) pending.delete(batch.partition);
                        clearTimeout(timer);
                        if (pending.size) timer = setTimeout(resolve, 3000); else resolve();
                    },
                }).catch(reject);
                for (const [partition, { from }] of todo) consumer.seek({ topic, partition, offset: `${from}` });
            });
        } finally {
            await consumer.disconnect().catch(() => { });
            await this.admin.deleteGroups([groupId]).catch(() => { });
        }
        rows.sort((a, b) => first ? String(a.time).localeCompare(String(b.time)) : String(b.time).localeCompare(String(a.time)) || Number(b.offset as bigint) - Number(a.offset as bigint));
        return { rows: rows.slice(0, count), fields };
    }

    protected async close() { await Promise.all([this.admin?.disconnect(), this.producer?.disconnect()]); }
}
