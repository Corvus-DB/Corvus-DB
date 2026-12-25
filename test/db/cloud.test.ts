import { assert, child, connect, labels } from "./helper"; // first, it loads the extension
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, IncomingHttpHeaders } from "node:http";
import { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Node } from "@/model/interface/node";
import { QueryUnit } from "@/service/queryUnit";
import { ConnectionOption, DatabaseType as T, newConnection } from "@/shared/servers";

/**
 * Services that exist only in the cloud, against stand-ins written from their
 * api documentation. They check what is sent and how the answers are read, not
 * that the real service agrees.
 */
interface Request { method: string; url: URL; headers: IncomingHttpHeaders; body: any }
type Answer = { status?: number, body: unknown };

const BIG = "9007199254740993";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const dir = mkdtempSync(join(tmpdir(), "corvusDB-")), pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const realFetch = globalThis.fetch;
const servers: { close(): void }[] = [];
after(() => { globalThis.fetch = realFetch; servers.forEach(server => server.close()); });

/** Answers every https request of fetch, whatever its host, and plain http ones to its own address. */
async function fake(answer: (request: Request) => Answer): Promise<{ url: string, seen: Request[] }> {
    const seen: Request[] = [];
    const server = createServer(async (req, res) => {
        let text = "";
        for await (const chunk of req) text += chunk;
        const request: Request = { method: req.method, url: new URL(req.url, `https://${req.headers["x-host"] ?? "local"}`), headers: req.headers, body: /^\s*\{/.test(text) ? JSON.parse(text) : text };
        seen.push(request);
        const { status = 200, body } = answer(request);
        res.writeHead(status, { "Content-Type": "application/json" }).end(typeof body == "string" ? body : JSON.stringify(body));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    globalThis.fetch = (input: any, init: any) => {
        const { host, pathname, search } = new URL(input);
        return realFetch(url + pathname + search, { ...init, headers: { ...init?.headers, "x-host": host } });
    };
    return { url, seen };
}

const open = (type: T, option: Partial<ConnectionOption>) => connect({ ...newConnection(type), ...option, name: `test-${type}` });
const execute = async (node: Node, sql: string) => QueryUnit.queryPromise<any>(await node.getConnection(), sql, false);

function claims(token: string) {
    const [header, payload, signature] = token.split(".");
    assert.ok(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")), "the signature is right");
    return JSON.parse(Buffer.from(payload, "base64url").toString());
}

test("Snowflake", async () => {
    const column = (name: string, type = "text") => ({ name, type });
    let polls = 0;
    const { seen } = await fake(({ method, url, headers, body }) => {
        if (/wrong/.test(headers.authorization)) return { status: 401, body: { code: "390303", message: "Invalid OAuth access token." } };
        if (method == "GET") {
            if (url.searchParams.get("partition") == "1") return { body: { data: [["2", null, null, null, null, null, null]] } };
            return polls++ ? { body: { resultSetMetaData: { rowType: [column("ANSWER", "fixed")] }, data: [["42"]], statementHandle: "slow" } } : { status: 202, body: { statementHandle: "slow" } };
        }
        const { statement } = body, result = (rowType: object[], data: unknown[][], more = {}) => ({ body: { statementHandle: "h", resultSetMetaData: { rowType, partitionInfo: [{}] }, data, ...more } });
        if (/databases/.test(statement)) return result([column("Database")], [["SHOP"]]);
        if (/schemata/.test(statement)) return result([column("schema")], [["PUBLIC"]]);
        if (/information_schema.tables/.test(statement)) return result([column("name"), column("comment"), column("rows", "fixed")], /NOT LIKE/.test(statement) ? [["ITEM", "", "2"]] : []);
        if (/information_schema.columns/.test(statement)) return result([column("name"), column("type")], [["ID", "NUMBER(38,0)"]]);
        if (/slow/.test(statement)) return { status: 202, body: { statementHandle: "slow" } };
        if (/nope/.test(statement)) return { status: 422, body: { code: "002003", message: "Object 'NOPE' does not exist or not authorized." } };
        if (statement.startsWith("update")) return result([column("number of rows updated", "fixed")], [["1"]], { stats: { numRowsInserted: 0, numRowsUpdated: 1, numRowsDeleted: 0 } });
        if (/from item/.test(statement)) return {
            body: {
                statementHandle: "h", data: [[BIG, "ü", "true", "19724", "1704164645.123000000", "1704164645.000000000 1560", "3723.500000000"]],
                resultSetMetaData: { partitionInfo: [{}, {}], rowType: [column("BIG", "fixed"), column("NAME"), column("OK", "boolean"), column("D", "date"), column("TS", "timestamp_ntz"), column("TZ", "timestamp_tz"), column("T", "time")] },
            },
        };
        return result([column("1", "fixed")], [["1"]]);
    });
    const root = await open(T.SNOWFLAKE, { user: "bob", options: { account: "my_org-acc", token: "pat", warehouse: "WH", role: "R" } });
    assert.equal(seen[0].url.host, "my-org-acc.snowflakecomputing.com");
    assert.equal(seen[0].headers.authorization, "Bearer pat");
    assert.equal(seen[0].headers["x-snowflake-authorization-token-type"], "PROGRAMMATIC_ACCESS_TOKEN");
    const schema = await child(await child(root, "SHOP"), "PUBLIC");
    assert.deepEqual(await labels(await child(await child(schema, "Table"), "ITEM")), ["ID"]);
    const { rows } = await execute(schema, "select * from item");
    assert.deepEqual(rows[0], { BIG, NAME: "ü", OK: true, D: "2024-01-02", TS: "2024-01-02 03:04:05.123", TZ: "2024-01-02 05:04:05 +02:00", T: "01:02:03.5" });
    assert.equal(rows[1].NAME, null, "the second partition was read");
    const { database, schema: sent, warehouse, role } = seen.at(-2).body;
    assert.deepEqual([database, sent, warehouse, role], ["SHOP", "PUBLIC", "WH", "R"]);
    assert.equal((await execute(schema, "update item set a=1")).rows.affectedRows, 1);
    assert.equal((await execute(schema, "select slow")).rows[0].ANSWER, 42);
    await assert.rejects(execute(schema, "select * from nope"), /does not exist/);
    await assert.rejects(open(T.SNOWFLAKE, { user: "bob", options: { account: "a-b", token: "wrong" } }), /Invalid OAuth/);

    const privateKeyPath = join(dir, "key.p8");
    writeFileSync(privateKeyPath, privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "secret" }));
    await open(T.SNOWFLAKE, { user: "bob", options: { account: "xy12345.us-east-1", privateKeyPath, passphrase: "secret" } });
    const { iss, sub } = claims(seen.at(-1).headers.authorization.slice(7));
    const fingerprint = createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("base64");
    assert.deepEqual([iss, sub], [`XY12345.BOB.SHA256:${fingerprint}`, "XY12345.BOB"]);
    assert.equal(seen.at(-1).headers["x-snowflake-authorization-token-type"], "KEYPAIR_JWT");
});

test("Databricks", async () => {
    let polls = 0;
    const done = (columns: [string, string][], data_array: unknown[][], more = {}) => ({
        body: { statement_id: "s", status: { state: "SUCCEEDED" }, manifest: { schema: { columns: columns.map(([name, type_name]) => ({ name, type_name, type_text: type_name.toLowerCase() })) } }, result: { data_array, ...more } },
    });
    const { seen } = await fake(({ method, url, headers, body }) => {
        if (headers.authorization != "Bearer dapi") return { status: 403, body: { error_code: "PERMISSION_DENIED", message: "Invalid access token." } };
        if (/chunks/.test(url.pathname)) return { body: { data_array: [["2", null]] } };
        if (method == "GET") return polls++ ? done([["answer", "INT"]], [["42"]]) : { body: { statement_id: "s", status: { state: "RUNNING" } } };
        if (/catalogs/.test(body.statement)) return done([["Database", "STRING"]], [["main"]]);
        if (/schemata/.test(body.statement)) return done([["schema", "STRING"]], [["default"]]);
        if (/information_schema.tables/.test(body.statement)) return done([["comment", "STRING"], ["name", "STRING"]], /NOT LIKE/.test(body.statement) ? [[null, "item"]] : []);
        if (/information_schema.columns/.test(body.statement)) return done([["name", "STRING"], ["type", "STRING"]], [["id", "bigint"]]);
        if (/slow/.test(body.statement)) return { body: { statement_id: "s", status: { state: "PENDING" } } };
        if (/nope/.test(body.statement)) return { body: { statement_id: "s", status: { state: "FAILED", error: { message: "[TABLE_OR_VIEW_NOT_FOUND] nope" } } } };
        if (body.statement.startsWith("update")) return done([["num_affected_rows", "LONG"]], [["1"]]);
        if (/from item/.test(body.statement)) return done([["big", "LONG"], ["name", "STRING"]], [[BIG, "ü"]], { next_chunk_internal_link: "/api/2.0/sql/statements/s/result/chunks/1" });
        return done([["1", "INT"]], [["1"]]);
    });
    const option = { host: "adb-1.azuredatabricks.net", options: { httpPath: "/sql/1.0/warehouses/abc", token: "dapi" } };
    const schema = await child(await child(await open(T.DATABRICKS, option), "main"), "default");
    assert.equal(seen[0].url.host, "adb-1.azuredatabricks.net");
    assert.deepEqual(await labels(await child(await child(schema, "Table"), "item")), ["id"]);
    assert.deepEqual((await execute(schema, "select * from item")).rows, [{ big: BIG, name: "ü" }, { big: 2, name: null }]);
    const { warehouse_id, catalog, schema: sent } = seen.at(-2).body;
    assert.deepEqual([warehouse_id, catalog, sent], ["abc", "main", "default"]);
    assert.equal((await execute(schema, "update item set a=1")).rows.affectedRows, 1);
    assert.equal((await execute(schema, "select slow")).rows[0].answer, 42);
    await assert.rejects(execute(schema, "select * from nope"), /TABLE_OR_VIEW_NOT_FOUND/);
    await assert.rejects(open(T.DATABRICKS, { ...option, options: { ...option.options, token: "wrong" } }), /Invalid access token/);
});

test("Cloudflare D1", async () => {
    const result = (columns: string[], rows: unknown[][], meta = {}) => ({ body: { success: true, errors: [], result: [{ success: true, meta, results: { columns, rows } }] } });
    const { seen } = await fake(({ headers, body: { sql } = {} as any }) => {
        if (headers.authorization != "Bearer cf") return { status: 403, body: { success: false, errors: [{ code: 10000, message: "Authentication error" }], result: null } };
        if (/type='table'/.test(sql)) return result(["name", "type"], [["item", "table"]]);
        if (/type='view'/.test(sql)) return result(["name", "type"], []);
        if (/table_xinfo/.test(sql)) return result(["name", "type", "nullable", "defaultValue", "key", "extra"], [["id", "INTEGER", "NO", null, "PRI", "auto_increment"]]);
        if (/nope/.test(sql)) return { status: 400, body: { success: false, errors: [{ code: 7500, message: "no such table: nope" }] } };
        if (sql.startsWith("update")) return result([], [], { changes: 1, changed_db: true });
        return result(["id", "name"], [[1, "ü"], [2, null]]);
    });
    const root = await open(T.D1, { options: { accountId: "acc", databaseId: "db", token: "cf" } });
    assert.equal(String(seen[0].url), "https://api.cloudflare.com/client/v4/accounts/acc/d1/database/db/raw");
    assert.deepEqual(await labels(await child(await child(root, "Table"), "item")), ["id"]);
    assert.deepEqual((await execute(root, "select * from item")).rows, [{ id: 1, name: "ü" }, { id: 2, name: null }]);
    assert.equal((await execute(root, "update item set a=1")).rows.affectedRows, 1);
    await assert.rejects(execute(root, "select * from nope"), /no such table/);
    await assert.rejects(open(T.D1, { options: { accountId: "acc", databaseId: "db", token: "wrong" } }), /Authentication error/);
});

test("BigQuery", async () => {
    let polls = 0;
    const field = (name: string, type: string, mode = "NULLABLE", more = {}) => ({ name, type, mode, ...more }), row = (...values: unknown[]) => ({ f: values.map(v => ({ v })) });
    const job = { jobId: "j", location: "EU" };
    const { seen } = await fake(({ method, url, headers, body }) => {
        if (url.host == "oauth2.googleapis.com") return { body: { access_token: "ya29", expires_in: 3600 } };
        if (headers.authorization != "Bearer ya29") return { status: 401, body: { error: { code: 401, message: "Request had invalid authentication credentials." } } };
        const path = url.pathname.replace("/bigquery/v2/projects/proj", "");
        if (path == "/datasets") return { body: url.searchParams.get("pageToken") ? { datasets: [{ datasetReference: { datasetId: "shop" } }] } : { datasets: [{ datasetReference: { datasetId: "other" } }], nextPageToken: "2" } };
        if (path == "/datasets/shop/tables") return { body: { tables: [{ type: "TABLE", tableReference: { tableId: "item" } }, { type: "VIEW", tableReference: { tableId: "v_item" } }] } };
        if (path == "/datasets/shop/tables/item") return { body: { schema: { fields: [field("id", "INTEGER", "REQUIRED"), field("doc", "RECORD", "NULLABLE", { fields: [field("a", "STRING")] })] } } };
        if (method == "GET") {
            if (url.searchParams.get("pageToken")) return { body: { jobComplete: true, jobReference: job, rows: [row("2", null, null, [], null)] } };
            return { body: polls++ ? { jobComplete: true, jobReference: job, schema: { fields: [field("answer", "INTEGER")] }, rows: [row("42")] } : { jobComplete: false, jobReference: job } };
        }
        if (/slow/.test(body.query)) return { body: { jobComplete: false, jobReference: job } };
        if (/nope/.test(body.query)) return { status: 404, body: { error: { code: 404, message: "Not found: Table nope", errors: [{}] } } };
        if (body.query.startsWith("update")) return { body: { jobComplete: true, jobReference: job, numDmlAffectedRows: "1", schema: { fields: [] } } };
        return {
            body: {
                jobComplete: true, jobReference: job, pageToken: "p2", rows: [row(BIG, "ü", "1704164645123456", [{ v: "1" }, { v: "2" }], row("x"))],
                schema: { fields: [field("big", "INTEGER"), field("name", "STRING"), field("ts", "TIMESTAMP"), field("list", "INTEGER", "REPEATED"), field("doc", "RECORD", "NULLABLE", { fields: [field("a", "STRING")] })] },
            },
        };
    });
    const keyFile = join(dir, "key.json");
    writeFileSync(keyFile, JSON.stringify({ type: "service_account", client_email: "bot@proj", private_key: pem, private_key_id: "k", token_uri: "https://oauth2.googleapis.com/token" }));
    const root = await open(T.BIGQUERY, { options: { projectId: "proj", keyFile, location: "EU" } });
    const { iss, aud } = claims(new URLSearchParams(seen[0].body).get("assertion"));
    assert.deepEqual([iss, aud], ["bot@proj", "https://oauth2.googleapis.com/token"]);
    assert.equal(seen[1].url.host, "bigquery.googleapis.com");
    assert.ok((await labels(root)).includes("other"));
    const schema = await child(root, "shop");
    assert.deepEqual(await labels(await child(await child(schema, "Table"), "item")), ["id", "doc", "doc.a"]);
    assert.deepEqual(await labels(await child(schema, "View")), ["v_item"]);
    const { rows } = await execute(schema, "select * from item");
    assert.deepEqual(rows, [{ big: BIG, name: "ü", ts: "2024-01-02 03:04:05.123456+00:00", list: "[1,2]", doc: "{\"a\":\"x\"}" }, { big: 2, name: null, ts: null, list: "[]", doc: null }]);
    assert.deepEqual(seen.at(-2).body.defaultDataset, { projectId: "proj", datasetId: "shop" });
    assert.equal(seen.at(-1).url.searchParams.get("location"), "EU");
    assert.equal((await execute(schema, "update item set a=1")).rows.affectedRows, 1);
    assert.equal((await execute(schema, "select slow")).rows[0].answer, 42);
    await assert.rejects(execute(schema, "select * from nope"), /Not found: Table nope/);
    assert.equal(seen.filter(({ url }) => url.host == "oauth2.googleapis.com").length, 1, "the token is kept");
});

test("Athena", async () => {
    let polls = 0;
    const { url, seen } = await fake(({ method, url: { pathname, searchParams }, headers, body }) => {
        if (!/Credential=AKID\//.test(headers.authorization)) return { status: 400, body: { __type: "UnrecognizedClientException", message: "The security token included in the request is invalid." } };
        const next = searchParams.get("NextToken");
        switch (`${method} ${pathname}`) {
            case "GET /data-catalogs/AwsDataCatalog/databases": return { body: next ? { DatabaseList: [{ Name: "shop" }] } : { DatabaseList: [{ Name: "other" }], NextToken: "2" } };
            case "GET /data-catalogs/AwsDataCatalog/databases/shop/tables": return { body: { TableMetadataList: [{ Name: "item", TableType: "EXTERNAL_TABLE" }, { Name: "v_item", TableType: "VIRTUAL_VIEW" }] } };
            case "GET /data-catalogs/AwsDataCatalog/databases/shop/tables/item": return { body: { TableMetadata: { Name: "item", Columns: [{ Name: "id", Type: "bigint" }], PartitionKeys: [{ Name: "day", Type: "string" }] } } };
            case "POST /query-executions": return { body: { QueryExecutionId: /nope/.test(body.QueryString) ? "bad" : "good" } };
            case "GET /query-executions/bad": return { body: { QueryExecution: { Status: { State: "FAILED", StateChangeReason: "TABLE_NOT_FOUND: nope" } } } };
            case "GET /query-executions/good": return { body: { QueryExecution: { Status: { State: polls++ ? "SUCCEEDED" : "RUNNING" } } } };
            case "GET /query-executions/good/results": return {
                body: {
                    NextToken: next ? undefined : "2", ResultSet: {
                        ResultSetMetadata: { ColumnInfo: [{ Name: "big", Type: "bigint" }, { Name: "name", Type: "varchar" }] },
                        Rows: next ? [{ Data: [{ VarCharValue: "2" }, {}] }] : [{ Data: [{ VarCharValue: "big" }, { VarCharValue: "name" }] }, { Data: [{ VarCharValue: BIG }, { VarCharValue: "ü" }] }],
                    },
                },
            };
            default: return { status: 404, body: { message: `no route ${method} ${pathname}` } };
        }
    });
    const options = { region: "eu-west-1", accessKeyId: "AKID", secretAccessKey: "s", endpoint: url, output: "s3://b/p/", workgroup: "wg" };
    const schema = await child(await open(T.ATHENA, { options }), "shop");
    assert.match(seen[0].headers.authorization, /AWS4-HMAC-SHA256 .*eu-west-1\/athena/);
    assert.deepEqual(await labels(await child(await child(schema, "Table"), "item")), ["id", "day"]);
    assert.deepEqual(await labels(await child(schema, "View")), ["v_item"]);
    assert.deepEqual((await execute(schema, "select * from item")).rows, [{ big: BIG, name: "ü" }, { big: 2, name: null }]);
    const start = seen.find(({ method }) => method == "POST").body;
    assert.deepEqual([start.QueryExecutionContext, start.WorkGroup, start.ResultConfiguration], [{ Catalog: "AwsDataCatalog", Database: "shop" }, "wg", { OutputLocation: "s3://b/p/" }]);
    await assert.rejects(execute(schema, "select * from nope"), /TABLE_NOT_FOUND/);
    await assert.rejects(open(T.ATHENA, { options: { ...options, accessKeyId: "WRONG" } }), /security token/);
});
