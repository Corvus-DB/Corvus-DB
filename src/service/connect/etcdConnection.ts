import { HttpResourceConnection } from "./httpConnection";
import { Resource, ResourceAction, ResourceContent } from "./resourceConnection";

const encode = (text: string) => Buffer.from(text).toString("base64");
const decode = (text = "") => Buffer.from(text, "base64").toString();
/** The end of the range of keys that start with the prefix, base64. */
const after = (prefix: string) => {
    const bytes = Buffer.from(prefix || "\0");
    if (!prefix) return encode("\0");
    bytes[bytes.length - 1]++; // utf-8 never contains 0xff
    return bytes.toString("base64");
};
const LIMIT = 10_000;

/** The json gateway of etcd 3.4 and newer. Keys are shown as folders, split after every slash: the path joined is the key. */
export class EtcdConnection extends HttpResourceConnection {
    protected async open() {
        const { user, password } = this.node;
        this.headers = user ? { Authorization: (await this.call("auth/authenticate", { name: user, password })).token } : {};
        await this.call("maintenance/status", {});
    }

    private call(path: string, json: unknown) { return this.json(`/v3/${path}`, { json }); }

    async list(path: string[]): Promise<Resource[]> {
        const prefix = path.join("");
        // ponytail: reads every key below the prefix, etcd cannot group them
        const { kvs = [], more } = await this.call("kv/range", { key: encode(prefix || "\0"), range_end: after(prefix), keys_only: true, limit: LIMIT });
        const names = new Map<string, number>();
        for (const { key } of kvs) {
            const name = /^[^/]*\/?/.exec(decode(key).slice(prefix.length))[0];
            if (name) names.set(name, (names.get(name) ?? 0) + 1);
        }
        return [
            ...[...names].map(([name, count]): Resource => name.endsWith("/") ? { name, folder: true, description: `${count}` } : { name }),
            ...more ? [{ name: "\0more", label: `Only the first ${LIMIT} keys are shown`, icon: "info", folder: true }] : [],
        ];
    }

    async read(path: string[]): Promise<ResourceContent> {
        const { kvs } = await this.call("kv/range", { key: encode(path.join("")) });
        if (!kvs) throw new Error("The key is gone.");
        return asText(decode(kvs[0].value));
    }

    actions(path: string[]): ResourceAction[] {
        const key = path.join("");
        const put: ResourceAction = {
            label: "Put key", icon: "add", inputs: [{ prompt: "Key", value: key }, { prompt: "Value", optional: true }],
            run: async (name, value) => { await this.call("kv/put", { key: encode(name), value: encode(value) }); },
        };
        if (!path.length) return [put, { label: "Show members", icon: "server", run: async () => ({ kind: "rows", rows: (await this.call("cluster/member/list", {})).members }) }];
        if (key.endsWith("/")) return [put, {
            label: "Delete all keys below", icon: "trash", confirm: `Delete every key that starts with ${key}?`,
            run: async () => `${(await this.call("kv/deleterange", { key: encode(key), range_end: after(key) })).deleted ?? 0} keys deleted.`,
        }];
        return [
            { label: "Set value", icon: "edit", inputs: [{ prompt: `Value of ${key}`, optional: true }], run: async value => { await this.call("kv/put", { key: encode(key), value: encode(value) }); } },
            { label: "Delete", icon: "trash", confirm: `Delete ${key}?`, run: async () => { await this.call("kv/deleterange", { key: encode(key) }); } },
        ];
    }
}

/** Formatted when it is json. */
export function asText(text: string): ResourceContent {
    try {
        if (/^\s*[{[]/.test(text)) return { kind: "text", text: JSON.stringify(JSON.parse(text), null, 2), language: "json" };
    } catch { /* it only looked like json */ }
    return { kind: "text", text };
}
