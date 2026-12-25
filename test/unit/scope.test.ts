import { test } from "node:test";
import * as assert from "node:assert/strict";
import { ctesOf, nameOf, placeAt, tableAt, visibleTables } from "@/shared/scope";

/** The place of the | in a query: the clause, and the tables with their columns if the query says those. */
function at(query: string, dbType = "MySQL") {
    const place = placeAt(query.replace("|", ""), query.indexOf("|"), dbType);
    if (!place) return null;
    const tables = visibleTables(place.scope).map(ref => [ref.path.join("."), ref.alias && ` ${ref.alias}`, ref.columns && `(${ref.columns})`].filter(Boolean).join(""));
    return [place.clause, [...place.qualifier, place.partial].join("."), ...tables].join(" | ");
}

test("the tables a place can use", () => {
    assert.equal(at("select | from shop.item i, brand where 1"), "columns |  | shop.item i | brand");
    assert.equal(at("select a, b.n| from item as b left join brand on x = 1"), "columns | b.n | item b | brand");
    assert.equal(at("select * from item i join brand b on |"), "on |  | item i | brand b");
    assert.equal(at("select * from item where id in (select item_id from tag t where |) and 1"), "columns |  | tag t | item");
    assert.equal(at("select * from item where id in (select 1 from tag) and |"), "columns |  | item");
    assert.equal(at("select | from (select id, max(x) as top, t.name from t) s join u"), "columns |  |  s(id,top,name) | u");
    assert.equal(at("with a as (select id, count(*) n from t), b(x, y) as (select 1, 2) select | from a join b on 1"), "columns |  | a(id,n) | b(x,y)");
    assert.equal(at("with a as (select | from t) select 1"), "columns |  | t");
    assert.equal(at("select 1 from a union select | from b"), "columns |  | b");
    assert.equal(at("select 1 from a order by |"), "columns |  | a");
    assert.equal(at("select count(*) from a group by na|"), "columns | na | a");
    assert.equal(at("update item set |"), "set |  | item");
    assert.equal(at("update item set a = 1 where |"), "columns |  | item");
    assert.equal(at("delete from item where |"), "columns |  | item");
    assert.equal(at("select extract(year from |) from item"), "columns |  | item");
    assert.equal(at("select a from [my table] where |; select 1 from b", "SqlServer"), "columns |  | my table");
    assert.equal(at("select 1 from a select | from b", "SqlServer"), "columns |  | b");
    assert.equal(at("insert into item select | from brand"), "columns |  | brand");
});

test("what can be written", () => {
    assert.equal(at("select * from |"), "table | ");
    assert.equal(at("select * from it|"), "table | it");
    assert.equal(at("select * from shop.|"), "table | shop.");
    assert.equal(at("select * from a join |"), "table |  | a");
    assert.equal(at("select * from a, |"), "table |  | a");
    assert.equal(at("select * from item |"), "after table |  | item");
    assert.equal(at("insert into item (id, |)"), "into columns |  | item");
    assert.equal(at("insert into item (id) values (|"), "values |  | item");
    assert.equal(at("select * from a join b using (|"), "using |  | a | b");
    assert.equal(at("|"), "start | ");
    assert.equal(at("sel|"), "start | sel");
    assert.equal(at("create table |"), "ddl | ");
    assert.equal(at("call |"), "call | ");
    for (const query of ["select 'a|b'", "select 1 -- x|", "select /* | */ 1", "select 'a|"]) assert.equal(at(query), null, query);
    assert.equal(at("select 'a' | from b"), "columns |  | b");
    const { scope, joined, join } = placeAt("with x as (select 1 as a) select * from x join y on ", 52, "MySQL")!;
    assert.deepEqual([ctesOf(scope).map(nameOf), nameOf(joined!), join], [["x"], "y", true]);
});

test("the table under the pointer", () => {
    const at = (sql: string) => { const found = tableAt(sql.replace("|", ""), sql.indexOf("|"), "MySQL"); return found && `${found.path.join(".")}${found.sure ? "" : "?"}`; };
    assert.deepEqual([
        "select * from it|em", "select * from shop.`it|em` i", "select |i.name from item i", "select i.na|me from item i", "select na|me from item", "select item.na|me from item", "select it|em.name from item",
        "with c as (select 1) select * from |c", "update it|em set a = 1", "insert into it|em(a) values(1)", "delete from |item", "drop table shop.it|em", "truncate it|em", "select 1; select * from |b; select * from d", "sel|ect 1", "select * from (select 1) |x", "select '|item' from b", "alter table it|em add b int",
    ].map(at), ["item", "shop.item", "item", undefined, undefined, undefined, "item", undefined, "item", "item", "item", "shop.item?", "item?", "b", undefined, undefined, undefined, "item?"]);
});
