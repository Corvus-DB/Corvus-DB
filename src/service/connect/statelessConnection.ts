import type { Node } from "@/model/interface/node";
import { TIMEOUT } from "./httpConnection";
import { QueryRows, SimpleConnection } from "./simpleConnection";

/**
 * Sql over http or one process per statement. There is no session on the
 * server, so `USE x` is kept here and sent along with the statements that follow.
 */
export abstract class StatelessConnection extends SimpleConnection {
    protected schema?: string;

    constructor(protected readonly node: Node) { super(); }

    protected get timeout(): number { return Number(this.node.requestTimeout) || TIMEOUT; }
    protected open(): Promise<unknown> { return this.run("SELECT 1"); }
    protected abstract execute(sql: string): Promise<QueryRows>;
    /** The parts after USE, the last one is the schema. */
    protected use(...parts: string[]): void { this.schema = parts.at(-1); }

    protected async run(sql: string): Promise<QueryRows> {
        const parts = parseUse(sql);
        if (!parts) return this.execute(sql);
        this.use(...parts);
        return { affectedRows: 0 };
    }
}

const NAME = /"(?:[^"]|"")+"|`(?:[^`]|``)+`|[^\s"`.;]+/;
const USE = new RegExp(`^use\\s+((?:${NAME.source})(?:\\.(?:${NAME.source}))*)$`, "i");

/** ["catalog", "schema"] of `USE catalog.schema`, null for any other statement. */
export function parseUse(sql: string): string[] | null {
    return USE.exec(sql)?.[1].match(new RegExp(NAME, "g")).map(name => /^["`]/.test(name) ? name.slice(1, -1).split(name[0] + name[0]).join(name[0]) : name) ?? null;
}
