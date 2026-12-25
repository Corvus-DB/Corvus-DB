import { test } from "node:test";
import * as assert from "node:assert/strict";
import { asksForPlan, flatten, insidePlan, readDuckdb, readMssql, readMysql, readOracle, readPostgres, readRows, readSqlite, readText, readTidb, type PlanNode } from "@/shared/plan";

/** "title target*" with an indent, the star for a full table scan. */
const draw = (nodes: PlanNode[], depth = 0): string[] => nodes.flatMap(({ title, target, scan, rows, children }) => [`${" ".repeat(depth)}${title}${target ? ` ${target}` : ""}${scan ? "*" : ""}${rows != null ? ` ${rows}` : ""}`, ...draw(children, depth + 1)]);
const table = (name: string, access_type: string, more = {}) => ({ table: { table_name: name, access_type, rows_examined_per_scan: 7, cost_info: { prefix_cost: "0.35" }, used_columns: ["id"], ...more } });

test("mysql and mariadb", () => {
    const nodes = readMysql({ query_block: { select_id: 1, cost_info: { query_cost: "1.05" }, ordering_operation: { using_filesort: true, grouping_operation: { using_temporary_table: true, using_filesort: false, nested_loop: [table("u", "ALL"), table("o", "ref", { key: "user", attached_condition: "(`o`.`total` > 5)" })] } } } });
    assert.deepEqual(draw(nodes), ["Query 1", " Sort", "  Group", "   Nested loop", "    Full table scan u* 7", "    Index lookup o 7"]);
    assert.deepEqual(flatten(nodes).at(-1)!.notes, ["Index: user", "Condition: (`o`.`total` > 5)"]);
    const block = (id: number) => ({ dependent: false, query_block: { select_id: id, ...table("x", "ALL") } });
    assert.deepEqual(draw(readMysql({ query_block: { union_result: { using_temporary_table: true, table_name: "<union1,2>", access_type: "ALL", query_specifications: [block(1), block(2)] } } })), ["Query", " Union", "  Query 1", "   Full table scan x* 7", "  Query 2", "   Full table scan x* 7"]);
    assert.deepEqual(draw(readMysql({ query_block: { select_id: 1, ...table("d", "ALL", { materialized_from_subquery: block(2) }) } })), ["Query 1", " Read the rows d 7", "  Subquery, stored first", "   Query 2", "    Full table scan x* 7"]);
    assert.deepEqual(draw(readMysql({ query_block: { select_id: 1, filesort: { sort_key: "t.a", temporary_table: { nested_loop: [{ table: { table_name: "t", access_type: "ALL", rows: 3 } }] } } } })), ["Query 1", " Sort", "  Temporary table", "   Full table scan t* 3"]);
    assert.deepEqual(draw(readMysql({ query: "…", operation: "Table scan on <temporary>", table_name: "<temporary>", access_type: "table", inputs: [{ operation: "Table scan on u", table_name: "x_user", access_type: "table", estimated_rows: 1 }] })), ["Table scan on <temporary>", " Table scan on u* 1"]);
    assert.deepEqual(readMysql({ query_block: { select_id: 1, message: "No tables used" } })[0].notes, ["Note: No tables used"]);
});

test("postgres, duckdb, oracle and sqlite", () => {
    assert.deepEqual(draw([readPostgres({ "Node Type": "Hash Join", "Join Type": "Inner", "Plan Rows": 680, Plans: [{ "Node Type": "Seq Scan", "Relation Name": "x_order", Alias: "o", "Plan Rows": 680 }, { "Node Type": "Index Scan", "Relation Name": "u", Alias: "u", "Index Name": "u_pkey" }] })]), ["Hash Join 680", " Seq Scan x_order o* 680", " Index Scan u"]);
    assert.deepEqual(draw([readDuckdb({ name: "HASH_JOIN", extra_info: { "Join Type": "INNER" }, children: [{ name: "SEQ_SCAN ", children: [], extra_info: { Table: "main.x", "Estimated Cardinality": "5" } }] })]), ["HASH JOIN", " SEQ SCAN main.x 5"]);
    assert.deepEqual(draw(readOracle([{ id: 0, parent: null, operation: "SELECT STATEMENT" }, { id: 1, parent: 0, operation: "TABLE ACCESS", options: "FULL", object: "X", cardinality: 4 }])), ["SELECT STATEMENT", " TABLE ACCESS FULL X* 4"]);
    assert.deepEqual(draw(readSqlite([{ id: 2, parent: 0, detail: "CO-ROUTINE d" }, { id: 5, parent: 2, detail: "SCAN x_order USING COVERING INDEX i" }, { id: 9, parent: 0, detail: "SCAN d" }, { id: 12, parent: 0, detail: "SCAN x_user" }, { id: 14, parent: 0, detail: "SEARCH o USING INDEX x (user_id=?)" }, { id: 20, parent: 0, detail: "USE TEMP B-TREE FOR GROUP BY" }])),
        ["CO-ROUTINE d", " Full index scan x_order", "Scan d", "Full table scan x_user*", "Search o", "USE TEMP B-TREE FOR GROUP BY"]);
});

test("sql server", () => {
    const nodes = readMssql([{ NodeId: 1, Parent: 0, StmtText: "select 1", Type: "SELECT", TotalSubtreeCost: 0.03 }, { NodeId: 3, Parent: 1, PhysicalOp: "Clustered Index Scan", LogicalOp: "Clustered Index Scan", Argument: "OBJECT:([master].[dbo].[x_user].[PK_1] AS [u]), WHERE:([master].[dbo].[x_user].[name] as [u].[name]='x')", EstimateRows: 1, Type: "PLAN_ROW" }]);
    assert.deepEqual(draw(nodes), ["SELECT", " Clustered Index Scan x_user* 1"]);
    assert.deepEqual(nodes[0].children[0].notes, ["Index: PK_1", "WHERE:([x_user].[name] as [u].[name]='x')"]);
});

test("servers that answer with text", () => {
    assert.deepEqual(draw(readText(["Sort  (cost=1..2 rows=200 width=66)", "  Sort Key: a", "  ->  Hash Join  (cost=1..2 rows=3 width=4)", "        Hash Cond: (a = b)", "        ->  Seq Scan on x o  (cost=0..3 rows=6 width=4)", "              Filter: (total > 5)", "        ->  Hash  (cost=1)"])),
        ["Sort 200", " Hash Join 3", "  Seq Scan x o* 6", "  Hash"]);
    assert.deepEqual(draw(readText(["• sort", "│ order: +a", "│", "└── • scan", "      table: x@x_pkey", "      spans: FULL SCAN"])), ["• sort", " scan*"].map(line => line.replace("• ", "")));
    assert.deepEqual(draw(readTidb([{ id: "HashJoin_12", estRows: "10", "operator info": "inner" }, { id: "├─TableReader_15(Build)", estRows: "5" }, { id: "│ └─TableFullScan_13", estRows: "5", "access object": "table:x" }, { id: "└─IndexReader_9", estRows: "2" }])),
        ["HashJoin_12 10", " TableReader_15(Build) 5", "  TableFullScan_13 table:x* 5", " IndexReader_9 2"]);
});

test("the answer to an EXPLAIN that somebody wrote", () => {
    for (const sql of ["explain select 1", "/* why */ -- slow\n EXPLAIN (ANALYZE) select 1", "analyze format=json select 1", "desc select 1", "describe analyze select 1", "explain for connection 4"]) assert.ok(asksForPlan(sql), sql);
    for (const sql of ["desc item", "describe item", "analyze table item", "analyze item", "select 'explain'", "explain syntax select 1", "explained"]) assert.ok(!asksForPlan(sql), sql);
    assert.deepEqual(["explain select 1", "explain query plan select 1", "explain (format yaml, verbose) select 1", "explain extended format=tree select 1", "explain plan set statement_id = 'a' for select 1", "-- a\nexplain verbose select 1"].map(sql => insidePlan(sql)), Array(6).fill({ query: "select 1", ran: false }));
    assert.deepEqual([insidePlan("explain analyze verbose delete from x"), insidePlan("explain (analyze, buffers) delete from x"), insidePlan("analyze delete from x")], Array(3).fill({ query: "delete from x", ran: true }));

    const actual = (rows: Record<string, unknown>[]) => flatten(readRows(rows)!.nodes).map(({ title, target, scan, rows, cost, actual, ms, notes }) => [title + (scan ? "*" : ""), target, rows, cost, actual, ms, notes.join("; ")]);
    // mysql: the table, mariadb after running it, and the tree
    assert.deepEqual(actual([{ id: 1, select_type: "SIMPLE", table: "o", partitions: null, type: "ALL", key: null, rows: 3, filtered: 33.33, Extra: "Using where; Using temporary" }, { id: 1, select_type: "SUBQUERY", table: "u", type: "eq_ref", key: "PRIMARY", rows: 1, r_rows: 1, filtered: 100, Extra: null }, { id: 2, select_type: "SIMPLE", table: null, type: null, Extra: "No tables used" }]), [
        ["Full table scan*", "o", 3, undefined, undefined, undefined, "Keeps 33.33% of them; Using where; Using temporary"], ["Lookup by unique key", "u", 1, undefined, 1, undefined, "subquery; Index: PRIMARY"], ["No table", undefined, undefined, undefined, undefined, undefined, "No tables used"]]);
    assert.deepEqual(actual([{ EXPLAIN: "-> Table scan on <temporary>  (actual time=1.05..1.05 rows=2 loops=1)\n    -> Filter: ((o.total > 5) and (o.user_id is not null))  (cost=0.55 rows=1) (actual time=0.0108..0.0127 rows=2 loops=1)\n        -> Table scan on o  (cost=0.55 rows=3) (actual time=0.009..0.5 rows=3 loops=1)\n    -> Single-row index lookup on u using PRIMARY (id=o.user_id)  (cost=0.35..0.35 rows=1.2e+6) (actual time=0.0025..0.25 rows=1 loops=2)\n" }]), [
        ["Table scan", "<temporary>", undefined, undefined, 2, 1.05, ""], ["Filter: ((o.total > 5) and (o.user_id is not null))", undefined, 1, 0.55, 2, 0.0127, ""], ["Table scan*", "o", 3, 0.55, 3, 0.5, ""], ["Single-row index lookup", "u", 1.2e6, 0.35, 2, 0.5, "using PRIMARY (id=o.user_id)"]]);
    assert.deepEqual(actual([{ ANALYZE: JSON.stringify({ query_optimization: { r_total_time_ms: 0.01 }, query_block: { select_id: 1, cost: 0.02, r_total_time_ms: 0.014, filesort: { sort_key: "u.name", r_total_time_ms: 0.006, r_output_rows: 2, nested_loop: [{ table: { table_name: "u", access_type: "eq_ref", rows: 1, r_rows: 1, r_loops: 2, r_table_time_ms: 0.1, cost: 0.003 } }] } } }) }]), [
        ["Query 1", undefined, undefined, 0.02, undefined, 0.014, ""], ["Sort", undefined, undefined, undefined, 2, 0.006, "By: u.name"], ["Lookup by unique key", "u", 1, 0.003, 2, 0.1, ""]]);
    // postgres: a row for every line
    const lines = ["HashAggregate  (cost=79.27..81.27 rows=200 width=40) (actual time=0.004..0.004 rows=0 loops=1)", "  Group Key: u.name", "  Batches: 1  Memory Usage: 40kB", "  ->  Hash Join  (cost=38.58..75.87 rows=680 width=32) (actual time=0.002..0.5 rows=2 loops=3)", "        ->  Seq Scan on pg_temp.pl_o o  (cost=0.00..35.50 rows=680 width=4) (never executed)", "Planning:", "  Buffers: local hit=1", "Planning Time: 0.038 ms", "Execution Time: 0.026 ms"];
    assert.deepEqual(actual(lines.map(line => ({ "QUERY PLAN": line }))), [
        ["HashAggregate", undefined, 200, 81.27, 0, 0.004, "Group Key: u.name; Batches: 1  Memory Usage: 40kB; Buffers: local hit=1; Planning Time: 0.038 ms; Execution Time: 0.026 ms"], ["Hash Join", undefined, 680, 75.87, 6, 1.5, ""], ["Seq Scan*", "pg_temp.pl_o o", 680, 35.5, 0, undefined, "Never executed"]]);
    assert.deepEqual(actual([{ "QUERY PLAN": [{ Plan: { "Node Type": "Seq Scan", "Relation Name": "u", "Plan Rows": 9, "Total Cost": 2, "Actual Rows": 1, "Actual Loops": 2, "Actual Total Time": 0.5 } }] }]), [["Seq Scan*", "u", 9, 2, 2, 1, ""]]);
    // what cannot be read is shown as it is, and what is no plan stays a table
    for (const text of ["- Plan:\n    Node Type: \"Seq Scan\"", "<explain/>", "╭─ Projection ─╮"]) assert.deepEqual(readRows([{ x: text }]), { nodes: [], raw: text });
    assert.equal(readRows([{ addr: 0, opcode: "Init" }, { addr: 10, opcode: "Halt" }])!.raw, "addr  opcode\n0     Init\n10    Halt");
    assert.equal(readRows([{ Field: "id", Type: "int" }]), undefined);
});
