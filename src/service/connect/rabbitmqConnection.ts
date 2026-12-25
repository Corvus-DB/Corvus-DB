import { HttpResourceConnection } from "./httpConnection";
import { Resource, ResourceAction, ResourceContent } from "./resourceConnection";

const QUEUES = "Queues", EXCHANGES = "Exchanges", CONNECTIONS = "Connections";
const url = encodeURIComponent;

/** The http api of the management plugin. Paths are vhost, group, name. */
export class RabbitMQConnection extends HttpResourceConnection {
    protected open() { return this.api("overview"); }

    private api<T = any>(path: string, method = "GET", json?: unknown): Promise<T> { return this.json<T>(`/api/${path}`, { method, json }); }

    async list([vhost, group]: string[]): Promise<Resource[]> {
        if (vhost == null) return (await this.api<any[]>("vhosts")).map(({ name, messages }) => ({ name, folder: true, icon: "server-environment", description: messages ? `${messages} messages` : "" }));
        if (group == null) return [QUEUES, EXCHANGES, CONNECTIONS].map(name => ({ name, folder: true }));
        if (group == QUEUES) return (await this.api<any[]>(`queues/${url(vhost)}`)).map(({ name, messages = 0, consumers = 0, type }) =>
            ({ name, icon: "inbox", description: `${messages} messages, ${consumers} consumers`, tooltip: `${name} (${type})` }));
        if (group == EXCHANGES) return (await this.api<any[]>(`exchanges/${url(vhost)}`)).map(({ name, type }) => ({ name: name || "(default)", icon: "git-merge", description: type }));
        return (await this.api<any[]>(`vhosts/${url(vhost)}/connections`)).map(({ name, user, state }) => ({ name, icon: "plug", description: `${user} ${state ?? ""}` }));
    }

    async read([vhost, group, name]: string[]): Promise<ResourceContent> {
        const kind = { [QUEUES]: `queues/${url(vhost)}/`, [EXCHANGES]: `exchanges/${url(vhost)}/`, [CONNECTIONS]: "connections/" }[group];
        return { kind: "text", language: "json", text: JSON.stringify(await this.api(kind + url(name == "(default)" ? "amq.default" : name)), null, 2) };
    }

    actions([vhost, group, name]: string[]): ResourceAction[] {
        const queue = `queues/${url(vhost ?? "")}/${url(name ?? "")}`, exchange = `exchanges/${url(vhost ?? "")}/${url(name ?? "")}`;
        const publish = async (exchange: string, routing_key: string, payload: string) => {
            const { routed } = await this.api(`exchanges/${url(vhost)}/${url(exchange)}/publish`, "POST", { properties: {}, routing_key, payload, payload_encoding: "string" });
            return routed ? "Message published." : "The message was not routed to any queue.";
        };
        if (group == QUEUES && name == null) return [{
            label: "Create queue", icon: "add", inputs: [{ prompt: "Name of the queue" }],
            run: async name => { await this.api(`queues/${url(vhost)}/${url(name)}`, "PUT", { durable: true }); },
        }];
        if (group == EXCHANGES && name == null) return [{
            label: "Create exchange", icon: "add", inputs: [{ prompt: "Name of the exchange" }, { prompt: "Type: direct, fanout, topic or headers", value: "direct" }],
            run: async (name, type) => { await this.api(`exchanges/${url(vhost)}/${url(name)}`, "PUT", { type, durable: true }); },
        }];
        if (name == null) return [];
        if (group == QUEUES) return [
            {
                label: "Get messages", icon: "eye", inputs: [{ prompt: "How many messages? They stay in the queue, marked as redelivered.", value: "50" }],
                run: async count => ({
                    kind: "rows", rows: (await this.api<any[]>(`${queue}/get`, "POST", { count: +count || 50, ackmode: "ack_requeue_true", encoding: "auto" }))
                        .map(({ payload, routing_key, exchange, redelivered, properties }) => ({ payload, routing_key, exchange, redelivered, properties })),
                }),
            },
            { label: "Publish message", icon: "send", inputs: [{ prompt: `Message for ${name}` }], run: payload => publish("amq.default", name, payload) },
            { label: "Show bindings", icon: "link", run: async () => ({ kind: "rows", rows: await this.api(`${queue}/bindings`) }) },
            {
                label: "Bind to exchange", icon: "git-merge", inputs: [{ prompt: "Exchange" }, { prompt: "Routing key", optional: true }],
                run: async (from, routing_key) => { await this.api(`bindings/${url(vhost)}/e/${url(from)}/q/${url(name)}`, "POST", { routing_key }); },
            },
            { label: "Purge", icon: "clear-all", confirm: `Delete every message in ${name}?`, run: async () => { await this.api(`${queue}/contents`, "DELETE"); } },
            { label: "Delete", icon: "trash", confirm: `Delete the queue ${name} and its messages?`, run: async () => { await this.api(queue, "DELETE"); } },
        ];
        if (group == EXCHANGES) return [
            { label: "Publish message", icon: "send", inputs: [{ prompt: "Routing key", optional: true }, { prompt: "Message" }], run: (key, payload) => publish(name == "(default)" ? "amq.default" : name, key, payload) },
            ...name == "(default)" ? [] : [
                { label: "Show bindings", icon: "link", run: async (): Promise<ResourceContent> => ({ kind: "rows", rows: await this.api(`${exchange}/bindings/source`) }) },
                { label: "Delete", icon: "trash", confirm: `Delete the exchange ${name}?`, run: async () => { await this.api(exchange, "DELETE"); } },
            ],
        ];
        return [{ label: "Close connection", icon: "debug-disconnect", confirm: `Close ${name}?`, run: async () => { await this.api(`connections/${url(name)}`, "DELETE"); } }];
    }
}
