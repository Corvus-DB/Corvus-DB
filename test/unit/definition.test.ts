import { test } from "node:test";
import * as assert from "node:assert/strict";
import { asDefault, changesOf, readDefinition, withColumnName, withoutColumn, type Definition } from "@/shared/definition";

const MYSQL = `CREATE TABLE \`item\` (
  \`id\` int unsigned NOT NULL AUTO_INCREMENT,
  \`name\` varchar(80) CHARACTER SET latin1 COLLATE latin1_bin NOT NULL DEFAULT 'it''s, (a) \\\\ b' COMMENT 'the, name',
  \`kind\` enum('a','b)') DEFAULT NULL,
  \`price\` decimal(10,2) DEFAULT '0.00',
  \`total\` decimal(12,2) GENERATED ALWAYS AS ((\`price\` * 2)) STORED,
  \`changed\` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  \`secret\` int DEFAULT NULL /*!80023 INVISIBLE */,
  \`brand\` int DEFAULT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`u\` (\`name\`(10),\`kind\` DESC),
  KEY \`brand\` (\`brand\`) USING BTREE COMMENT 'x',
  FULLTEXT KEY \`words\` (\`name\`),
  KEY \`f\` ((lower(\`name\`))),
  CONSTRAINT \`item_brand\` FOREIGN KEY (\`brand\`) REFERENCES \`crm\`.\`brand\` (\`id\`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT \`cheap\` CHECK ((\`price\` < 10))
) ENGINE=InnoDB AUTO_INCREMENT=5 DEFAULT CHARSET=utf8mb4 COMMENT='what we sell'`;
const edited = (table: Definition, change: (draft: Definition) => void) => { const draft = structuredClone(table); change(draft); return draft; };

test("a table of mysql is read, and only what changes is written", () => {
    const table = readDefinition(MYSQL, "MySQL"), column = (name: string) => table.columns.find(other => other.name == name)!;
    assert.deepEqual([table.name, table.comment, table.primary.columns, table.columns.length], ["item", "what we sell", ["id"], 8]);
    assert.deepEqual(column("id"), { was: "id", name: "id", type: "int unsigned", nullable: false, auto: true });
    assert.deepEqual(column("name"), { was: "name", name: "name", type: "varchar(80)", nullable: false, charset: "latin1", collation: "latin1_bin", default: "'it''s, (a) \\\\ b'", comment: "the, name" });
    assert.deepEqual([column("kind").type, column("kind").default, column("total").generated, column("total").kept, column("changed").onUpdate, column("secret").rest], ["enum('a','b)')", undefined, "(`price` * 2)", "STORED", "CURRENT_TIMESTAMP", "INVISIBLE"]);
    assert.deepEqual(table.indexes.map(({ name, kind, columns, rest }) => [name, kind, columns, rest]), [["u", "UNIQUE", [{ name: "name", more: "(10)" }, { name: "kind", more: "DESC" }], undefined], ["brand", "", [{ name: "brand" }], "USING BTREE COMMENT 'x'"], ["words", "FULLTEXT", [{ name: "name" }], undefined], ["f", "", [{ name: "(lower(`name`))", expression: true }], undefined]]);
    assert.deepEqual(table.keys, [{ was: "item_brand", name: "item_brand", columns: ["brand"], schema: "crm", table: "brand", toColumns: ["id"], onDelete: "SET NULL", onUpdate: "CASCADE" }]);
    assert.deepEqual(table.checks, [{ was: "cheap", name: "cheap", expression: "(`price` < 10)" }]);

    assert.deepEqual(changesOf(table, structuredClone(table), "MySQL"), []);
    const change = (alter: (draft: Definition) => void) => changesOf(table, edited(table, alter), "MySQL").map(sql => sql.replace(/\s+/g, " "));
    // a comment keeps the default, the character set and the numbering
    assert.deepEqual(change(draft => { draft.columns[1].comment = "x"; draft.columns[0].comment = "it's"; }), ["ALTER TABLE `item` CHANGE COLUMN `id` `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'it''s', CHANGE COLUMN `name` `name` varchar(80) CHARACTER SET latin1 COLLATE latin1_bin NOT NULL DEFAULT 'it''s, (a) \\\\ b' COMMENT 'x'"]);
    assert.deepEqual(change(draft => { draft.columns[5].nullable = false; draft.columns[4].comment = "c"; draft.columns[6].type = "bigint"; }), ["ALTER TABLE `item` CHANGE COLUMN `total` `total` decimal(12,2) GENERATED ALWAYS AS ((`price` * 2)) STORED COMMENT 'c', CHANGE COLUMN `changed` `changed` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CHANGE COLUMN `secret` `secret` bigint NULL INVISIBLE"]);
    // one step for a column that moves, new ones where they are
    assert.deepEqual(change(draft => { draft.columns.unshift(...draft.columns.splice(7, 1)); }), ["ALTER TABLE `item` CHANGE COLUMN `brand` `brand` int NULL FIRST"]);
    assert.deepEqual(change(draft => { draft.columns.splice(1, 0, { name: "a", type: "int", nullable: true }); draft.columns.push({ name: "z", type: "int", nullable: false }); }), ["ALTER TABLE `item` ADD COLUMN `a` int NULL AFTER `id`, ADD COLUMN `z` int NOT NULL"]);
    assert.deepEqual(change(draft => { draft.keys[0].onDelete = "CASCADE"; draft.checks = []; draft.primary.columns = ["id", "brand"]; draft.name = "thing"; draft.comment = ""; }), ["ALTER TABLE `item` DROP FOREIGN KEY `item_brand`",
        "ALTER TABLE `item` DROP CONSTRAINT `cheap`, DROP PRIMARY KEY, ADD PRIMARY KEY (`id`, `brand`), ADD CONSTRAINT `item_brand` FOREIGN KEY (`brand`) REFERENCES `crm`.`brand` (`id`) ON DELETE CASCADE ON UPDATE CASCADE, COMMENT = '', RENAME TO `thing`"]);
    // a new name reaches the indexes by itself, a column that goes takes its keys along
    assert.deepEqual(changesOf(table, withColumnName(table, 7, "maker"), "MySQL").map(sql => sql.replace(/\s+/g, " ")), ["ALTER TABLE `item` CHANGE COLUMN `brand` `maker` int NULL"]);
    const without = withoutColumn(table, "brand");
    assert.deepEqual([without.keys, without.indexes.map(({ name }) => name)], [[], ["u", "words", "f"]]);
    assert.throws(() => change(draft => { draft.columns[1].name = "ID"; }), /two columns/);
});

test("the others", () => {
    const pg = readDefinition(`CREATE TABLE "public"."item" ("id" integer GENERATED BY DEFAULT AS IDENTITY NOT NULL, "name" character varying(20) DEFAULT 'a'::character varying, "at" timestamp with time zone DEFAULT now(), CONSTRAINT "item_pkey" PRIMARY KEY (id), CONSTRAINT "item_name_key" UNIQUE (name), CONSTRAINT "k" FOREIGN KEY (id) REFERENCES crm.brand(id) ON DELETE CASCADE);
        CREATE INDEX i ON public.item USING gin (lower((name)::text) gin_trgm_ops) WHERE (id > 5); CREATE UNIQUE INDEX "I2" ON public.item USING btree (name DESC NULLS LAST, id) INCLUDE (at)`, "PostgreSQL");
    assert.deepEqual(pg.columns.map(({ type, default: value, auto }) => [type, value, auto]), [["integer", undefined, true], ["character varying(20)", "'a'::character varying", undefined], ["timestamp with time zone", "now()", undefined]]);
    assert.deepEqual(pg.indexes.map(({ name, method, columns, rest, constraint }) => [name, method, columns, rest, constraint]), [["item_name_key", undefined, [{ name: "name" }], undefined, true], ["i", "gin", [{ name: "lower((name)::text) gin_trgm_ops", expression: true }], "WHERE (id > 5)", undefined], ["I2", undefined, [{ name: "name", more: "DESC NULLS LAST" }, { name: "id" }], "INCLUDE (at)", undefined]]);
    assert.deepEqual(changesOf(pg, structuredClone(pg), "PostgreSQL"), []);
    assert.deepEqual(changesOf(pg, edited(pg, draft => { Object.assign(draft.columns[1], { name: "title", type: "text", nullable: false, comment: "it's" }); draft.indexes[0].columns = [{ name: "title" }]; draft.indexes[2].columns[0].name = "title"; }), "PostgreSQL"), [
        `ALTER TABLE "public"."item" RENAME COLUMN "name" TO "title"`, `ALTER TABLE "public"."item" ALTER COLUMN "title" DROP DEFAULT`, `ALTER TABLE "public"."item" ALTER COLUMN "title" TYPE text USING "title"::text`,
        `ALTER TABLE "public"."item" ALTER COLUMN "title" SET DEFAULT 'a'::character varying`, `ALTER TABLE "public"."item" ALTER COLUMN "title" SET NOT NULL`, `COMMENT ON COLUMN "public"."item"."title" IS 'it''s'`]);

    const lite = readDefinition(`CREATE TABLE item(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE CHECK (length(name) > 1), brand INT REFERENCES brand(id) ON DELETE CASCADE, "a b" DEFAULT (1+2)) STRICT; CREATE INDEX n ON item(name COLLATE NOCASE)`, "SQLite");
    assert.deepEqual([lite.columns[0].auto, lite.primary.columns, lite.indexes.map(({ was, constraint }) => [was, constraint]), lite.checks[0].expression, lite.keys[0].onDelete, lite.columns[3].type, lite.columns[3].default], [true, ["id"], [["#0", true], ["n", undefined]].map(([was, c], i) => i ? [was, c] : [lite.indexes[0].was, c]), "length(name) > 1", "CASCADE", "", "(1+2)"]);
    assert.deepEqual(changesOf(lite, edited(lite, draft => { draft.columns.push({ name: "x", type: "INT", nullable: true }); }), "SQLite"), [`ALTER TABLE "item" ADD COLUMN "x" INT`]);
    const rebuilt = changesOf(lite, edited(lite, draft => { draft.columns[2].nullable = false; }), "SQLite", { triggers: ["CREATE TRIGGER t AFTER INSERT ON item BEGIN SELECT 1; END"] });
    assert.deepEqual(rebuilt.map(sql => sql.replace(/\s+/g, " ")), ["PRAGMA foreign_keys = OFF", "PRAGMA legacy_alter_table = ON",
        `CREATE TABLE "corvusDB_new_item" ( "id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "brand" INT NOT NULL, "a b" DEFAULT (1+2), UNIQUE ("name"), CHECK (length(name) > 1), FOREIGN KEY ("brand") REFERENCES "brand" ("id") ON DELETE CASCADE ) STRICT`,
        `INSERT INTO "corvusDB_new_item" ("id", "name", "brand", "a b") SELECT "id", "name", "brand", "a b" FROM "item"`, `DROP TABLE "item"`, `ALTER TABLE "corvusDB_new_item" RENAME TO "item"`, `CREATE INDEX "n" ON "item" ("name" COLLATE NOCASE)`, "CREATE TRIGGER t AFTER INSERT ON item BEGIN SELECT 1; END"]);
    assert.throws(() => changesOf(lite, withColumnName(edited(lite, draft => { draft.columns[2].nullable = false; }), 1, "title"), "SQLite"), /Save the new name of name first/);

    const ms = readDefinition(`CREATE TABLE [dbo].[item] ([id] int IDENTITY(1,1) NOT NULL, [name] nvarchar(max) CONSTRAINT [DF_x] DEFAULT (N'a'), [twice] AS ([id]*(2)) PERSISTED, CONSTRAINT [PK] PRIMARY KEY ([id])); CREATE UNIQUE CLUSTERED INDEX [i] ON [dbo].[item] ([name] DESC) INCLUDE ([id]) WHERE ([id]>(5))`, "SqlServer");
    assert.deepEqual([ms.columns[1].defaultName, ms.columns[2].generated, ms.columns[2].kept, ms.indexes[0].kind, ms.indexes[0].rest], ["DF_x", "[id]*(2)", "PERSISTED", "UNIQUE CLUSTERED", "INCLUDE ([id]) WHERE ([id]>(5))"]);
    assert.deepEqual(changesOf(ms, edited(ms, draft => { Object.assign(draft.columns[1], { type: "nvarchar(50)", name: "it's" }); draft.indexes[0].columns[0].name = "it's"; }), "SqlServer"), ["DROP INDEX [i] ON [dbo].[item]", "EXEC sp_rename N'[dbo].[item].[name]', N'it''s', 'COLUMN'", "ALTER TABLE [dbo].[item] DROP CONSTRAINT [DF_x]", "ALTER TABLE [dbo].[item] ALTER COLUMN [it's] nvarchar(50) NULL", "ALTER TABLE [dbo].[item] ADD CONSTRAINT [DF_x] DEFAULT (N'a') FOR [it's]", "CREATE UNIQUE CLUSTERED INDEX [i] ON [dbo].[item] ([it's] DESC) INCLUDE ([id]) WHERE ([id]>(5))"]);

    assert.deepEqual(["new", " 5 ", "'a'", "uuid()", "now()", "null", "", "CURRENT_TIMESTAMP(3)", "it's", "-1.5", "(1+2)", "2024-01-01"].map(text => asDefault(text, "MySQL")), ["'new'", "5", "'a'", "(uuid())", "now()", undefined, undefined, "CURRENT_TIMESTAMP(3)", "'it''s'", "-1.5", "(1+2)", "'2024-01-01'"]);
    assert.equal(asDefault("'a'::mood", "PostgreSQL"), "'a'::mood");
    assert.throws(() => changesOf(readDefinition("CREATE TABLE a (b INT)", "DuckDB"), edited(readDefinition("CREATE TABLE a (b INT)", "DuckDB"), draft => { draft.columns[0].type = "TEXT"; }), "DuckDB"), /only add, drop and rename/);
});
