import type { Node } from "@/model/interface/node";
import { parseJson } from "./convert/lossless";
import { ResourceConnection } from "./resourceConnection";

export const TIMEOUT = 60_000;

/** http://host:port of the connection. The host may be a full url already. */
export function baseUrl(node: Node): string {
    const { host, port } = node;
    if (/^https?:\/\//.test(host)) return host.replace(/\/+$/, "");
    return `${node.options?.https ? "https" : "http"}://${host}${port ? `:${port}` : ""}`;
}

export function basicAuth(node: Node): Record<string, string> {
    return node.user ? { Authorization: `Basic ${Buffer.from(`${node.user}:${node.password ?? ""}`).toString("base64")}` } : {};
}

export class HttpError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
}

/** fetch that times out and turns error responses into errors carrying the server's own message. */
export async function send(url: string, init: RequestInit & { timeout?: number } = {}): Promise<Response> {
    const response = await fetch(url, { signal: AbortSignal.timeout(init.timeout || TIMEOUT), ...init });
    if (response.ok) return response;
    const text = (await response.text()).trim();
    let message = text;
    try {
        const body = JSON.parse(text);
        const error = body.error ?? body.errors?.[0] ?? body;
        message = typeof error == "string" ? body.reason ?? body.message ?? error : error.message ?? body.message ?? text;
    } catch { /* not json, show it as it is */ }
    throw new HttpError(message || `${response.status} ${response.statusText}`, response.status);
}

export async function sendJson<T = any>(url: string, init: RequestInit & { timeout?: number, json?: unknown } = {}): Promise<T> {
    const { json, ...rest } = init;
    if (json !== undefined) Object.assign(rest, { method: init.method ?? "POST", body: JSON.stringify(json), headers: { "Content-Type": "application/json", ...init.headers } });
    const text = await (await send(url, rest)).text();
    return text ? parseJson(text) : null;
}

export abstract class HttpResourceConnection extends ResourceConnection {
    protected headers: Record<string, string>;
    constructor(protected readonly node: Node) {
        super();
        this.headers = basicAuth(node);
    }
    protected json<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
        return sendJson<T>(baseUrl(this.node) + path, { ...init, headers: { ...this.headers, ...init.headers as Record<string, string> } });
    }
}
