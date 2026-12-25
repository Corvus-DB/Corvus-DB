import { toRows } from "./convert/lossless";
import { basicAuth, baseUrl, sendJson } from "./httpConnection";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

/** https://docs.tdengine.com/reference/connectors/rest-api/ */
export class TDengineConnection extends StatelessConnection {
    protected async execute(sql: string): Promise<QueryRows> {
        const database = this.schema ?? this.node.database;
        const { code, desc, column_meta, data } = await sendJson(`${baseUrl(this.node)}/rest/sql${database ? `/${encodeURIComponent(database)}` : ""}`,
            { method: "POST", body: sql, headers: basicAuth(this.node), timeout: this.timeout });
        if (code) throw new Error(desc);
        if (column_meta?.[0]?.[0] == "affected_rows") return { affectedRows: data[0][0] };
        const { names, rows } = toRows((column_meta ?? []).map(([name]) => name), data ?? []);
        return { rows, fields: names.map((name, i) => ({ name, type: column_meta[i][1] })) };
    }
}
