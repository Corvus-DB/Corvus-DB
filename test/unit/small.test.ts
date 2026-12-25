import { test } from "node:test";
import * as assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "@/extension";
import { parquetWriteBuffer } from "hyparquet-writer";
import { DatabaseFiles, isParquet } from "@/provider/databaseFiles";
import { ServiceManager } from "@/service/serviceManager";
import formatter from "@/service/format/sqlFormatter";
import { readParquet } from "@/service/parquet";
import * as mock from "../vscode-mock";

test("keywords in capitals", () => {
    const format = (sql: string, uppercase: boolean) => formatter.format(sql, { uppercase }).replace(/\s+/g, " ");
    assert.equal(format("select t.date, 'from' as x from item t where a is null -- and\n group by `order`", true), "SELECT t.date, 'from' AS x FROM item t WHERE a IS NULL -- and GROUP BY `order`");
    assert.equal(format("select a from b", false), "select a from b");
});

test("a parquet file, and a part of it", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "corvusDB-")), "rows.parquet"), count = 12_000, ids = Array.from({ length: count }, (_, i) => i);
    writeFileSync(path, Buffer.from(parquetWriteBuffer({ columnData: [
        { name: "id", data: ids }, { name: "big", data: ids.map(i => 9007199254740993n + BigInt(i)), type: "INT64" }, { name: "at", data: ids.map(i => new Date(i * 1000)) },
        { name: "tags", data: ids.map(i => ({ n: i })), type: "JSON" }, { name: "note", data: ids.map(i => i % 2 ? null : `ü${i}`) },
    ] })));
    assert.ok(isParquet(path));
    const { rows, fields, total } = await readParquet(path, 11_998);
    assert.equal(total, count);
    assert.deepEqual(rows, [{ id: 11998, big: "9007199254752991", at: "1970-01-01T03:19:58.000Z", tags: { n: 11998 }, note: "ü11998" }, { id: 11999, big: "9007199254752992", at: "1970-01-01T03:19:59.000Z", tags: { n: 11999 }, note: null }]);
    assert.deepEqual(fields.map(({ name }) => name), ["id", "big", "at", "tags", "note"]);

    // a click, and then the rows after the first
    const from = mock.posted.length;
    mock.answers.information = "Next Rows";
    new ServiceManager(mock.context).init();
    assert.ok(await new DatabaseFiles(ServiceManager.instance).open({ scheme: "file", fsPath: path } as any));
    await new Promise(resolve => { setTimeout(resolve, 300); });
    mock.answers.information = undefined;
    const pages = mock.posted.slice(from).filter(({ type }) => type == "DATA").map(({ content }) => [content.data[0].id, content.data.length, content.readonly]);
    assert.deepEqual(pages, [[0, 5000, true], [5000, 5000, true], [10000, 2000, true]]);
    JSON.stringify(mock.posted.slice(from)); // as vscode sends it
});
