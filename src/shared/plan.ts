/** How a server would run a query. Every server says it in its own way; here it becomes one kind of tree. */

export interface PlanNode {
    title: string;
    /** The table or index it reads. */
    target?: string;
    notes: string[];
    /** What the server expects. */
    rows?: number;
    cost?: number;
    /** What it came to, when the query was run: the rows and the milliseconds of all rounds together. */
    actual?: number;
    ms?: number;
    /** Reads every row of a table. */
    scan?: boolean;
    children: PlanNode[];
}

type Fields = Record<string, any>;
const number = (value: unknown) => value == null || value === "" || isNaN(Number(value)) ? undefined : Number(value);
const times = (value: unknown, loops: unknown = 1) => number(value) == null ? undefined : number(value)! * (number(loops) ?? 1);
const note = (label: string, value: unknown) => value == null || value === "" || Array.isArray(value) && !value.length ? [] : [`${label}: ${Array.isArray(value) ? value.join(", ") : value}`];
const isObject = (value: unknown): value is Fields => !!value && typeof value == "object";

export const flatten = (nodes: PlanNode[]): PlanNode[] => nodes.flatMap(node => [node, ...flatten(node.children)]);

const ACCESS: Record<string, string> = {
    ALL: "Full table scan", index: "Full index scan", range: "Index range", ref: "Index lookup", ref_or_null: "Index lookup, null too", eq_ref: "Lookup by unique key", const: "One row by key", system: "One row",
    fulltext: "Full-text index", index_merge: "Several indexes", unique_subquery: "Lookup by unique key", index_subquery: "Index lookup", hash_ALL: "Full table scan", hash_index: "Full index scan",
};
const STEPS: Record<string, string> = {
    grouping_operation: "Group", duplicates_removal: "Remove duplicates", union_result: "Union", windowing: "Window functions", buffer_result: "Buffer", temporary_table: "Temporary table", filesort: "Sort", "block-nl-join": "Block nested loop",
    materialized_from_subquery: "Subquery, stored first", attached_subqueries: "Subquery", optimized_away_subqueries: "Subquery, already answered", select_list_subqueries: "Subquery in the select list", having_subqueries: "Subquery", subqueries: "Subquery",
    order_by_subqueries: "Subquery", group_by_subqueries: "Subquery", insert_from: "Rows to insert",
};

/** MySQL and MariaDB: objects in objects, where the name of the property says what it is. MySQL also has a newer kind, with `inputs`. */
export function readMysql(root: Fields): PlanNode[] {
    const plan = root.query_plan ?? root;
    if (plan.operation) return [mysqlStep(plan)];
    return mysqlNodes(root);
}

const mysqlStep = ({ operation, inputs = [], table_name: table, access_type, estimated_rows, estimated_total_cost, actual_rows, actual_last_row_ms, actual_loops }: Fields): PlanNode => ({
    title: operation, notes: [], rows: number(estimated_rows), cost: number(estimated_total_cost), actual: times(actual_rows, actual_loops), ms: times(actual_last_row_ms, actual_loops), scan: access_type == "table" && !/^</.test(table) || undefined, children: inputs.map(mysqlStep),
});

function mysqlNodes(object: Fields): PlanNode[] {
    return Object.entries(object).flatMap(([key, value]): PlanNode[] => {
        if (!isObject(value) || /cost/.test(key)) return [];
        if (Array.isArray(value)) {
            const children = value.filter(isObject).flatMap(mysqlNodes);
            if (!children.length) return [];
            return key == "nested_loop" && children.length > 1 ? [{ title: "Nested loop", notes: [], children }] : STEPS[key] ? [{ title: STEPS[key], notes: [], children }] : children;
        }
        if (key == "table") return [mysqlTable(value)];
        const children = mysqlNodes(value);
        if (key == "query_block") return [{ title: `Query ${value.select_id ?? ""}`.trim(), notes: note("Note", value.message ?? value.table?.message), cost: number(value.cost_info?.query_cost ?? value.cost), ms: number(value.r_total_time_ms), children: children.filter(({ title }) => title) }];
        const title = key == "ordering_operation" ? value.using_filesort && "Sort" : STEPS[key];
        return title ? [{ title, notes: [...note("By", value.sort_key), ...value.using_temporary_table ? ["Uses a temporary table"] : [], ...value.using_filesort && title != "Sort" ? ["Sorts"] : []], actual: number(value.r_output_rows), ms: number(value.r_total_time_ms), children }] : children;
    });
}

function mysqlTable({ table_name: name, access_type: access = "", key, rows_examined_per_scan, rows, filtered, attached_condition, using_index, cost_info, cost, insert, ...rest }: Fields): PlanNode {
    const made = /^</.test(name) || !!rest.materialized_from_subquery || !!rest.materialized;
    return {
        title: insert ? "Insert" : made && /ALL$/.test(access) ? "Read the rows" : ACCESS[access] ?? access, target: name, rows: number(rows_examined_per_scan ?? rows), cost: number(cost_info?.prefix_cost ?? cost), actual: times(rest.r_rows, rest.r_loops), ms: number(rest.r_table_time_ms), scan: !made && /ALL$/.test(access) || undefined,
        notes: [...note("Index", key), ...using_index ? ["The index has all it needs"] : [], ...note("Condition", attached_condition), ...number(filtered) != null && number(filtered)! < 100 ? [`Keeps ${number(filtered)}% of them`] : []],
        children: mysqlNodes(rest),
    };
}

/** The table that EXPLAIN answers with: a row for every table, in the order they are read. */
const mysqlRow = ({ table, type, select_type: kind, Extra: extra, ...rest }: Fields): PlanNode => {
    const node = mysqlTable({ ...rest, table_name: table, access_type: type ?? "" });
    return { ...node, title: node.title || "No table", target: table ?? undefined, notes: [.../^(SIMPLE|PRIMARY)$/.test(kind ?? "SIMPLE") ? [] : [String(kind).toLowerCase()], ...node.notes, ...extra ? [extra] : []] };
};

const SHOWN = ["Join Type", "Hash Cond", "Merge Cond", "Join Filter", "Index Cond", "Recheck Cond", "Filter", "Sort Key", "Group Key", "Subplan Name", "One-Time Filter", "Workers Planned"];
/** PostgreSQL and its relatives, and ClickHouse, which copied the look of it. */
export function readPostgres(plan: Fields): PlanNode {
    const type = plan["Node Type"] ?? "", index = plan["Index Name"], table = plan["Relation Name"], alias = plan.Alias;
    return {
        title: [plan["Partial Mode"] == "Partial" && "Partial", plan.Strategy == "Hashed" && "Hash", plan.Operation, type].filter(Boolean).join(" "), target: table ? alias && alias != table ? `${table} ${alias}` : table : plan.Description || plan["CTE Name"] || plan["Function Name"] || undefined,
        notes: [...note("Index", index), ...SHOWN.flatMap(name => note(name, plan[name])), ...(plan.Indexes ?? []).flatMap((used: Fields) => note(`${used.Type} index`, [used.Condition, used["Selected Granules"] != null && `${used["Selected Granules"]} of ${used["Initial Granules"]} granules`].filter(Boolean)))],
        rows: number(plan["Plan Rows"]), cost: number(plan["Total Cost"]), actual: times(plan["Actual Rows"], plan["Actual Loops"]), ms: times(plan["Actual Total Time"], plan["Actual Loops"]), scan: /Seq Scan$/.test(type) || undefined, children: (plan.Plans ?? []).map(readPostgres),
    };
}

export function readDuckdb({ operator_name, name = operator_name ?? "", children = [], extra_info: extra = {}, intermediate_rows, operator_cardinality, timing, operator_timing }: Fields): PlanNode {
    const { Table, "Estimated Cardinality": rows, ...rest } = isObject(extra) ? extra : { Text: extra } as Fields;
    return { title: name.trim().replaceAll("_", " "), target: Table, notes: Object.entries(rest).flatMap(([label, value]) => note(label, value)), rows: number(rows), actual: number(intermediate_rows ?? operator_cardinality), ms: times(timing ?? operator_timing, 1000), children: children.map(readDuckdb) };
}

/** Rows that name their parent. */
function nest(rows: { id: unknown; parent: unknown; node: PlanNode }[]): PlanNode[] {
    const known = new Map(rows.map(({ id, node }) => [String(id), node])), roots: PlanNode[] = [];
    for (const { id, parent, node } of rows) {
        const above = parent == null || String(id) == String(parent) ? undefined : known.get(String(parent));
        (above?.children ?? roots).push(node);
    }
    return roots;
}

export function readSqlite(rows: Fields[]): PlanNode[] {
    const made = new Set(rows.map(({ detail }) => /^(?:MATERIALIZE|CO-ROUTINE) (\S+)/.exec(detail)?.[1]));
    return nest(rows.map(({ id, parent, detail }) => {
        const [, how, , name, rest = ""] = /^(SCAN|SEARCH) (TABLE )?([^\s(]+)\s*(.*)$/.exec(detail) ?? [], scan = how == "SCAN" && name != "CONSTANT" && !/USING .*INDEX/.test(rest) && !made.has(name);
        return { id, parent, node: { title: scan ? "Full table scan" : how == "SCAN" && /INDEX/.test(rest) ? "Full index scan" : how ? how[0] + how.slice(1).toLowerCase() : detail, target: name, notes: rest ? [rest] : [], scan: scan || undefined, children: [] } };
    }));
}

/** SQL Server, SHOWPLAN_ALL. */
export function readMssql(rows: Fields[]): PlanNode[] {
    return nest(rows.map(({ NodeId, Parent, PhysicalOp, LogicalOp, Argument, EstimateRows, TotalSubtreeCost, StmtText, Type }) => {
        const names = /OBJECT:\(((?:\[[^\]]*\]\.?)+)/.exec(Argument ?? "")?.[1].match(/\[([^\]]*)\]/g)?.map(name => name.slice(1, -1)), scan = /^(Table Scan|Clustered Index Scan)$/.test(PhysicalOp ?? "");
        const rest = String(Argument ?? "").replace(/^OBJECT:\([^)]*\)(,\s*)?/, "").replace(/\[[^\]]+\]\.\[[^\]]+\]\.(?=\[[^\]]+\]\.\[)/g, "");
        return {
            id: NodeId, parent: Parent == 0 ? null : Parent, node: {
                title: PhysicalOp ? LogicalOp && LogicalOp != PhysicalOp ? `${PhysicalOp} (${LogicalOp})` : PhysicalOp : Type ?? "Query", target: names?.[2], notes: [...note("Index", names?.[3]), ...rest && Type == "PLAN_ROW" ? [rest] : PhysicalOp ? [] : [String(StmtText ?? "").trim()]],
                rows: number(EstimateRows), cost: number(TotalSubtreeCost), scan: scan || undefined, children: [],
            },
        };
    }));
}

/** Oracle, from its plan_table. */
export const readOracle = (rows: Fields[]): PlanNode[] => nest(rows.map(({ id, parent, operation, options, object, cardinality, cost, access, filter }) => ({
    id, parent, node: { title: [operation, options].filter(Boolean).join(" "), target: object ?? undefined, notes: [...note("Access", access), ...note("Filter", filter)], rows: number(cardinality), cost: number(cost), scan: operation == "TABLE ACCESS" && options == "FULL" || undefined, children: [] },
})));

const SCAN = /\b(full (table )?scan|seq(uential)? ?scan|table(full)? ?scan|tablescan)\b/i;
const NUMBER = "(\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?)", COST = RegExp(`\\bcost=(?:[\\d.e+-]+?\\.\\.)?${NUMBER}`), ROWS = RegExp(`\\brows=${NUMBER}`), TIME = RegExp(`\\btime=(?:[\\d.e+-]+?\\.\\.)?${NUMBER}`), LOOPS = /\bloops=(\d+)/;
/** `Seq Scan on item i  (cost=0..35.5 rows=680 width=4) (actual time=0.1..0.2 rows=3 loops=1)` */
function step(text: string): PlanNode {
    const [, actual = ""] = /\((actual [^()]*)\)/.exec(text) ?? [], expected = text.replace(/\(actual [^()]*\)/, ""), never = /\(never executed\)/.test(text);
    const name = text.replace(/\s*\((cost=|actual |never executed)[^()]*\)/g, "").trim();
    const [, title = name, target, more] = /^(Insert|Update|Delete|Merge|[^:]*?\b(?:scan|lookup|search)\b[^:]*?) on (\S+(?: (?!using\b|with\b|over\b)\w+)?)(?: (.+))?$/i.exec(name) ?? [];
    const loops = LOOPS.exec(actual)?.[1];
    return {
        title, target, notes: [...more ? [more] : [], ...never ? ["Never executed"] : []], rows: number(ROWS.exec(expected)?.[1]), cost: number(COST.exec(expected)?.[1]),
        actual: never ? 0 : times(ROWS.exec(actual)?.[1], loops), ms: times(TIME.exec(actual)?.[1], loops), scan: SCAN.test(title) && !target?.startsWith("<") || undefined, children: [],
    };
}

/** Whatever else servers answer: lines, where the indentation tells what belongs to what. */
export function readText(lines: string[]): PlanNode[] {
    const root: PlanNode = { title: "", notes: [], children: [] }, open = [{ depth: -1, node: root }];
    for (const line of lines.flatMap(text => text.split("\n"))) {
        const [, marks, text] = /^([\s|+\-─└├│┌┐┘┤`>•*\\/=]*)(.*?)\s*$/u.exec(line)!, depth = marks.length, last = open.at(-1)!.node;
        if (!text) continue;
        if (root.children[0] && /^(Planning|Execution|Total runtime|JIT|Trigger)\b.*:/.test(text)) { // about all of it
            open.splice(1, Infinity, { depth: 0, node: root.children[0] });
            if (!text.endsWith(":")) root.children[0].notes.push(text);
            continue;
        }
        if (last != root && /^[\s|│]+$/.test(marks) && /^[\w ]+(:|=) ?\S/.test(text)) { // about the one above
            last.notes.push(text);
            if (SCAN.test(text)) last.scan = true;
            continue;
        }
        while (open.at(-1)!.depth >= depth) open.pop();
        const node = step(text);
        open.at(-1)!.node.children.push(node);
        open.push({ depth, node });
    }
    return root.children;
}

/** TiDB draws the tree into the first column. */
export function readTidb(rows: Fields[]): PlanNode[] {
    const nodes = readText(rows.map(({ id }) => id)), all = flatten(nodes);
    rows.forEach((row, i) => { if (all[i]) Object.assign(all[i], { rows: number(row.estRows), target: row["access object"] || undefined, notes: note("Info", row["operator info"]), scan: /TableFullScan/.test(row.id) || undefined }); });
    return nodes;
}

export interface PlanText { nodes: PlanNode[]; /** As the server said it. */ raw: string }

/** A query that asks for a plan. `DESCRIBE item` does not, `DESCRIBE SELECT ...` does. */
export const asksForPlan = (sql: string) => /^(\s|--.*\n|#.*\n|\/\*[^]*?\*\/)*(explain\b(?!\s+(syntax|ast|query\s+tree|pipeline|estimate)\b)|(desc|describe|analyze)\s+((analyze|extended|format\s*=\s*\w+)\s+)*(select|with|insert|update|delete|replace)\b)/i.test(sql);

/** The query in it, and whether the answer took running that. */
export function insidePlan(sql: string) {
    const [head] = /^(\s|--.*\n|#.*\n|\/\*[^]*?\*\/)*\w+(\s+query\s+plan\b|\s+plan\b[^]*?\bfor\b)?(\s*\([^)]*\)(?=\s*\w)|\s+(analy[sz]e|verbose|extended|partitions|format\s*=?\s*\w+)\b)*\s*/i.exec(sql)!;
    return { query: sql.slice(head.length), ran: /\banaly[sz]e\b/i.test(head) };
}

/** Lines the columns up. */
function columns(rows: Fields[]): string {
    const names = Object.keys(rows[0]), lines = [names, ...rows.map(row => names.map(name => String(row[name] ?? "")))], widths = names.map((_, i) => lines.reduce((most, line) => Math.max(most, line[i].length), 0));
    return lines.map(line => line.map((text, i) => text.padEnd(widths[i])).join("  ").trimEnd()).join("\n");
}

/** What a server answered, as steps: recognized by its shape. No steps when it is a plan, but not one that can be read here. Undefined when it is something else. */
export function readRows(rows: Fields[]): PlanText | undefined {
    const [first] = rows;
    if (!first) return undefined;
    if ("select_type" in first && "table" in first) return { nodes: rows.map(mysqlRow), raw: columns(rows) };
    if ("estRows" in first) return { nodes: readTidb(rows), raw: columns(rows) };
    if ("detail" in first && "parent" in first) return { nodes: readSqlite(rows), raw: rows.map(({ detail }) => detail).join("\n") };
    if ("opcode" in first) return { nodes: [], raw: columns(rows) };
    if ("children" in first && "extra_info" in first) return readJson(rows.map(row => ({ ...row, children: parsed(row.children), extra_info: parsed(row.extra_info) })));
    const name = "explain_value" in first ? "explain_value" : Object.keys(first)[0];
    if (name != "explain_value" && Object.keys(first).length > 1) return undefined;
    const values = rows.map(row => row[name]).filter(value => value != null);
    if (isObject(values[0])) return readJson(values[0]);
    const text = values.join("\n");
    if (/^\s*[[{]/.test(text)) for (const joined of [text, values.join("")]) try { return readJson(JSON.parse(joined)); } catch { /* a long answer may be cut in the middle of a word */ }
    return { nodes: /^\s*(<|- |[╭┌])/.test(text) ? [] : readText(text.split("\n")), raw: text }; // xml, yaml and drawings
}

const parsed = (value: unknown) => typeof value == "string" && /^\s*[[{]/.test(value) ? JSON.parse(value) : value;

function readJson(plan: any): PlanText {
    const list: Fields[] = Array.isArray(plan) ? plan : [plan], [first = {}] = list;
    const nodes = first.Plan ? list.map(({ Plan }) => readPostgres(Plan)) : first.query_block || first.query_plan || first.operation ? readMysql(first)
        : first.extra_info && first.children ? list.map(readDuckdb) : (first.operator ?? first.children ?? []).map(readDuckdb);
    return { nodes, raw: JSON.stringify(plan, null, 2) };
}
