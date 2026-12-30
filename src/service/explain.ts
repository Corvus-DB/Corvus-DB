import type { Node } from "@/model/interface/node";
import { MessageType } from "@/common/constants";
import { fillIn } from "@/shared/parameters";
import { asksForPlan, insidePlan, readMssql, readOracle, readRows, type PlanText } from "@/shared/plan";
import { DatabaseType, serverOf } from "@/shared/servers";
import { isSql, splitStatements } from "@/shared/sql";
import type { MSSqlConnnection } from "./connect/mssqlConnection";
import { askFor } from "./parameters";
import { QueryUnit } from "./queryUnit";
import { QueryPage } from "./result/query";
import { Transactions } from "./transactions";

type Rows = Record<string, any>[];

/** Shows how the server would run a query. It does not run. `tab` is where the last plan was shown. */
export async function explain(sql: string, node: Node, tab?: string) {
    if (!node) throw new Error("Choose a database first.");
    if (!isSql(node.dbType)) throw new Error(`${serverOf(node.dbType).label} has no plans to show here.`);
    const [written, ...more] = splitStatements(sql, node.dbType);
    if (!written) throw new Error("There is no query to explain here.");
    if (more.length) throw new Error("Select one statement to explain.");
    if (asksForPlan(written)) return QueryUnit.runQuery(written, node, { viewId: tab });
    const values = await askFor(written, node.dbType);
    if (!values) return;

    const queryOption = { viewId: tab ?? QueryPage.planTab(), run: QueryUnit.nextRun(), values }, title = "Plan", start = Date.now();
    await QueryPage.send({ connection: node, type: MessageType.RUN, queryOption, res: { sql: written, title } });
    try {
        const plan = await planOf(node, fillIn(written, values, node.dbType));
        await QueryPage.send({ connection: node, type: MessageType.PLAN, queryOption, res: { sql: written, title, ...plan, costTime: Date.now() - start } });
    } catch (error) {
        Transactions.acknowledge(node, error);
        await QueryPage.send({ connection: node, type: MessageType.ERROR, queryOption, res: { sql: written, title, message: error?.message ?? String(error) } });
    }
}

/** What to say between EXPLAIN and the query to hear the most. */
const wordsFor = (dbType: string) => ({ mysql: "FORMAT=JSON", postgres: "(FORMAT JSON)", sqlite: "QUERY PLAN" } as Record<string, string>)[serverOf(dbType).family]
    ?? ({ [DatabaseType.DUCKDB]: "(FORMAT JSON)", [DatabaseType.CLICKHOUSE]: "json = 1, indexes = 1" } as Record<string, string>)[dbType];

export async function planOf(node: Node, sql: string): Promise<PlanText> {
    const ask = async (words = "") => readRows(await node.execute<Rows>(`EXPLAIN ${words} ${sql}`, undefined, false)), words = wordsFor(node.dbType);
    if (serverOf(node.dbType).family == "mssql") return planOfMssql(node, sql);
    if (node.dbType == DatabaseType.ORACLE) return planOfOracle(node, sql);
    let first: Error | undefined;
    const found = words && await ask(words).catch(error => { first = error; return undefined; });
    if (found && found.nodes.length) return found;
    // what an older server or a relative understands. When that fails as well, the query is what is wrong
    return await ask().catch(error => { throw first ?? error; }) ?? { nodes: [], raw: "The server had no answer." };
}

/** The plan in the answer to an EXPLAIN that somebody wrote. Undefined when it is something else. What ran for it does not run again. */
export async function planIn(sql: string, node: Node, rows: unknown): Promise<PlanText | undefined> {
    const { query, ran } = insidePlan(sql), oracle = node.dbType == DatabaseType.ORACLE; // which answers with "Explained"
    const plan = Array.isArray(rows) ? readRows(rows) : undefined;
    if (plan?.nodes.length || !plan && !oracle || ran || !query) return plan;
    const read = await planOf(node, query).catch(() => undefined);
    return plan ? { ...plan, nodes: read?.nodes ?? [] } : read;
}

async function planOfMssql(node: Node, sql: string): Promise<PlanText> {
    const rows = await (await node.getConnection() as MSSqlConnnection).planOf(sql);
    return { nodes: readMssql(rows), raw: rows.map(({ StmtText }) => String(StmtText).trimEnd()).join("\n") };
}

async function planOfOracle(node: Node, sql: string): Promise<PlanText> {
    const id = `corvusDB${Date.now()}`;
    await node.execute(`EXPLAIN PLAN SET STATEMENT_ID = '${id}' FOR ${sql}`, undefined, false);
    const rows = await node.execute<Rows>(`SELECT id "id", parent_id "parent", operation "operation", options "options", object_name "object", cardinality "cardinality", cost "cost", access_predicates "access", filter_predicates "filter" FROM plan_table WHERE statement_id = '${id}' ORDER BY id`, undefined, false);
    const nodes = readOracle(rows);
    return { nodes, raw: rows.map(row => Object.values(row).filter(value => value != null).join("  ")).join("\n") };
}
