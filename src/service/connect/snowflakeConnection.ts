import { createHash, createPrivateKey, createPublicKey, sign } from "crypto";
import { readFileSync } from "fs";
import { setTimeout as sleep } from "timers/promises";
import { lossless, plain, toRows } from "./convert/lossless";
import { sendJson } from "./httpConnection";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

interface Column { name: string; type: string; scale?: number }

/** https://docs.snowflake.com/en/developer-guide/sql-api/reference */
export class SnowflakeConnection extends StatelessConnection {
    private account = String(this.node.options?.account ?? "").trim();
    /** Accounts behind private link or a proxy may be given as a url. */
    private base = /^https?:/.test(this.account) ? this.account.replace(/\/+$/, "") : `https://${this.account.replace(/_/g, "-")}.snowflakecomputing.com`;

    protected async execute(statement: string): Promise<QueryRows> {
        const { node, base } = this;
        const headers = { ...this.authorization(), Accept: "application/json" };
        const deadline = Date.now() + this.timeout;
        let answer = await sendJson(`${base}/api/v2/statements`, {
            headers, json: {
                statement, timeout: Math.ceil(this.timeout / 1000), database: node.database || undefined, schema: this.schema || undefined,
                warehouse: node.options?.warehouse || undefined, role: node.options?.role || undefined,
            },
        });
        // 202 comes back without data while the statement runs
        for (let wait = 200; !answer.resultSetMetaData; wait = Math.min(wait * 2, 5000)) {
            if (Date.now() > deadline) throw new Error(`The query took longer than ${this.timeout} ms.`);
            await sleep(wait);
            answer = await sendJson(`${base}/api/v2/statements/${answer.statementHandle}`, { headers });
        }
        const { stats, resultSetMetaData: { rowType, partitionInfo } } = answer as { stats?: Record<string, number>, resultSetMetaData: { rowType: Column[], partitionInfo?: unknown[] } };
        if (stats) return { affectedRows: (stats.numRowsInserted ?? 0) + (stats.numRowsUpdated ?? 0) + (stats.numRowsDeleted ?? 0) };
        const data: string[][] = answer.data ?? [];
        for (let i = 1; i < (partitionInfo?.length ?? 0); i++) {
            for (const row of (await sendJson(`${base}/api/v2/statements/${answer.statementHandle}?partition=${i}`, { headers })).data) data.push(row);
        }
        const { names, rows } = toRows(rowType.map(({ name }) => name), data.map(row => row.map((value, i) => decode(value, rowType[i]))));
        return { rows, fields: names.map((name, i) => ({ name, type: rowType[i].type as any })) };
    }

    private authorization(): Record<string, string> {
        const { token, privateKeyPath, passphrase } = this.node.options ?? {};
        if (token) return { Authorization: `Bearer ${token}`, "X-Snowflake-Authorization-Token-Type": "PROGRAMMATIC_ACCESS_TOKEN" };
        if (!privateKeyPath) throw new Error("Snowflake needs a programmatic access token or a private key.");
        const key = createPrivateKey({ key: readFileSync(String(privateKeyPath)), passphrase: passphrase ? String(passphrase) : undefined });
        const fingerprint = createHash("sha256").update(createPublicKey(key as any).export({ type: "spki", format: "der" })).digest("base64");
        // the account without its region: xy12345.us-east-1 is XY12345
        const account = this.account.replace(/^https?:\/\//, "").replace(/[.:].*$/, "").toUpperCase(), user = `${account}.${this.node.user.toUpperCase()}`;
        const now = Math.floor(Date.now() / 1000);
        const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
        const token_ = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: `${user}.SHA256:${fingerprint}`, sub: user, iat: now, exp: now + 3600 })}`;
        return { Authorization: `Bearer ${token_}.${sign("RSA-SHA256", Buffer.from(token_), key).toString("base64url")}`, "X-Snowflake-Authorization-Token-Type": "KEYPAIR_JWT" };
    }
}

/** Everything arrives as text, dates as days and times as seconds since 1970. */
function decode(value: string | null, { type }: Column): unknown {
    if (value == null) return null;
    switch (type.toLowerCase()) {
        case "fixed": case "real": return lossless(value);
        case "boolean": return value == "true" || value == "1";
        case "date": return new Date(+value * 86400_000).toISOString().slice(0, 10);
        case "time": return clock(value).slice(11);
        case "timestamp_ntz": return clock(value);
        case "timestamp_ltz": return plain(new Date(+value * 1000));
        case "timestamp_tz": {
            const [seconds, zone] = value.split(" "), offset = +zone - 1440;
            const [whole, fraction] = seconds.split(".");
            const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0"), minutes = String(Math.abs(offset) % 60).padStart(2, "0");
            return `${clock(`${+whole + offset * 60}.${fraction ?? 0}`)} ${offset < 0 ? "-" : "+"}${hours}:${minutes}`;
        }
        default: return value;
    }
}

/** "1700000000.123000000" as "2023-11-14 22:13:20.123" */
function clock(value: string): string {
    const [seconds, fraction = ""] = value.split(".");
    const digits = fraction.replace(/0+$/, "");
    return new Date(+seconds * 1000).toISOString().slice(0, 19).replace("T", " ") + (digits && `.${digits}`);
}
