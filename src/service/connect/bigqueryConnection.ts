import { createSign } from "crypto";
import { readFileSync } from "fs";
import { lossless, plain } from "./convert/lossless";
import { sendJson } from "./httpConnection";
import { MetadataKind } from "./metadata";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

interface Field { name: string; type: string; mode?: string; description?: string; fields?: Field[] }
interface Cell { v: any }

/** https://cloud.google.com/bigquery/docs/reference/rest. Tables are listed through the api, which unlike INFORMATION_SCHEMA costs nothing. */
export class BigQueryConnection extends StatelessConnection {
    private readonly project = `/bigquery/v2/projects/${encodeURIComponent(String(this.node.options?.projectId))}`;
    private token: { value: string, expires: number };

    protected open() { return this.api("/datasets?maxResults=1"); }

    protected async execute(query: string): Promise<QueryRows> {
        const { location, projectId } = this.node.options ?? {};
        const deadline = Date.now() + this.timeout;
        let answer = await this.api("/queries", {
            query, useLegacySql: false, formatOptions: { useInt64Timestamp: true }, location: location || undefined, timeoutMs: 10_000, maxResults: 10_000,
            defaultDataset: this.schema ? { projectId, datasetId: this.schema } : undefined,
        });
        const { jobId, location: where } = answer.jobReference;
        const more = (pageToken?: string) => this.api(`/queries/${jobId}?${new URLSearchParams({ ...where && { location: where }, timeoutMs: "10000", maxResults: "10000", "formatOptions.useInt64Timestamp": "true", ...pageToken && { pageToken } })}`);
        while (!answer.jobComplete) {
            if (Date.now() > deadline) {
                await this.api(`/jobs/${jobId}/cancel${where ? `?location=${where}` : ""}`, {}).catch(() => { });
                throw new Error(`The query took longer than ${this.timeout} ms.`);
            }
            answer = await more();
        }
        if (answer.numDmlAffectedRows != null) return { affectedRows: +answer.numDmlAffectedRows };
        if (!answer.schema?.fields) return { affectedRows: 0 };
        const fields: Field[] = answer.schema.fields, rows = [];
        for (; ; answer = await more(answer.pageToken)) {
            for (const row of answer.rows ?? []) rows.push(record(row, fields));
            if (!answer.pageToken) return { rows, fields: fields.map(({ name, type }) => ({ name, type: type as any })) };
        }
    }

    protected async metadata(kind: MetadataKind, dataset?: string, table?: string): Promise<QueryRows> {
        const path = `/datasets/${encodeURIComponent(dataset ?? "")}/tables`;
        switch (kind) {
            case "schemas": return { rows: (await this.list("/datasets", "datasets")).map(item => ({ schema: item.datasetReference.datasetId })) };
            case "tables": case "views": return {
                rows: (await this.list(path, "tables")).filter(({ type }) => /VIEW/.test(type) == (kind == "views")).map(item => ({ name: item.tableReference.tableId })),
            };
            case "columns": {
                const flatten = (fields: Field[], prefix = ""): object[] => fields.flatMap(({ name, type, mode, description, fields: inner }) => [
                    { name: prefix + name, type: mode == "REPEATED" ? `ARRAY<${type}>` : type, nullable: mode == "REQUIRED" ? "NO" : "YES", comment: description },
                    ...mode != "REPEATED" && inner ? flatten(inner, `${prefix}${name}.`) : [],
                ]);
                return { rows: flatten((await this.api(`${path}/${encodeURIComponent(table)}`)).schema?.fields ?? []) as Record<string, unknown>[] };
            }
            case "source": return { rows: [{ "Create View": (await this.api(`${path}/${encodeURIComponent(table)}`)).view?.query }] };
            default: return super.metadata(kind);
        }
    }

    private async list(path: string, key: string): Promise<any[]> {
        const items = [];
        let pageToken = "";
        do {
            const page = await this.api(`${path}?maxResults=1000${pageToken && `&pageToken=${encodeURIComponent(pageToken)}`}`);
            items.push(...page?.[key] ?? []);
            pageToken = page?.nextPageToken ?? "";
        } while (pageToken);
        return items;
    }

    private async api(path: string, json?: unknown) {
        const base = String(this.node.options?.endpoint || "https://bigquery.googleapis.com").replace(/\/+$/, "");
        return sendJson(base + this.project + path, { json, headers: await this.authorization(), timeout: this.timeout });
    }

    private async authorization(): Promise<Record<string, string>> {
        const { keyFile } = this.node.options ?? {};
        if (!keyFile) return {};
        if (!this.token || this.token.expires < Date.now()) {
            const key = JSON.parse(readFileSync(String(keyFile), "utf8"));
            if (key.type != "service_account") throw new Error("The key file is not the key of a service account.");
            const now = Math.floor(Date.now() / 1000), audience = key.token_uri ?? "https://oauth2.googleapis.com/token";
            const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
            const claim = `${part({ alg: "RS256", typ: "JWT", kid: key.private_key_id })}.${part({
                iss: key.client_email, aud: audience, iat: now, exp: now + 3600,
                scope: "https://www.googleapis.com/auth/bigquery https://www.googleapis.com/auth/drive.readonly",
            })}`;
            const { access_token, expires_in } = await sendJson(audience, {
                method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${claim}.${createSign("RSA-SHA256").update(claim).sign(key.private_key, "base64url")}` }),
            });
            this.token = { value: access_token, expires: Date.now() + (expires_in - 60) * 1000 };
        }
        return { Authorization: `Bearer ${this.token.value}` };
    }
}

function record(row: { f: Cell[] }, fields: Field[]): Record<string, unknown> {
    return Object.fromEntries(fields.map((field, i) => [field.name, decode(row.f[i].v, field)]));
}

function decode(value: any, field: Field): unknown {
    if (value == null) return null;
    if (field.mode == "REPEATED") return value.map((item: Cell) => decode(item.v, { ...field, mode: "NULLABLE" }));
    switch (field.type) {
        case "INTEGER": case "INT64": case "FLOAT": case "FLOAT64": return lossless(value);
        case "BOOLEAN": case "BOOL": return value == "true" || value === true;
        case "RECORD": case "STRUCT": return record(value, field.fields);
        case "TIMESTAMP": return timestamp(value);
        case "BYTES": return plain(Buffer.from(value, "base64"));
        default: return value;
    }
}

/** Microseconds since 1970, or seconds with a fraction from servers that ignore useInt64Timestamp. */
function timestamp(value: string): string {
    const micros = /^-?\d+$/.test(value) ? BigInt(value) : BigInt(Math.round(+value * 1e6));
    const fraction = (micros % 1_000_000n + 1_000_000n) % 1_000_000n;
    const text = new Date(Number((micros - fraction) / 1000n)).toISOString().slice(0, 19).replace("T", " ");
    return `${text}${fraction ? `.${String(fraction).padStart(6, "0")}` : ""}+00:00`;
}
