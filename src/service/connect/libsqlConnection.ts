import { lossless, toRows } from "./convert/lossless";
import { sendJson } from "./httpConnection";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

type Value = { type: "null" } | { type: "integer" | "text", value: string } | { type: "float", value: number } | { type: "blob", base64: string };

/** https://github.com/tursodatabase/libsql/blob/main/docs/HRANA_3_SPEC.md, the v2 pipeline over http */
export class LibsqlConnection extends StatelessConnection {
    private base = String(this.node.options?.url).replace(/^(libsql|wss):/, "https:").replace(/^ws:/, "http:").replace(/\/+$/, "");
    /** Set while a transaction keeps a stream open. */
    private baton: string = null;
    private transaction = false;

    protected async execute(sql: string): Promise<QueryRows> {
        const token = this.node.options?.token;
        const answer = await sendJson(`${this.base}/v2/pipeline`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {}, timeout: this.timeout,
            json: { baton: this.baton, requests: [{ type: "execute", stmt: { sql } }, ...this.transaction ? [] : [{ type: "close" }]] },
        });
        this.baton = this.transaction ? answer.baton : null;
        const [{ type, error, response }] = answer.results;
        if (type == "error") throw new Error(error.message);
        const { cols, rows: data, affected_row_count } = response.result as { cols: { name: string }[], rows: Value[][], affected_row_count: number };
        if (!cols.length) return { affectedRows: affected_row_count };
        const { names, rows } = toRows(cols.map(({ name }) => name), data.map(row => row.map(decode)));
        return { rows, fields: names };
    }

    beginTransaction(callback: (err: Error) => void): void {
        this.transaction = true;
        this.run("BEGIN").then(() => callback(null), callback);
    }
    commit() { return this.finish("COMMIT"); }
    rollback() { return this.finish("ROLLBACK"); }
    private async finish(sql: string) {
        this.transaction = false;
        try {
            await this.run(sql);
        } catch (error) {
            this.baton = null;
            throw error;
        }
    }
}

function decode(value: Value): unknown {
    switch (value.type) {
        case "null": return null;
        case "integer": return lossless(value.value);
        case "blob": return Buffer.from(value.base64, "base64");
        default: return value.value;
    }
}
