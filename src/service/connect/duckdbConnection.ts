import { spawn } from "child_process";
import { parseJson } from "./convert/lossless";
import { asksForPlan } from "@/shared/plan";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

/** Only one process may open a file, so the statements for it wait for each other. */
const queues = new Map<string, Promise<unknown>>();

/**
 * Runs the duckdb command for every statement, so that the file is not locked in between.
 * ponytail: that means no SET or temporary tables across statements. A native module of 100 MB would have them.
 */
export class DuckDbConnection extends StatelessConnection {
    protected async execute(sql: string): Promise<QueryRows> {
        const use = this.prefix;
        const text = await this.duckdb(`${use}${sql};`);
        const rows = lastResult(text) ?? (asksForPlan(sql) ? [{ explain_value: text.replace(/^changes:.*$/gm, "").trim() }] : null); // a drawing, or one object
        if (!rows) return { affectedRows: Number(text.match(/^changes:\s*\d+/gm)?.at(-1).replace(/\D/g, "") ?? 0) };
        const fields = rows.length || !/^\s*(select|with|from)\b/i.test(sql) ? undefined
            : lastResult(await this.duckdb(`${use}DESCRIBE ${sql};`)).map(({ column_name }) => String(column_name));
        return { rows, fields };
    }

    runScript(statements: string[]) { return this.duckdb(this.prefix + ["BEGIN", ...statements, "COMMIT"].join("\n;\n") + ";"); }

    private get prefix() { return this.schema ? `USE "${this.schema.replace(/"/g, "\"\"")}";\n` : ""; }

    private duckdb(sql: string): Promise<string> {
        const { dbPath } = this.node;
        const answer = (queues.get(dbPath) ?? Promise.resolve()).then(() => this.spawn(sql));
        queues.set(dbPath, answer.catch(() => { }));
        return answer;
    }

    private spawn(sql: string): Promise<string> {
        return new Promise((resolve, reject) => {
            const env = { ...process.env };
            delete env.AI_AGENT; // changes the output of duckdb 2
            const child = spawn("duckdb", ["-json", "-bail", "-cmd", ".changes on", this.node.dbPath], { env, windowsHide: true, timeout: Number(this.node.requestTimeout) || undefined });
            const out: Buffer[] = [], err: Buffer[] = [];
            child.stdout.on("data", data => out.push(data));
            child.stderr.on("data", data => err.push(data));
            child.stdin.on("error", () => { });
            child.on("error", (error: NodeJS.ErrnoException) => reject(new Error(error.code == "ENOENT" ? "The duckdb command was not found. Install it from https://duckdb.org/install and make sure it is in the PATH." : error.message)));
            child.on("close", code => {
                const message = Buffer.concat(err).toString().trim();
                code || message && /error/i.test(message) ? reject(new Error(message || "The query was cancelled.")) : resolve(Buffer.concat(out).toString());
            });
            child.stdin.end(sql);
        });
    }
}

/** The output is one json array per query with a line of counters after every statement. Null when nothing was queried. */
function lastResult(text: string): Record<string, unknown>[] | null {
    const last = text.split(/^changes:.*$/m).map(part => part.trim()).filter(part => part.startsWith("[")).at(-1);
    return last == null ? null : parseJson(last);
}
