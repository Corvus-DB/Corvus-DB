import { setTimeout as sleep } from "timers/promises";
import { lossless, toRows } from "./convert/lossless";
import { baseUrl, sendJson } from "./httpConnection";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

const NUMBER = /^(TINYINT|SMALLINT|INT|BIGINT|BYTE|SHORT|LONG|FLOAT|DOUBLE)$/i;

/** https://docs.databricks.com/api/workspace/statementexecution */
export class DatabricksConnection extends StatelessConnection {
    protected async execute(statement: string): Promise<QueryRows> {
        const { node } = this;
        const base = baseUrl({ ...node, host: /^https?:/.test(node.host) ? node.host : `https://${node.host}`, port: null } as any);
        const headers = { Authorization: `Bearer ${node.options?.token}` };
        const deadline = Date.now() + this.timeout;
        let answer = await sendJson(`${base}/api/2.0/sql/statements`, {
            headers, json: {
                statement, warehouse_id: String(node.options?.httpPath ?? "").split("/").filter(Boolean).at(-1),
                catalog: node.database || undefined, schema: node.database ? this.schema : undefined, wait_timeout: "10s", on_wait_timeout: "CONTINUE",
            },
        });
        const url = `${base}/api/2.0/sql/statements/${answer.statement_id}`;
        for (let wait = 200; ["PENDING", "RUNNING"].includes(answer.status.state); wait = Math.min(wait * 2, 5000)) {
            if (Date.now() > deadline) {
                await sendJson(`${url}/cancel`, { method: "POST", headers }).catch(() => { });
                throw new Error(`The query took longer than ${this.timeout} ms.`);
            }
            await sleep(wait);
            answer = await sendJson(url, { headers });
        }
        if (answer.status.state != "SUCCEEDED") throw new Error(answer.status.error?.message ?? answer.status.state);
        const columns: { name: string, type_name: string, type_text: string }[] = answer.manifest?.schema?.columns ?? [];
        const data: string[][] = [];
        for (let chunk = answer.result; chunk; chunk = chunk.next_chunk_internal_link && await sendJson(base + chunk.next_chunk_internal_link, { headers })) {
            for (const row of chunk.data_array ?? []) data.push(row);
        }
        if (!columns.length) return { affectedRows: 0 };
        if (columns[0].name == "num_affected_rows") return { affectedRows: +data[0][0] };
        const { names, rows } = toRows(columns.map(({ name }) => name), data.map(row => row.map((value, i) => NUMBER.test(columns[i].type_name) ? lossless(value) : value)));
        return { rows, fields: names.map((name, i) => ({ name, type: columns[i].type_text as any })) };
    }
}
