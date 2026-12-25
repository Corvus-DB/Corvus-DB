import { ACL, createClient, CreateMode, Id, Permission } from "node-zookeeper-client";
import type { Node } from "@/model/interface/node";
import { asText } from "./etcdConnection";
import { Resource, ResourceAction, ResourceConnection, ResourceContent } from "./resourceConnection";

export class ZooKeeperConnection extends ResourceConnection {
    private client: any; // the library has no types

    constructor(private readonly node: Node) { super(); }

    protected open() {
        const { host, port, user, password, connectTimeout } = this.node;
        this.client = createClient(host.split(",").map(server => server.includes(":") ? server : `${server}:${port}`).join(","), { retries: 1 });
        return new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => { this.client.close(); reject(new Error("ZooKeeper did not answer in time.")); }, connectTimeout || 5000);
            this.client.once("connected", () => {
                clearTimeout(timer);
                if (user) this.client.addAuthInfo("digest", Buffer.from(`${user}:${password ?? ""}`));
                resolve();
            });
            this.client.once("expired", () => { this.dead = true; });
            this.client.connect();
        });
    }

    private call<T = any>(method: string, ...args: unknown[]): Promise<T> {
        return new Promise((resolve, reject) => this.client[method](...args, (error: Error, ...results: any[]) => error ? reject(error) : resolve(results.length > 1 ? results as T : results[0])));
    }

    async list(path: string[]): Promise<Resource[]> {
        const parent = `/${path.join("/")}`;
        const [names] = await this.call<[string[]]>("getChildren", parent);
        return Promise.all(names.sort().map(async (name): Promise<Resource> => {
            const stat = await this.call("exists", `${path.length ? parent : ""}/${name}`);
            return { name, folder: stat?.numChildren > 0, description: stat?.numChildren ? `${stat.numChildren}` : "", tooltip: stat ? `${stat.dataLength} bytes, version ${stat.version}` : name };
        }));
    }

    async read(path: string[]): Promise<ResourceContent> {
        const [data] = await this.call<[Buffer]>("getData", `/${path.join("/")}`);
        return asText(data?.toString() ?? "");
    }

    actions(path: string[]): ResourceAction[] {
        const here = `/${path.join("/")}`;
        const create: ResourceAction = {
            label: "Create node", icon: "add", inputs: [{ prompt: "Path", value: path.length ? `${here}/` : "/" }, { prompt: "Value", optional: true }],
            run: async (name, value) => {
                const acl = this.node.user ? [new ACL(Permission.ALL, new Id("auth", ""))] : ACL.OPEN_ACL_UNSAFE;
                const parent = name.replace(/\/[^/]*$/, "");
                if (parent) await this.call("mkdirp", parent, acl);
                await this.call("create", name, Buffer.from(value), acl, CreateMode.PERSISTENT);
            },
        };
        const show: ResourceAction = { label: "Show value", icon: "go-to-file", run: () => this.read(path) };
        if (!path.length) return [create, show];
        return [show,
            { label: "Set value", icon: "edit", inputs: [{ prompt: `Value of ${here}`, optional: true }], run: async value => { await this.call("setData", here, Buffer.from(value), -1); } },
            create,
            { label: "Delete", icon: "trash", confirm: `Delete ${here} and everything below it?`, run: async () => { await this.call("removeRecursive", here, -1); } },
        ];
    }

    protected close() { this.client?.close(); }
}
