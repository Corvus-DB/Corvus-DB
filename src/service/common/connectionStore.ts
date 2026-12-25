import { randomUUID } from "crypto";
import { existsSync, readFileSync, writeFileSync } from "fs";
import type { Memento } from "vscode";
import { window } from "vscode";
import { CacheKey } from "@/common/constants";
import { FileManager } from "@/common/filesManager";
import { Global } from "@/common/global";
import { getKey } from "@/common/state";
import type { Node } from "@/model/interface/node";
import { SERVERS, SSH_FIELDS } from "@/shared/servers";

type Saved = Node & { /** The name of its passwords in the keychain. */ secretId?: string };
export type Connections = Record<string, Saved>;
/** By path: "password", "ssh.password". */
type Secrets = Record<string, string>;

const PROBE = "corvusDB.probe";
const SECRET = new Set(["password", "connectionUrl", "esToken", ...[...SERVERS.flatMap(({ fields }) => fields), ...SSH_FIELDS].filter(({ type }) => type == "password").map(({ key }) => key)]);
/** Also what holds a password without being meant to: `jdbc:x://user:pass@host`, `...;password=x`. */
const isSecret = (path: string, value: unknown): value is string => typeof value == "string" && value != "" && (SECRET.has(path) || /:\/\/[^/\s@]*:[^\s@]*@|\b(password|pwd|token|secret)=/i.test(value));

export function split(node: Saved): { plain: Saved; secrets: Secrets } {
    const secrets: Secrets = {};
    const part = (owner: any, prefix = "") => {
        const rest = { ...owner };
        for (const [name, value] of Object.entries(owner)) {
            if (isSecret(prefix + name, value)) { secrets[prefix + name] = value; delete rest[name]; }
            else if (!prefix && ["ssh", "options"].includes(name) && value) rest[name] = part(value, `${name}.`);
        }
        return rest;
    };
    return { plain: part(node), secrets };
}

function join(plain: Saved, secrets: Secrets): Saved {
    const node: any = { ...plain, ...plain.ssh && { ssh: { ...plain.ssh } }, ...plain.options && { options: { ...plain.options } } };
    for (const [path, value] of Object.entries(secrets)) {
        const [name, inner] = path.split(".");
        if (inner) (node[name] ??= {})[inner] = value; else node[name] = value;
    }
    return node;
}

/**
 * The saved connections. Their passwords are in the keychain of the system, the rest is in the storage of VS Code.
 * Not every system has a keychain, and then VS Code forgets what it is given when it ends. So passwords only move
 * there once something that was put in it is still there after a restart.
 */
export class ConnectionStore {

    private static started?: Promise<boolean>;
    private static cache = new Map<string, Secrets>();
    /** Could not be read. They are not replaced by nothing. */
    private static unread = new Set<string>();

    /** Whether the keychain keeps things. */
    private static ready(): Promise<boolean> {
        const { secrets } = Global.context, now = String(process.ppid); // reloading a window does not change it
        return this.started ??= (async () => {
            secrets.onDidChange(({ key }) => { this.cache.delete(key); }); // in another window
            const probe = await secrets.get(PROBE);
            if (!probe) await secrets.store(PROBE, now);
            return !!probe && probe != now;
        })().catch(() => false);
    }

    /** Moves the passwords that are still in the storage. */
    static async start() {
        const { globalState, workspaceState } = Global.context;
        if (!await this.ready()) return;
        for (const memento of [globalState, workspaceState]) {
            for (const [key, node] of Object.entries(this.raw(memento))) if (Object.keys(split(node).secrets).length) await this.put(memento, key, await this.whole(node));
        }
        this.cleanConfig();
    }

    static raw = (memento: Memento): Connections => memento.get(getKey(CacheKey.CONNECTIONS), {});

    /** With their passwords. */
    static async load(memento: Memento): Promise<Connections> {
        await this.ready();
        return Object.fromEntries(await Promise.all(Object.entries(this.raw(memento)).map(async ([key, node]) => [key, await this.whole(node)])));
    }

    static async put(memento: Memento, key: string, node: Node) {
        const saved = await this.toSave(node, this.raw(memento)[key]?.secretId);
        await memento.update(getKey(CacheKey.CONNECTIONS), { ...this.raw(memento), [key]: saved });
    }

    /** Changes what has nothing to do with the server, so an open connection stays open. */
    static async patch(memento: Memento, key: string, change: Partial<Saved>) {
        const all = this.raw(memento);
        if (all[key]) await memento.update(getKey(CacheKey.CONNECTIONS), { ...all, [key]: { ...all[key], ...change } });
    }

    static async remove(memento: Memento, key: string) {
        const { [key]: old, ...others } = this.raw(memento);
        await memento.update(getKey(CacheKey.CONNECTIONS), others);
        await this.forget(old);
    }

    /** Puts these in the place of all others. */
    static async replace(memento: Memento, connections: Connections) {
        const before = this.raw(memento), next: Connections = {};
        for (const [key, node] of Object.entries(connections)) next[key] = await this.toSave(node, before[key]?.secretId);
        await memento.update(getKey(CacheKey.CONNECTIONS), next);
        for (const key of Object.keys(before)) if (!next[key]) await this.forget(before[key]);
    }

    /** Passwords that are left out of an edited list stay as they are. */
    static async keepSecrets(memento: Memento, connections: Connections): Promise<Connections> {
        const before = await this.load(memento);
        return Object.fromEntries(Object.entries(connections).map(([key, node]) => {
            const given = new Set(Object.keys(node).concat(["ssh", "options"].flatMap(name => Object.keys(node[name] ?? {}).map(inner => `${name}.${inner}`))));
            const missing = Object.entries(before[key] ? split(before[key]).secrets : {}).filter(([path]) => !given.has(path));
            return [key, join(node, Object.fromEntries(missing))];
        }));
    }

    private static async whole(node: Saved): Promise<Saved> {
        const { secretId: id } = node;
        if (!id) return node;
        if (!this.cache.has(id)) {
            try {
                this.cache.set(id, JSON.parse(await Global.context.secrets.get(id) ?? "{}"));
                this.unread.delete(id);
            } catch { this.unread.add(id); }
        }
        // what is in the storage was typed later: the keychain did not take it
        return join(node, { ...this.cache.get(id), ...split(node).secrets });
    }

    private static async toSave(node: Saved, id = `connection:${randomUUID()}`): Promise<Saved> {
        const whole = { ...node } as Saved, { plain, secrets } = split(whole);
        delete whole.secretId;
        delete plain.secretId;
        if (!await this.ready()) return whole;
        const text = JSON.stringify(secrets), empty = text == "{}", unread = this.unread.has(id);
        try {
            if (empty && unread) return { ...plain, secretId: id } as Saved;
            if (text != JSON.stringify(this.cache.get(id) ?? {}) || unread) {
                await (empty ? Global.context.secrets.delete(id) : Global.context.secrets.store(id, text));
                this.unread.delete(id);
            }
            this.cache.set(id, secrets);
            return empty ? plain : { ...plain, secretId: id } as Saved;
        } catch (error) {
            window.showWarningMessage(`The password of ${node.name || node.host} could not be put in the system's keychain, so it is kept in the storage of VS Code: ${error?.message ?? error}`);
            return whole;
        }
    }

    private static async forget(node?: Saved) {
        if (!node?.secretId) return;
        this.cache.delete(node.secretId);
        await Global.context.secrets.delete(node.secretId);
    }

    /** The file connections were edited in still has the passwords of that time. */
    private static cleanConfig() {
        try {
            const path = FileManager.getPath("config.json");
            if (!existsSync(path)) return;
            const text = readFileSync(path, "utf8");
            const clean = JSON.stringify(JSON.parse(text, (_, value) => value?.dbType ? split(value).plain : value), null, 2);
            if (clean != text) writeFileSync(path, clean);
        } catch (error) { console.error(error); } // not ours to repair
    }
}
