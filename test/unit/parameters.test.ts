import { test } from "node:test";
import * as assert from "node:assert/strict";
import { fillIn, parametersIn } from "@/shared/parameters";

const names = (sql: string, dbType = "PostgreSQL") => parametersIn(sql, dbType), fill = (sql: string, values: Record<string, string>, dbType = "PostgreSQL") => fillIn(sql, values, dbType);

test("finds the values that are left open", () => {
    assert.deepEqual(names("select * from t where a = :a and b in (:b) or a > :a -- :no"), ["a", "b"]);
    for (const none of ["select a::int, ':x', arr[1:n], \":y\" from t", "create trigger x begin update t set a = :new.a; delete from t where b = :old.b; end", "declare x int; select :y", "do $$ select :x $$", "begin x := :new; end"]) assert.deepEqual(names(none), [], none);
    assert.deepEqual(names("begin; delete from t where a = :a; commit"), ["a"]);
    assert.deepEqual(names("select @a := 1, `:b`, :c", "MySQL"), ["c"]);
    assert.deepEqual(names("select v:a.b, :c from t", "Snowflake"), ["c"]);
    assert.deepEqual(names("{\"a\": :x}", "MongoDB"), []);
});

test("puts the values in", () => {
    assert.equal(fill("select :a, :b, :c, :d, :e, :f, :a", { a: "5", b: "-1.50", c: "007", d: "it's", e: " NULL", f: "'42'" }), "select 5, -1.50, '007', 'it''s', NULL, '42', 5");
    assert.equal(fill("where a in (:ids) and b = :ids", { ids: "1, x,'a,b' , 3" }), "where a in (1, 'x', 'a,b', 3) and b = '1, x,''a,b'' , 3'");
    assert.equal(fill("where a in (:ids)", { ids: "" }), "where a in (NULL)");
    assert.equal(fill("select :a", { a: "'; drop table t; --" }), "select '''; drop table t; --'");
    assert.equal(fill("select :a, :b", { a: "\\'; drop table t", b: "now()" }, "MySQL"), "select '\\\\''; drop table t', 'now()'");
    assert.equal(fill("select :a, :b", { a: "true", b: "é" }, "SqlServer"), "select 1, N'é'");
    assert.equal(fill("select :a, :b", { a: "1" }), "select 1, :b");
});
