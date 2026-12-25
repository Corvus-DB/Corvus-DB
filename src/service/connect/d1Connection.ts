import { toRows } from "./convert/lossless";
import { sendJson } from "./httpConnection";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

/** https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/raw/ */
export class D1Connection extends StatelessConnection {
    protected async execute(sql: string): Promise<QueryRows> {
        const { accountId, databaseId, token } = this.node.options ?? {};
        const { success, errors, result } = await sendJson(
            `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(String(accountId))}/d1/database/${encodeURIComponent(String(databaseId))}/raw`,
            { headers: { Authorization: `Bearer ${token}` }, json: { sql }, timeout: this.timeout });
        if (!success) throw new Error(errors?.[0]?.message ?? "The query failed.");
        const { results, meta } = result.at(-1);
        if (!results?.columns?.length) return meta?.changed_db || meta?.changes ? { affectedRows: meta.changes } : { rows: [], fields: [] };
        const { names, rows } = toRows(results.columns, results.rows);
        return { rows, fields: names };
    }
}
