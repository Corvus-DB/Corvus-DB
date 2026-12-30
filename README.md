# Corvus DB

Databases, caches, queues and servers inside VS Code. Results open in the bottom panel, next to the terminal, so the query stays in view.

## Supported servers

| | |
|---|---|
| Relational | MySQL, MariaDB, PostgreSQL, SQL Server, Azure SQL, Oracle, IBM Db2 ¹, TiDB, SingleStore, CockroachDB, GaussDB, KingbaseES, Dameng ¹, any JDBC driver ¹ |
| Embedded | SQLite ², DuckDB ², libSQL / Turso, Cloudflare D1 |
| Analytics | ClickHouse, Snowflake, BigQuery, Databricks, Amazon Athena, Amazon Redshift, Trino, Presto, Apache Hive ¹, Apache Doris, Exasol, TDengine |
| NoSQL | MongoDB, Redis, Elasticsearch, Cassandra, Neo4j, etcd, ZooKeeper |
| Messaging and logs | Kafka, RabbitMQ (management plugin), Grafana Loki |
| Files and servers | SSH / SFTP, FTP, Amazon S3 and compatible, WebDAV, Docker, Remote Desktop |

¹ Needs Java 11 or newer and the vendor's JDBC driver jar.
² Needs the `sqlite3` or `duckdb` command line tool on the `PATH` (`sqlite3` is bundled on Windows).

How each one is tested:

- **Against the real server:** MySQL, MariaDB, TiDB, Doris, PostgreSQL, CockroachDB, GaussDB (openGauss), SQL Server (Azure SQL Edge), Oracle, SQLite, DuckDB, libSQL, ClickHouse, Trino, Presto, Hive, TDengine, JDBC (H2), MongoDB, Redis, Elasticsearch, Cassandra, Neo4j, etcd, ZooKeeper, Kafka, RabbitMQ, Loki, SSH, FTP, S3 (versitygw), WebDAV, Docker.
- **Against a stand-in only:** BigQuery, Snowflake, Databricks, Amazon Athena, Cloudflare D1.
- **Not yet:** SingleStore, Redshift, KingbaseES, Db2, Dameng, Exasol, Azure SQL with Entra ID, MongoDB SRV records, Remote Desktop beyond starting the client. Please report what you find.

## Start

1. Open the Corvus DB view in the side bar and press `+`, or `Shift+Alt+N`.
2. Pick a server, fill in the form, press **Test**, then **Connect**. Saved connections start folded and connect when you open them.
3. `Shift+Alt+P` asks for the connection, then for its database, and opens a query file on it. The active connection is on top, the others are in alphabetical order.
4. Under every database, **Query** lists its query files. The + next to it adds another one; each file runs against the database it belongs to. The first time, you are asked for the folder to keep your files in; it can be a folder of a git repository. In it they are at `<connection>/<database>/<schema>/`. **Choose Folder for Query Files…** in the command palette changes it.
5. `Ctrl+Enter` runs the statement under the cursor. Statements need no semicolon when each one begins on a new line.
6. An icon next to the statement shows whether it is running, went through or failed.
7. Set the **Environment** of a connection in its form. Production ones are red wherever they show up, and ask before every change.
8. The gear on top of the Connections view opens the settings and tools.

## Keys

On macOS `Alt` is `Option`. Change any of them in **Keyboard Shortcuts**, under `corvusDB`.

| Key | |
|---|---|
| `Shift+Alt+P` | Open a database: connection, then database |
| `Shift+Alt+S` | Switch the active database |
| `Shift+Alt+T` | Go to a table of the active database |
| `Shift+Alt+Q` | Query file of the active database |
| `Shift+Alt+G` | Go to the results |
| `Shift+Alt+V` | Results: rows as columns, and back |
| `Shift+Alt+B` | Go to the Connections view |
| `Shift+Alt+N` | New connection |
| `Shift+Alt+Y` | Query history, of all connections |
| `Ctrl+Enter`, `F9` | Run the statement under the cursor |
| `Ctrl+Alt+Enter` | Run the statement in a new result tab |
| `Ctrl+Shift+Enter`, `Ctrl+F9` | Run the whole file, one tab per result |
| `Shift+Alt+E` | Explain the statement under the cursor |
| `Shift+Alt+M` | Diagram of the active database |
| `Ctrl/Cmd`+click, `F12` | On a table in a query: its definition |
| `F5` | Refresh, in the Connections view |

In the results:

| Key | |
|---|---|
| Arrows, `Home`, `End`, `PageUp`, `PageDown` | Move; with `Shift`, select a range |
| `Ctrl/Cmd+A` | Select everything |
| Drag, `Shift`+click, `Ctrl/Cmd`+click | Select several cells, also apart from each other |
| `Enter`, `F2`, or just type | Edit the cell, or all selected cells at once. With ticked rows: that column of all of them |
| `Space` | Select the row |
| `Ctrl/Cmd+S` | See the statements that save the edits, `Enter` executes them |
| `Enter` on a yes or no | Switch it |
| `Delete` | Delete the ticked rows, or set the selected cells to NULL |
| `Ctrl/Cmd+C`, `Ctrl/Cmd+V` | Copy, paste |
| `Ctrl/Cmd+F` | Search in the rows |
| `Ctrl/Cmd+Enter` | In the query box: run the selection, or the statement at the cursor |
| `Ctrl/Cmd+Shift+Enter` | In the query box: run all of it |
| `Ctrl/Cmd+/` | In the query box: comment lines, and back |
| `Up`, `Down` | In the query box: earlier and later queries. In a query of several lines from its first and last line, or anywhere with `Ctrl/Cmd` |
| `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` | In the results: undo and redo, while writing in a cell and for all changes that are not saved yet |

A result can be edited when it comes from one table and has its primary key among the columns. In an SQL table without a primary key, a row is found by the values it had: when more rows than the ones you changed have them, or none any more, nothing is changed and you are told.

## Connections view

- **Groups.** **Move to Group…** on a connection, the field in its form, or drag it onto a group. A group is there as long as a connection is in it.
- **Favorites.** The star in the right-click menu puts a connection, database, table, view or collection in a folder at the top. They do not connect before you open them.
- **A file** ending in `.sqlite`, `.db`, `.duckdb` and the like opens here with a click, in the tree of its tables.
- **Search All Tables…** on a database looks for a text or number in every column of every table. Choose a table to see its rows, and the list stays for the next one. It reads the first 100,000 rows of a table (`corvusDB.searchRowLimit`), and asks first on production.
- **Copy Table…** makes another one like it, with or without its rows. The statements are shown first.
- **Sequences** of PostgreSQL, SQL Server and DuckDB, and **events** of MySQL and MariaDB, are listed next to the tables. A click shows their source.
- **Duplicate Connection…** copies one with its passwords and opens the copy in the form.
- **Filter…**, the funnel on Table, View and the other groups, shows only some of their names: `order`, `user*`, `!*_old`, several with commas. The filter is shown next to the group, and an empty one ends it.
- **Databases.** **Hide** leaves one out. The field **Show databases** in the form of the connection has the whole list and takes patterns too: `app*, !*_test`.

## Production

- **Environment.** Production, staging, development or local, set in the form of a connection. Its color is on the connection in the tree, on the result tabs, around the query box and in the status bar.
- **Production asks first.** Every change shows the connection, the statement and, for an UPDATE or DELETE, how many rows match, before it runs. That covers files, the query box, the tree and the tools. So does the Redis terminal, but not a command line tool in a terminal of VS Code, such as `mysql` or `psql`.
- **Read-only.** A connection with that switch refuses every change, on any environment. Servers that have a read-only mode are told as well. SSH, FTP and Remote Desktop do not have the switch.
- **Transactions.** Begin one from the query box or the command palette, and **Commit** or **Roll back** when you have seen the result. The status bar shows an open one. For MySQL, MariaDB, TiDB, SingleStore, PostgreSQL and its relatives, SQL Server and Oracle.
- **Passwords** are in the keychain of the system. Without one, they stay in the storage of VS Code.

## Writing queries

- **Completion** offers columns right after SELECT, WHERE, ORDER BY and GROUP BY, and after JOIN the tables that have a foreign key, with the condition filled in.
- **Values.** `WHERE id = :id` asks for the value and remembers it. Several go into `IN (:ids)`, with commas between them.
- **Semicolons** are optional between statements that begin on a new line. Blank lines inside a query do not end it, and neither does what continues it, like the SELECT after a UNION, a WITH or an INSERT. Functions, procedures, triggers and `BEGIN` or `DECLARE` blocks still end with one. When something is split wrongly, a semicolon or Run Without Parsing decides.
- **Run Without Parsing** (right-click or the command palette) sends the selection, or the whole file, in one piece: comments stay, `:id` is not asked for, no limit is added. For syntax that is split wrongly. The checks for production and read-only connections still apply.
- **Format Selection** writes keywords in capitals with `corvusDB.format.uppercase`.
- **Run** and **Analyze** are above each query. Analyze is only there for a SELECT, and is the same as Explain. `corvusDB.disableSqlCodeLen` hides both.
- **Explain** shows how the server runs a query, as a tree, with the steps that read a whole table marked. The query itself does not run. An `EXPLAIN` that you write is shown the same way, and `EXPLAIN ANALYZE`, which does run the query, adds the actual rows and times. For SQL databases that have an EXPLAIN, SQL Server and Oracle.
- **Unknown names** are underlined while you write, with the closest one as a fix (`corvusDB.checkNames`). Only while the connection is open, on MySQL, PostgreSQL, SQL Server, SQLite and their relatives.
- **Table Diagram**, from the right-click menu of a database or table, draws the tables and their foreign keys. Drag tables to where you want them, search, show keys only, double-click to open one, save as SVG.

## Notebooks

**New SQL Notebook**, from the command palette or the right-click menu of a database, asks for a name and opens a page with cells of queries and Markdown. It is a `.sqlnb` file in the folder of your query files.

- A cell runs like a query file: several statements, `:parameters`, the questions before a change on production, the row limit and the history.
- The results are below the cell. Up to 1,000 rows of each are shown. They are not saved in the file.
- **Run All** stops at the first cell that fails.
- The database is on the right below each cell. Click it to choose another one. The file has only its name and that of the connection, no address and no password.
- All cells use the connection of the query files, so temporary tables and an open transaction are shared with them.

## Table definition

`Ctrl/Cmd`+click on a table in a query file or in the query box of the results, or the **Table Definition** button of a table in the tree (also in its right-click menu), opens what the table is made of. Everything can be changed in place:

- **Columns:** name, type, not null, default, auto increment, comment, primary key and order. Add and drop them.
- **Indexes** over one or more columns, **foreign keys** with what happens on delete and update, and **checks**.
- The name and comment of the table.

Nothing runs while you edit. **Save** (`Ctrl/Cmd+S`) shows the exact statements, **Execute** runs them. `Ctrl/Cmd+Z` undoes a change that is not saved yet. **SQL** shows the statements that create the table.

MySQL, MariaDB, PostgreSQL, SQL Server and SQLite can change all of this. SQLite cannot change most of a table in place, so a new one takes over its rows, indexes and triggers, all or nothing. On other servers columns can be added, dropped and renamed. Views and read-only connections are shown, not changed.

## Results

**Insert row** opens a form with every column of the table. What has to be filled in is marked, and the others say what they get when you leave them empty.

**Cells** are edited in the way that fits their type. The cell with the cursor has a button for it, and a double-click or `Enter` opens it too:

| Type | |
|---|---|
| Yes or no | A checkbox. In a selection it changes all of them; a dash stands for NULL |
| Enum, set | A list of the values |
| Date, time | The date picker, or type it. Fractions of a second and the time zone stay |
| JSON, arrays, objects | An editor with colors, folding, search and the mistakes marked |
| Files and other bytes | What it is and how large. Download it, or look at pictures. They cannot be changed |
| UUID, interval, ranges, geometry | As text. The form shows an example, and makes a UUID |

What the server computes, and NULL where it is not allowed, is refused right away.

A cell that is a link (`http` or `https`) has a button that opens it in the browser. Inside JSON and arrays, open the cell and click the link, or right-click it to open, copy or select it.

The arrow in a cell of a foreign key opens the row it refers to, in a new tab.

Right-click a cell, a column name or a tab for the rest: pin, freeze, copy as, filter by values, related rows, move to an editor.

- **The query box** suggests names and colors the query like a query file does. The marked statement is the one that runs.
- **JSON view.** The arrows fold objects and arrays, the button at the top all rows.
- **Limits.** A SELECT without a limit is read page by page (`corvusDB.limitSelects`).
- **Nothing is written unseen.** Saving, inserting, deleting and importing show their statements first and run them when you press **Execute**. Turn off `corvusDB.result.confirmChanges` to save, insert and delete without that. Production connections and imports always ask, and so does a change that would lose your other unsaved ones. `</>` below the rows shows what ran to read them.
- **Safety.** An UPDATE or DELETE without a WHERE asks first (`corvusDB.confirmUnsafeQuery`).
- **After a restart** the tabs are back, and run their query when you ask (`corvusDB.restoreTabs`).

The box under each column name filters it:

| Filter | Rows where the value |
|---|---|
| `shop` | is `shop` |
| `!=shop` | is not `shop` |
| `>5`, `>=5`, `<5`, `<=5` | compares that way |
| `%shop%`, `!%shop%` | contains `shop`, or does not |
| `null`, `!null` | is null, or is not |
| `=null` | is the text `null` |

## Server status

**Server Status**, from the right-click menu of a connection, has charts, the processes, the variables and the counters of MySQL, PostgreSQL, SQL Server and their relatives. Other SQL servers show the lists that they have.

The buttons in the list of processes stop a query or end a session. The statement is shown before it runs. SQL Server can only end the session. To see all sessions, the user needs the right to: `PROCESS` on MySQL, `pg_monitor` on PostgreSQL, `VIEW SERVER STATE` on SQL Server.

## Idle connections

A connection to a database server that had no query for 30 minutes is closed, so that it does not count against the limit of the server. The next query opens it again. Temporary tables and session settings are gone then. An open transaction or a running query keeps its connection. `corvusDB.idleTimeout` sets the minutes, 0 is never. SQLite, DuckDB, JDBC and Redis connections stay open.

## Docker

Everything is in the actions of a node (the button on its row).

- **Containers:** follow logs, open a terminal, live stats, start, stop, restart, pause, inspect, remove.
- **Images:** pull one that needs no login, run a container from one, inspect, remove.
- **Compose:** the projects that Docker knows. Follow the logs of all their containers together, start, stop, restart, up and down. Down leaves the volumes.
- `compose.yml` and `docker-compose.yml` have **Compose Up** and **Compose Down** in the right-click menu of the explorer. These use the Docker that the command line uses.

Up needs Docker Compose on this computer. The rest talks to Docker directly.

## Dump and restore

For servers without SQL, in the right-click menu:

| | Dump | Restore |
| --- | --- | --- |
| **Elasticsearch** index or data stream | Settings, mappings and documents, one per line | Creates it when it is not there. In an index, documents with the same `_id` are replaced. In a stream they are skipped. Aliases are not in the dump. |
| **MongoDB** collection or database | `.bson` and `.metadata.json`, as `mongodump` writes them | Select all files of the dump. Nothing is dropped, documents whose `_id` is there already are skipped. Indexes and views are created too. |
| **Redis** database or folder | Each key as `DUMP` gives it, with the time it expires | Skips or replaces keys that are there already. A Redis older than the one of the dump refuses the values. |

A dump that fails or is cancelled leaves no file. A restore that is cancelled keeps what it has written so far.

A new data stream needs an index template that matches its name. When there is none, one with the name of the stream is created. It stays when the stream is deleted.

## Files

- A click on a **SQLite or DuckDB** file opens it in the Connections view.
- A click on a **Parquet** file shows its rows in the results, 5,000 at a time.
- **S3:** the actions of a file have **Copy temporary link**. Anybody with the link can download the file until it expires.

## AI chat

The AI chat of VS Code (1.95 or newer) can use your SQL connections: in agent mode by itself, or when you write `#dbDatabases`, `#dbTables` or `#dbQuery`. `corvusDB.aiTools` says what it can do:

- `read`, the default: list databases and tables, and run queries that read, one statement at a time. MySQL, PostgreSQL and SQLite are told to refuse changes as well, so a function that writes does not get through either.
- `change`: also statements that change something. Each one is shown and has to be confirmed, on every connection. Read-only connections stay read-only.
- `off`: nothing.

What the AI reads goes to the model that you use, so on production you are asked before the first time. Passwords and hosts are never given to it. Its queries are in the history like yours.

## Install

Download the `.vsix` file of the latest release and run `code --install-extension corvus-db-<version>.vsix`, or choose **Install from VSIX…** in the menu of the Extensions view.

## Develop

The extension is TypeScript. The pages are React with Redux Toolkit. Needs [Bun](https://bun.sh) and Node 22 or newer.

```sh
bun install
bun run build       # extension (Rolldown) and pages (Vite)
bun run dev         # the same, on every change
bun run typecheck
bun run lint        # Oxlint
bun run test        # unit tests, then a real VS Code; VSCODE_PATH uses an installed one
bun run package     # .vsix

docker compose -f test/db/docker-compose.yml up -d
bun run test:db     # drivers against live servers; "bun run test:db mysql" for one
```

Press `F5` in VS Code to try it.

| Folder | |
|---|---|
| `src/shared/servers.ts` | Every server: its form, tree and defaults. Start here to add one |
| `src/service/drivers.ts` | Which driver and SQL dialect each server uses |
| `src/service/result` | Runs queries and feeds the results panel |
| `src/service/tools` | Settings and tools page, the host side |
| `src/webview/app` | Redux store and messages between pages and extension |
| `src/webview/features` | One folder per page: its slice, components and styles |

### Release

1. Set `version` in `package.json` and add a section with that version to `CHANGELOG.md`. It becomes the text of the release.
2. Commit, then `git tag v1.2.3 && git push origin main v1.2.3`.

A tag that is a version is checked, packaged and released on GitHub. Other tags and pushes never make a release.

## License

MIT, see the file `LICENSE`. Corvus DB began as a fork of vscode-database-client 3.9.8 by Weijan Chen. What it contains from others is in `NOTICES.txt`, and every build adds the licences of the npm packages in it to `out/ThirdPartyNotices.txt`.
