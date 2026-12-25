import { onlySelects } from "@/shared/writes";
import { test } from "node:test";
import * as assert from "node:assert/strict";
import "@/extension";
import { driverOf } from "@/service/drivers";
import { SERVERS } from "@/shared/servers";
import { isSql } from "@/shared/sql";
import { plainName, tokenize } from "@/shared/tokens";
import { affectedSql, commitsByItself, redisWrites, transactionControl, writes } from "@/shared/writes";

const split = (sql: string, dbType: string) => tokenize(sql, dbType).map(({ kind, text }) => `${kind}:${text}`).join(" ");

test("text and names of each server", () => {
    assert.equal(split(`a.\`b\` = "x" -- it's\n+ 'y\\'z' # ;`, "MySQL"), `word:a symbol:. name:\`b\` symbol:= text:"x" symbol:+ text:'y\\'z'`);
    assert.equal(split(`"b" = 'C:\\'; e'it\\'s' $a$ ; ' $a$ x::int`, "PostgreSQL"), `name:"b" symbol:= text:'C:\\' symbol:; text:e'it\\'s' text:$a$ ; ' $a$ word:x symbol::: word:int`);
    assert.equal(split("[my table].x #tmp 1.5e3", "SqlServer"), "name:[my table] symbol:. word:x word:#tmp number:1.5e3");
    assert.equal(split("5--1;x", "MySQL"), "number:5 symbol:- symbol:- number:1 symbol:; word:x");
    assert.equal(plainName({ kind: "name", text: "\"a\"\"b\"" }), "a\"b");
});

test("what changes something", () => {
    const check = (expected: boolean, dbType: string, ...statements: string[]) => { for (const sql of statements) assert.equal(writes(sql, dbType), expected, `${dbType}: ${sql}`); };
    check(false, "MySQL", "select * from t", "(select 1) union (select 2)", "select replace(a, 'delete', 'x') from t", "with a as (select 1) select * from a for update", "show tables", "explain delete from t", "use shop", "set names utf8",
        "-- delete from t\nselect 1", "select '; delete from t'", "select 1; select 2;", "desc t", "start transaction", "/* delete */ select 1");
    check(true, "MySQL", "delete from t", "select 1; drop table t", "/*!50000 delete from t */", "select 5--1;delete from t", "select 1 # '\n; delete from t; # '", "select * from t into outfile '/x'", "call p()", "set global x = 1", "set session transaction read write",
        "analyze update t set a = 1", "load data infile 'x' into table t", "with a as (select 1) delete from t", "do sleep(1)", "replace into t values(1)", "/*metadata*/ delete from t", "grant all on t to x");
    check(false, "PostgreSQL", "select \"delete\" from t", "select 'C:\\' from t where update", "explain analyze select 1", "table t", "values (1)", "set search_path to x", "begin isolation level serializable");
    check(true, "PostgreSQL", "select 'C:\\'; delete from t where a = 'x'", "explain analyze delete from t", "with d as (delete from t returning *) select * from d", "select * into x from t", "do $$ begin end $$", "copy t from '/x'", "set default_transaction_read_only = off", "begin read write", "vacuum");
    check(false, "SqlServer", "select [delete] from t", "exec sp_helptext 'x'", "sp_who", "set showplan_all on");
    check(true, "SqlServer", "select 1 delete from t", "exec p", "sp_rename 'a', 'b'", "select * into x from t", "sp_who drop table t");
    check(false, "SQLite", "pragma table_info('t')", "pragma main.table_info(t)", "pragma foreign_keys", "explain query plan delete from t");
    check(true, "SQLite", "pragma user_version = 3", "pragma user_version(3)", "pragma wal_checkpoint", "vacuum", "attach 'x' as y");
    check(false, "MongoDB", "db('a').collection('b').find({name:'deleteMany('}).limit(10).toArray()", "show dbs", "db(\"a\").collection('b').aggregate([{$match:{a:{$gte:1}}}]).toArray()", "db('a').listCollections().toArray()");
    check(true, "MongoDB", "db('a').collection('b').deleteMany({})", "db('a').collection('b')['deleteMany']({})", "db('a').collection('b').aggregate([{$out:'c'}])", "db('a').collection('b').aggregate([{'$merge':'c'}])", "db('a').dropDatabase()", "db('a').command({drop:'b'})");
    check(false, "ElasticSearch", "GET /_cat/indices", "POST /item/_search\n{}", "HEAD /x");
    check(true, "ElasticSearch", "DELETE /item", "POST /item/_doc\n{}", "POST /_bulk\n{}", "POST /item/_delete_by_query\n{}", "PUT /item/_search");
    check(false, "Neo4j", "match (n:Create) where n.set = 1 return n", "call db.labels()");
    check(true, "Neo4j", "match (n) detach delete n", "create (n)", "call apoc.periodic.commit('x')");
    assert.deepEqual([redisWrites("GET", "a"), redisWrites("config", "GET"), redisWrites("config", "set"), redisWrites("FLUSHALL"), redisWrites("eval", "x")], [false, false, true, true, true]);
});

test("what the tree asks for is never taken for a change", () => {
    for (const { type } of SERVERS.filter(({ type }) => isSql(type))) {
        const dialect: any = new (driverOf(type).dialect)();
        for (const name of ["showDatabases", "showSchemas", "showTables", "showViews", "showColumns", "showUsers", "showIndex", "showTableSource", "showViewSource", "showProcedures", "showFunctions", "showTriggers", "showProcedureSource", "showFunctionSource", "showTriggerSource", "processList", "variableList", "statusList", "counters", "pingDataBase", "truncateDatabase"]) {
            let sql: string | undefined;
            try { sql = dialect[name]?.("shop", "item"); } catch { continue; /* not on this server */ }
            if (sql) assert.equal(writes(sql, type), false, `${type} ${name}: ${sql}`);
        }
        assert.equal(writes(dialect.buildPageSql("shop", "item", 100) ?? "select 1", type), false, type);
    }
});

test("transactions", () => {
    const control = (sql: string, dbType = "MySQL") => transactionControl(sql, dbType);
    assert.deepEqual(["BEGIN;", "start transaction read only", "commit", "ROLLBACK work;", "rollback to savepoint a", "select 1", "begin; select 1"].map(sql => control(sql)), ["begin", "begin", "commit", "rollback", undefined, undefined, undefined]);
    assert.deepEqual([control("begin tran", "SqlServer"), control("begin select 1 end", "SqlServer"), control("begin read write", "PostgreSQL"), control("end", "PostgreSQL"), control("begin null; end;", "Oracle")], ["begin", undefined, "begin", "commit", undefined]);
    assert.deepEqual([commitsByItself("truncate t", "MySQL"), commitsByItself("create temporary table t(a int)", "MySQL"), commitsByItself("drop table t", "PostgreSQL"), commitsByItself("update t set a = 1", "MySQL")], [true, false, false, false]);
});

test("how many rows a change is about", () => {
    assert.equal(affectedSql("update shop.item i set a = (select max(b) from c where d = 1) where i.id > 3;", "MySQL"), "SELECT count(*) AS total FROM shop.item i where i.id > 3");
    assert.equal(affectedSql("DELETE FROM \"item\" WHERE a = 'where' RETURNING id", "PostgreSQL"), "SELECT count(*) AS total FROM \"item\" WHERE a = 'where'");
    assert.equal(affectedSql("delete from item", "MySQL"), "SELECT count(*) AS total FROM item");
    assert.deepEqual(["update a, b set x = 1", "delete from a using b", "update a set x = 1 from b", "delete from a where x = 1 limit 5", "insert into a values(1)", "delete a from a join b", "update a set x=1; update b set x=1"].map(sql => affectedSql(sql, "MySQL")), Array(7).fill(null));
});

test("what can be analyzed", () => {
    for (const sql of ["select 1", " (SELECT 1) union (select 2)", "# note\nselect 1", "with a as (select 1) select * from a", "select * from t for update"]) assert.ok(onlySelects(sql), sql);
    for (const sql of ["update t set a = 1", "insert into t select 1", "delete from t", "with a as (select 1) delete from t", "create table t(a int)", "explain select 1", "", "selected"]) assert.ok(!onlySelects(sql), sql);
});
