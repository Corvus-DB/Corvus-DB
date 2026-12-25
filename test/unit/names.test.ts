import { test } from "node:test";
import * as assert from "node:assert/strict";
import { checksIn, closest } from "@/shared/names";

const names = (sql: string, dbType = "MySQL") => { const { tables, columns } = checksIn(sql, dbType); return [tables.map(({ text }) => text), columns.map(({ name, alias }) => alias ? `${alias}?` : name)]; };

test("only what has to be a table or a column is checked", () => {
    assert.deepEqual(names("select a, u.b, now(), count(*) c from `shop`.t u where d = 'x' order by c, a"), [["`shop`.t"], ["a", "b", "d", "a"]]);
    for (const [sql, dbType] of [
        ["select extract(year from now()), timestampdiff(day, 1, 2), interval 1 day, cast(1 as unsigned), current_date, null, true from t"], ["select date '2020-01-01', x'ff', 1e5 from t"],
        ["select sum(1) over (partition by 1 order by 2 rows between unbounded preceding and current row) from t"], ["select * from t limit 5 offset x"],
        ["select t from t", "PostgreSQL"], ["select ctid, make_date(year => 1) from t", "PostgreSQL"], ["select f.x, y from generate_series(1, 2) f", "PostgreSQL"], ["insert into t values (1) on conflict do update set excluded.a = 1", "PostgreSQL"],
        ["select top 5 total = 1, getdate() from t order by total", "SqlServer"], ["select @x, $action from t", "SqlServer"],
    ]) assert.deepEqual(names(sql, dbType)[1], [], sql);
    assert.deepEqual(names("create table n (a int); alter table m add z int; select a, z, q from m join n on q = 1; create procedure p() begin select v into w from r; end; select k from l"), [[], ["q", "q"]]);
    assert.deepEqual(names("select * into #x from t; select a from #x", "SqlServer"), [["t"], ["a"]]);
    assert.deepEqual(names("with recursive c(n) as (select 1 union all select n + 1 from c) select n, m from c"), [[], ["n", "n", "m"]]);
});

test("the name that was meant", () => {
    assert.deepEqual([closest("usre", ["order", "user"]), closest("ID", ["id2", "id"]), closest("zz", ["name"]), closest("custmer_id", ["customer_id", "id"])], ["user", "id", undefined, "customer_id"]);
});
