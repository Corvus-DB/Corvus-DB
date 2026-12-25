import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import { existsSync } from "fs";
import { delimiter, join } from "path";
import { createInterface } from "readline";
import { DatabaseType } from "@/shared/servers";
import type { Node } from "@/model/interface/node";
import { lossless, toRows } from "./convert/lossless";
import { MetadataKind, parsePageRequest } from "./metadata";
import { QueryRows, SimpleConnection } from "./simpleConnection";
import { parseUse } from "./statelessConnection";

interface Answer { error?: string; updated?: number; rows?: Record<string, unknown>[]; fields?: { name: string, type: string }[]; data?: unknown[][] }

const DRIVER_CLASS: Partial<Record<DatabaseType, string>> = {
    [DatabaseType.DB2]: "com.ibm.db2.jcc.DB2Driver", [DatabaseType.HIVE]: "org.apache.hive.jdbc.HiveDriver", [DatabaseType.DAMENG]: "dm.jdbc.driver.DmDriver",
};

/** Runs the user's jdbc driver in the local java, see resources/jdbc/Bridge.java for the protocol. */
export class JdbcConnection extends SimpleConnection {
    private java: ChildProcessWithoutNullStreams;
    private waiting: { resolve(answer: Answer): void, reject(error: Error): void }[] = [];
    private log = "";

    constructor(private readonly node: Node, private readonly bridge: string) { super(); }

    protected async open() {
        const { options, user, password, dbType } = this.node;
        const jars = String(options?.driverPath ?? "").split(",").map(jar => jar.trim()).filter(Boolean);
        const missing = jars.length ? jars.find(jar => !existsSync(jar)) : "";
        if (missing != null) throw new Error(missing ? `Driver jar not found: ${missing}` : "Choose the jar of the jdbc driver first.");
        const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "java") : "java";
        // nothing secret here, command lines are visible to everybody on the machine
        this.java = spawn(java, ["-Djava.awt.headless=true", "-cp", jars.join(delimiter), this.bridge], { windowsHide: true });
        this.java.on("error", (error: NodeJS.ErrnoException) => this.fail(error.code == "ENOENT" ? "Java was not found. Install Java 11 or newer, or set JAVA_HOME." : error.message));
        this.java.on("close", () => this.fail(`The jdbc driver stopped. ${this.log.trim() || "Java 11 or newer is needed."}`));
        this.java.stdin.on("error", () => { });
        this.java.stderr.on("data", data => { this.log = (this.log + data).slice(-1000); });
        createInterface({ input: this.java.stdout }).on("line", line => {
            const answer: Answer = JSON.parse(line), { resolve, reject } = this.waiting.shift();
            answer.error == null ? resolve(answer) : reject(new Error(answer.error));
        });
        try {
            await this.ask("open", this.url(), user ?? "", password ?? "", String(options?.driverClass || DRIVER_CLASS[dbType] || ""));
        } catch (error) {
            this.java.kill();
            throw error;
        }
    }

    private url(): string {
        const { dbType, host, port, database, options } = this.node;
        switch (dbType) {
            case DatabaseType.DB2: return `jdbc:db2://${host}:${port}/${database}`;
            // otherwise "select *" names its columns "table.column"
            case DatabaseType.HIVE: return `jdbc:hive2://${host}:${port}/${database || "default"}?hive.resultset.use.unique.column.names=false`;
            case DatabaseType.DAMENG: return `jdbc:dm://${host}:${port}`;
            default: return String(options?.url);
        }
    }

    private ask(command: string, ...args: (string | number)[]): Promise<Answer> {
        return new Promise((resolve, reject) => {
            if (this.dead) return reject(new Error("The connection is closed."));
            this.waiting.push({ resolve, reject });
            this.java.stdin.write([command, ...args.map(arg => Buffer.from(String(arg)).toString("base64"))].join("\t") + "\n");
        });
    }

    private fail(message: string) {
        this.dead = true;
        for (const { reject } of this.waiting.splice(0)) reject(new Error(message));
    }

    protected async run(sql: string): Promise<QueryRows> {
        const use = parseUse(sql);
        if (use) {
            await this.ask("use", use.at(-1));
            return { affectedRows: 0 };
        }
        const page = parsePageRequest(sql);
        const { updated, fields, data } = await this.ask("sql", page.sql, page.start, page.limit ?? 0, Math.ceil((this.node.requestTimeout || 0) / 1000));
        if (updated != null) return { affectedRows: updated };
        const { names, rows } = toRows(fields.map(({ name }) => name), data.map(row => row.map((value: any) => value?.n != null ? lossless(value.n) : value)));
        return { rows, fields: names.map((name, i) => ({ name, type: fields[i].type as any })) };
    }

    protected async metadata(kind: MetadataKind, ...args: string[]): Promise<QueryRows> { return { rows: (await this.ask(kind, ...args)).rows }; }

    beginTransaction(callback: (err: Error) => void): void { this.ask("begin").then(() => callback(null), callback); }
    commit() { return this.ask("commit"); }
    rollback() { return this.ask("rollback"); }
    protected close() { this.java?.stdin.end(); setTimeout(() => this.java?.kill(), 2000).unref(); }
}
