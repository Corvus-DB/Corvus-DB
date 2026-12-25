import { setTimeout as sleep } from "timers/promises";
import type { Node } from "@/model/interface/node";
import { toRows } from "./convert/lossless";
import { basicAuth, baseUrl, HttpError, sendJson } from "./httpConnection";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

interface Page {
    nextUri?: string;
    columns?: { name: string, type: string }[];
    data?: unknown[][];
    updateType?: string;
    updateCount?: number;
    error?: { message: string };
}

/** Trino and Presto speak the same protocol with different header names. https://trino.io/docs/current/develop/client-protocol.html */
export class TrinoConnection extends StatelessConnection {
    private catalog = this.node.database;

    constructor(node: Node, private readonly prefix: "X-Trino" | "X-Presto") { super(node); }

    protected use(...parts: string[]) {
        if (parts.length > 1) this.catalog = parts.at(-2);
        super.use(...parts);
    }

    protected async execute(sql: string): Promise<QueryRows> {
        const { node, prefix } = this;
        const headers = {
            [`${prefix}-User`]: node.user || "anonymous", [`${prefix}-Source`]: "corvusDB",
            ...this.catalog && { [`${prefix}-Catalog`]: this.catalog },
            ...this.catalog && this.schema && { [`${prefix}-Schema`]: this.schema },
            // the servers refuse passwords over plain http
            ...node.password && basicAuth(node),
        };
        const deadline = Date.now() + this.timeout;
        let page = await request(`${baseUrl(node)}/v1/statement`, { method: "POST", body: sql, headers });
        let columns = page.columns;
        const data: unknown[][] = page.data ?? [];
        while (!page.error && page.nextUri) {
            if (Date.now() > deadline) {
                fetch(page.nextUri, { method: "DELETE", headers }).catch(() => { });
                throw new Error(`The query took longer than ${this.timeout} ms.`);
            }
            page = await request(page.nextUri, { headers });
            columns ??= page.columns;
            for (const row of page.data ?? []) data.push(row);
        }
        if (page.error) throw new Error(page.error.message);
        if (page.updateType) return { affectedRows: page.updateCount ?? 0 };
        const { names, rows } = toRows((columns ?? []).map(({ name }) => name), data);
        return { rows, fields: names.map((name, i) => ({ name, type: columns[i].type as any })) };
    }
}

/** 502 to 504 mean try again. */
async function request(url: string, init: RequestInit, attempts = 5): Promise<Page> {
    try {
        return await sendJson(url, init);
    } catch (error) {
        if (!(error instanceof HttpError) || error.status < 502 || error.status > 504 || attempts <= 1) throw error;
        await sleep(100);
        return request(url, init, attempts - 1);
    }
}
