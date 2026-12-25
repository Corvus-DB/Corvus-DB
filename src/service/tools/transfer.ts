import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "path";
import type { Node } from "@/model/interface/node";
import { serverOf } from "@/shared/servers";
import { readConfig, type ConnectionConfig } from "../connect/config/connectionConfig";

/** Reads and writes the file connections are exported to. It has the shape of the config file, with the query files added. */

export interface Transfer extends ConnectionConfig { queries: Record<string, string> }
export type Scope = keyof ConnectionConfig;
export const SCOPES: Scope[] = ["global", "workspace"];

const nameOf = (node: Node) => node.name || node.host || node.dbType;
const all = (config: ConnectionConfig) => SCOPES.flatMap(scope => Object.entries(config[scope]).map(([key, node]) => ({ scope, key, node })));

/** The key of the connection a query file belongs to. Its folder starts with that key; the oldest ones are named after the connection. */
export function ownerOf(path: string, config: ConnectionConfig): string | undefined {
    if (!/\.(sql|es)$/i.test(path) || path == "history.sql") return undefined;
    const known = all(config), key = /^(?:query\/)?([^/]+?)@@/.exec(path)?.[1];
    return known.find(connection => key ? connection.key == key : serverOf(connection.node.dbType).tree == "tables" && path == `${connection.node.name}.sql`)?.key;
}

/** `ids` are `scope:key`. `others` are query files outside the storage, with the path they get. */
export function buildTransfer(config: ConnectionConfig, ids: string[], storage: string, withQueries: boolean, others: [path: string, file: string][] = []): Transfer {
    const chosen: Transfer = { global: {}, workspace: {}, queries: {} };
    for (const { scope, key, node } of all(config)) if (ids.includes(`${scope}:${key}`)) chosen[scope][key] = node;
    if (withQueries && existsSync(storage)) {
        for (const file of readdirSync(storage, { recursive: true }) as string[]) {
            const path = file.split(sep).join("/");
            if (ownerOf(path, chosen) && lstatSync(join(storage, file)).isFile()) chosen.queries[path] = readFileSync(join(storage, file), "utf8");
        }
    }
    if (withQueries) for (const [path, file] of others) {
        const [, stem, extension] = /^(.*)(\.\w+)$/.exec(path)!;
        let free = path;
        for (let i = 2; free in chosen.queries; i++) free = `${stem} ${i}${extension}`; // one of an earlier version has the name
        if (ownerOf(path, chosen)) chosen.queries[free] = readFileSync(file, "utf8");
    }
    return chosen;
}

/** Throws on anything that is not a connection list, or that would reach outside the storage folder. */
export function readTransfer(text: string, storage: string): Transfer {
    const config = readConfig(text), { queries = {} } = JSON.parse(text);
    for (const { key, node } of all(config)) {
        if (!node || typeof node != "object" || Array.isArray(node)) throw new Error(`Connection ${key} is not valid.`);
        if (!key || /[\\/]|\.\./.test(key)) throw new Error(`"${key}" cannot be the key of a connection.`); // it becomes a folder name
    }
    for (const [path, content] of Object.entries(queries)) {
        if (typeof content != "string" || !ownerOf(path, config)) throw new Error(`"${path}" is not a query file of these connections.`);
        safePath(storage, path);
    }
    return { ...config, queries };
}

/** Where a query file goes. Links that lead out of the storage folder are refused too. */
export function safePath(storage: string, path: string): string {
    const outside = (from: string, to: string) => { const way = relative(from, to); return !way || way.startsWith("..") || isAbsolute(way); };
    const target = resolve(storage, path);
    let existing = target;
    while (!isThere(existing) && existing != dirname(existing)) existing = dirname(existing);
    const root = existsSync(storage) ? realpathSync(storage) : resolve(storage);
    const leaves = () => { try { const real = realpathSync(existing); return real != root && outside(root, real); } catch { return true; } }; // a dead link
    if (isAbsolute(path) || /^[a-z]:|\\|\0/i.test(path) || path.split("/").includes("..") || outside(resolve(storage), target) || existsSync(storage) && leaves())
        throw new Error(`"${path}" is outside the folder for query files.`);
    return target;
}
/** Unlike existsSync, also true for a link that leads nowhere. */
const isThere = (path: string) => { try { lstatSync(path); return true; } catch { return false; } };

/** What an import would do, by name. */
export function planOf(current: ConnectionConfig, file: Transfer) {
    const incoming = all(file), names = (list: { node: Node }[]) => list.map(({ node }) => nameOf(node));
    return {
        added: names(incoming.filter(({ scope, key }) => !current[scope][key])),
        replaced: names(incoming.filter(({ scope, key }) => current[scope][key])),
        /** Only when everything is overwritten. */
        removed: names(all(current).filter(({ scope, key }) => !file[scope][key])),
        queries: Object.keys(file.queries).length,
    };
}

export const combine = (current: ConnectionConfig, file: ConnectionConfig, overwrite: boolean): ConnectionConfig => overwrite ? { global: file.global, workspace: file.workspace }
    : { global: { ...current.global, ...file.global }, workspace: { ...current.workspace, ...file.workspace } };

/** Query files that are there already are only replaced when overwriting. Returns how many were written. */
export function writeQueries(storage: string, queries: Transfer["queries"], overwrite: boolean): number {
    let written = 0;
    for (const [path, content] of Object.entries(queries)) {
        const target = safePath(storage, path);
        if (!overwrite && existsSync(target)) continue;
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
        written++;
    }
    return written;
}
