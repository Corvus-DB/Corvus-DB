import "@/extension"; // resolves the import cycles in the order vscode does
import * as assert from "node:assert/strict";
import { test } from "node:test";
import { lossless, parseJson, plain, toRows } from "@/service/connect/convert/lossless";
import { demultiplex } from "@/service/connect/dockerConnection";
import { parsePageRequest } from "@/service/connect/metadata";
import { parseUse } from "@/service/connect/statelessConnection";
import { driverOf } from "@/service/drivers";
import { DatabaseType as T, SERVERS } from "@/shared/servers";

test("every server has a driver", () => {
    for (const { type } of SERVERS) {
        const { connect, dialect, page } = driverOf(type);
        assert.ok(connect && new dialect() && new page(), type);
    }
});

test("numbers keep every digit", () => {
    assert.deepEqual(["1", "-5", "1.5", "1.10", "9007199254740993", "1e3", ""].map(lossless), [1, -5, 1.5, "1.10", "9007199254740993", "1e3", ""]);
    assert.deepEqual(parseJson('{"a":9007199254740993,"b":1.5,"c":"9007199254740993","d":[-12345678901234567890]}'), { a: "9007199254740993", b: 1.5, c: "9007199254740993", d: ["-12345678901234567890"] });
    assert.deepEqual([plain(12n), plain(2n ** 64n), plain(undefined), plain(new Uint8Array([1, 255])), plain({ a: 1n })], [12, "18446744073709551616", null, "0x01ff", '{"a":1}']);
    assert.deepEqual(toRows(["id", "id"], [[1, 2]]).rows, [{ id: 1, id_1: 2 }]);
});

test("USE is recognised only as a whole statement", () => {
    assert.deepEqual(parseUse("use shop"), ["shop"]);
    assert.deepEqual(parseUse('USE "a.b"."c ""d"""'), ["a.b", 'c "d"']);
    assert.deepEqual(parseUse("use `x``y`"), ["x`y"]);
    assert.equal(parseUse("USE shop MATCH (n) RETURN n"), null);
    assert.equal(parseUse("select 1"), null);
});

test("paging", () => {
    const page = (type: T, sql: string) => new (driverOf(type).page)().build(sql, 3, 10);
    assert.equal(page(T.MSSQL, "SELECT TOP 10 * FROM dbo.t;"), "SELECT * FROM dbo.t ORDER BY (SELECT NULL) OFFSET 20 ROWS FETCH NEXT 10 ROWS ONLY");
    assert.equal(page(T.MSSQL, "select * from t order by lower(a) desc"), "select * from t order by lower(a) desc OFFSET 20 ROWS FETCH NEXT 10 ROWS ONLY");
    assert.equal(page(T.MSSQL, page(T.MSSQL, "select * from t order by a")), "select * from t order by a OFFSET 20 ROWS FETCH NEXT 10 ROWS ONLY");
    assert.equal(page(T.MSSQL, "select row_number() over (order by a) n from t"), "select row_number() over (order by a) n from t ORDER BY (SELECT NULL) OFFSET 20 ROWS FETCH NEXT 10 ROWS ONLY");
    assert.equal(page(T.ORACLE, "select * from t fetch first 5 rows only"), "select * from t OFFSET 20 ROWS FETCH NEXT 10 ROWS ONLY");
    assert.equal(page(T.TRINO, page(T.TRINO, "select * from t limit 5;")), "select * from t OFFSET 20 LIMIT 10");
    assert.equal(page(T.DORIS, page(T.DORIS, "select * from t where a=1;")), "select * from t WHERE a=1 ORDER BY 1 LIMIT 20,10");
    assert.equal(page(T.DORIS, "select * from t order by a limit 5"), "select * from t order by a LIMIT 20,10");
    assert.equal(page(T.MYSQL, "select * from t;"), "select * from t LIMIT 20,10");
    assert.match(page(T.PG, "select * from t;"), /^select \* from t\s+LIMIT 10 OFFSET 20$/i);
    assert.equal(page(T.MYSQL, "select * from (select * from t limit 5) x where a=1"), "select * from (select * from t limit 5) x where a=1 LIMIT 20,10");
    assert.equal(page(T.PG, "select * from t\nlimit 5\noffset 3 -- note"), "select * from t LIMIT 10 OFFSET 20");
    assert.equal(page(T.NEO4J, "match (n) return n limit 5"), "match (n) return n SKIP 20 LIMIT 10");
    assert.deepEqual(parsePageRequest(page(T.CASSANDRA, page(T.CASSANDRA, "select * from t;"))), { sql: "select * from t", start: 20, limit: 10 });
    assert.equal(new (driverOf(T.MSSQL).page)().getPageSize("select top 25 * from t"), 25);
});

test("docker logs with and without a tty", () => {
    const frame = (stream: number, text: string) => { const head = Buffer.alloc(8); head[0] = stream; head.writeUInt32BE(Buffer.byteLength(text), 4); return Buffer.concat([head, Buffer.from(text)]); };
    assert.equal(demultiplex(Buffer.concat([frame(1, "ü\n"), frame(2, "error\n")])), "ü\nerror\n");
    assert.equal(demultiplex(Buffer.from("plain\n")), "plain\n");
});
