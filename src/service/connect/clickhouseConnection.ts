import { lossless, parseJson, toRows } from "./convert/lossless";
import { baseUrl, send } from "./httpConnection";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

/** https://clickhouse.com/docs/interfaces/http */
export class ClickHouseConnection extends StatelessConnection {
    protected async execute(sql: string): Promise<QueryRows> {
        const database = this.schema ?? this.node.database;
        const query = new URLSearchParams({
            default_format: "JSONCompact", wait_end_of_query: "1", output_format_json_quote_64bit_integers: "1", output_format_json_quote_decimals: "1",
            ...database && { database },
        });
        const response = await send(`${baseUrl(this.node)}/?${query}`, {
            method: "POST", body: sql, timeout: this.timeout,
            headers: { "X-ClickHouse-User": this.node.user || "default", "X-ClickHouse-Key": this.node.password ?? "" },
        });
        const text = await response.text();
        if (!text) return { affectedRows: +(JSON.parse(response.headers.get("X-ClickHouse-Summary") ?? "{}").written_rows ?? 0) };
        const format = response.headers.get("X-ClickHouse-Format");
        // the statement had its own FORMAT
        if (format != "JSONCompact") return { fields: ["result"], rows: text.trimEnd().split("\n").map(result => ({ result })) };
        const { meta, data } = parseJson(text) as { meta: { name: string, type: string }[], data: unknown[][] };
        const integers = meta.map(({ type }) => /^(Nullable\()?U?Int(64|128|256)\b/.test(type));
        const { names, rows } = toRows(meta.map(({ name }) => name), data.map(row => row.map((value, i) => integers[i] ? lossless(value as string) : value)));
        return { rows, fields: names.map((name, i) => ({ name, type: meta[i].type as any })) };
    }
}
