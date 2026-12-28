# CHANGELOG

# 1.0.1

- The extension panel and the Marketplace page link to the repository and to its issues.

# 1.0.0

The first public release.

- **One list** for SQL and NoSQL databases, caches, queues, files and servers, with groups, favorites and filters. Drivers are only loaded when a connection needs them.
- **Results in the bottom panel**, in tabs that can be pinned. Cells are edited by their type, and the query that will run is shown before anything is saved.
- **Query files and SQL notebooks** for every database, with completion, Run and Analyze above each query, and a history of everything that ran.
- **Production is protected:** connections can be marked as production or read-only, and an UPDATE or DELETE without a WHERE asks first.
- **Tools:** table definitions, diagrams, search in all tables, import and export, backup and restore, server status, and tools for the AI chat that only read unless you allow more.

# Before 1.0.0

These versions were never published.

# 0.17.2

- The extension is called **Corvus DB**, in the side bar, the command palette, the Output panel and wherever else its name shows. Commands are found as **Corvus DB: …**, no longer Database: …. Connections, passwords, settings and history stay.
- A new icon to match: a raven whose neck is a database.

# 0.17.1

- **Run** and **Analyze** are above each query in a SQL file, and no longer in the bar at the top. Analyze is only there for a SELECT. They also show when `editor.codeLens` is off for other files.
- In the results only the rows scroll. The tabs, the toolbar and the footer stay where they are.
- Before a query file or notebook is created, you are asked for a **folder** to keep them in, when none is chosen yet or it is not there any more. Without one nothing is created. In it every connection and database has a folder with its name. **Choose Folder for Query Files…** in the command palette, or the setting `corvusDB.filesFolder`, changes it.
- Query files of earlier versions stay where they are, and are still listed.
- A new notebook is a file in that folder from the start. It asks for its name.
- The log in the **Output** panel has the name of the extension, no longer MySQL.
- The status bar no longer shows a database after its connection was closed or deleted. A query file of a closed connection shows it as **(closed)**.
- Running a query while no database is active asks which one to run it on, instead of showing an error. Analyze and **Begin Transaction** do the same.
- **Links in the results.** A cell that is a link has a button at its right end that opens it in the browser. In the JSON editor, links in objects and arrays are underlined: click one to open it, or right-click it to open, copy or select it.

# 0.17.0

- **SQL notebooks** (`.sqlnb`): queries, their results and notes in one page. **New SQL Notebook** is in the command palette, in **File: New File…** and in the menu of a database.

# 0.16.0

- Elasticsearch: create and delete an **index**, and a **Data Stream** group to create, open and delete streams.
- **Dump to File** and **Restore from File** for an index or data stream, a MongoDB collection or database, and a Redis database or folder.
- MongoDB dumps are those of `mongodump`: the MongoDB tools can read them, and theirs can be restored here.
- `_bulk` requests with several lines work in the editor.
- Actions that only SQL servers have are no longer in the menus of MongoDB.

# 0.15.0

- Docker containers: **Follow logs** live, **Open terminal** with bash or sh, **Live stats**, pause and unpause.
- Docker images: **Pull image**, and **Run container** with ports, environment, volumes and a command.
- **Compose** projects have a group of their own: logs of all their containers together, stats, start, stop, restart, up and down. A compose file has **Compose Up** and **Compose Down** in the explorer.

# 0.14.0

- **Idle connections are closed** after 30 minutes without a query (`corvusDB.idleTimeout`, 0 for never). The next query opens them again.
- **Run Without Parsing** sends the selection, or the whole file, exactly as it is written.
- `corvusDB.format.uppercase` writes keywords in capitals when a query is formatted.
- S3: **Copy temporary link** to a file.
- **Parquet files** open in the results, 5,000 rows at a time.
- Closing a MongoDB connection ends it on the server too.

# 0.13.1

- Every table and view in the tree has a button that opens its definition.
- A server that does not answer no longer blocks the buttons of all other rows for seconds, each time the tree reloads.

# 0.13.0

- **Server Status** for PostgreSQL and SQL Server too: sessions, transactions and reads as charts, processes with who waits for whom, variables and counters.
- **Stop a query or end a session** from the list of processes. It shows the statement and asks first. The page has a connection of its own, so it also works while a long query keeps the others busy.
- **Tools for the AI chat of VS Code**: list databases, list tables, run a query. They only read, unless you allow changes with `corvusDB.aiTools`, and then each change is shown and asked about. Production is asked about before anything is read.
- Read-only SQLite connections are now also read-only for SQLite itself.
- Server Status no longer passes the password of the connection to its page.
- Two copies of a connection made at the same moment no longer replace each other.

# 0.12.0

- **Search All Tables…** finds a text or a number anywhere in a database.
- **Copy Table…**, with or without its rows, with its keys, checks and indexes. The copy goes on counting where its rows end.
- A click on a SQLite or DuckDB file opens it in the Connections view.
- Sequences (PostgreSQL, SQL Server, DuckDB) and events (MySQL, MariaDB) are in the tree.

# 0.11.0

- **Groups** for connections: from the right-click menu, in the form, or by dragging.
- **Favorites** at the top of the tree: connections, databases, tables, views and collections.
- **Duplicate Connection…**, with its passwords.
- **Filter…** on the groups of the tree, such as Table, by part of a name or a pattern.
- **Hide** a database, or choose databases by pattern: `app*, !*_test`. Full names work as before.
- MongoDB: a click on a collection shows its documents. It failed before with an error about the query.

# 0.10.0

- **The query box** has colors and completion like a query file. With several statements it runs the marked one, at the cursor, or the selection. `Ctrl/Cmd+Shift+Enter` runs all, `Ctrl/Cmd+/` comments lines.
- **Tables without a primary key** can be edited. Rows are found by their old values, and nothing is changed when that does not fit exactly the rows you changed.
- The JSON view folds.
- `Shift+Alt+V` switches between rows and **Rows as columns**.
- Saving a file starts in the folder of the last one.
- SQL Server: dates and times show their fractions, which were cut off before, in exports and backups too. A `date` has no time any more, and a `time` no date.

# 0.9.0

- **Cells know their type.** Yes or no is a checkbox, an enum or set a list, a date or time has a picker, and JSON, arrays and objects open in an editor with colors, folding and their mistakes marked. The same fields are in the forms for a row.
- Files and other bytes show what they are, such as "PNG · 24 KB", and can be downloaded or looked at. They are not edited any more.
- Columns that the server computes, and NULL in a column that does not allow it, are refused in the table instead of by the server.
- PostgreSQL: arrays, intervals, points and long numbers in JSON can be edited and saved as they are. They were changed or refused before. Columns show their full type, and enums their values.
- MySQL: `bit(8)` and wider show their number, and geometry its text. Both were wrong before. An enum or `longtext` value that looks like a number is saved as text.
- MySQL backup and import work with spaces, quotes and other special characters in names, paths and passwords, and show what went wrong. The password is no longer visible to other programs.
- MongoDB: the table has a column for every field that occurs, not only those of the first document. Dates, ids and objects keep their types when they are saved.
- Redis: keys are read in steps, so a large server is not blocked. The first 50,000 are shown.
- After a dialog closes, the keys work in the table again without a click.

# 0.8.1

- The text and the button of a message, such as "Run the query to see its rows", are on one line.

# 0.8.0

- **Go to the related row.** Cells of a foreign key have an arrow that opens the row they refer to in a new tab: in the table, in an unfolded row and in Rows as columns. The same entry in the right-click menu opens a new tab too, instead of replacing the last one.
- That also works now for keys of several columns, for DuckDB, and for SQLite keys that do not name the column they refer to.

# 0.7.0

- **Table definition.** `Ctrl/Cmd`+click or `F12` on a table in a query opens a window with its columns, indexes, foreign keys, checks and SQL, where all of it can be changed. Save shows the exact statements first. It replaces Design Table, and works from the tree as before, now also for views.
- **Insert row**, a button above the results, opens a form with all columns. Required ones are marked and checked, and the others show their default.
- SQLite: tables with a key of several columns are edited by the whole key, where the first column was used before.
- SQL Server: when a statement fails with several errors, they are shown. The message was empty before.
- PostgreSQL and SQL Server: **Show Table Source** has the real types, keys, indexes and comments, and hovering a table shows its definition.

# 0.6.2

- When the extension is updated or rebuilt while a window is open, it asks to reload the window, instead of failing with "Cannot find module".

# 0.6.1

- An `EXPLAIN`, `EXPLAIN ANALYZE`, `DESCRIBE SELECT` or MariaDB `ANALYZE` that you run yourself opens as steps too, instead of as a table. When the query really ran, the actual rows and times are next to the expected ones.
- DuckDB: `EXPLAIN` shows its plan instead of "Done".
- The buttons of the query box no longer cover the query.

# 0.6.0

Protect production:

- **Environments.** Label a connection as production, staging, development or local. Its color and name are in the tree, on the result tabs, at the query box and in the status bar.
- **Every change on production is confirmed first**, with the connection, the statement and the number of rows it matches.
- **Read-only connections** refuse every change.
- **Transactions** with Commit and Roll back buttons. Closing the connection rolls an open one back, and says so.
- **Passwords move to the keychain of the system** when the extension first starts. Going back to an older version means typing them again.

Write queries faster:

- **Completion** knows the columns right after SELECT, in ORDER BY and in GROUP BY, and completes a JOIN from its foreign key.
- **Values:** `WHERE id = :id` asks for the value and remembers the last one.
- **Explain** (`Shift+Alt+E`) shows the plan of a query as a tree, and which tables are read in full.
- **Names that do not exist** are underlined while you write, with a suggestion.

Also new:

- **Table Diagram** (`Shift+Alt+M`): the tables of a database and their foreign keys. Move them, search, save as SVG.

Fixed:

- SQLite: running an `EXPLAIN` could freeze all extensions.
- PostgreSQL: `EXPLAIN` shows its rows instead of "Done".
- SQL Server: connections are really closed.

# 0.5.0

The results panel does much more:

- **Tabs.** Pin a tab to keep its result, close the others, move a tab into an editor and back. A query reuses the open tab unless it is pinned, `Ctrl+Alt+Enter` always opens a new one, and a script gets a tab per result. Tabs come back after a restart; their queries run again only when you ask.
- **Query box** above the rows: change the query and run it there, stop a running one, go through the queries of the tab with `Up` and `Down`.
- **Cells.** Select a range, or separate cells with `Ctrl/Cmd`+click, and copy them as text, CSV, JSON, Markdown or SQL. Type to change all selected cells at once, or one column of all ticked rows. Undo and redo with `Ctrl/Cmd+Z` and `Ctrl/Cmd+Shift+Z`, while writing and for all changes that are not saved yet. Paste from a spreadsheet, see the sum and average of the selection. View and edit long values, JSON and images; save a value to a file or load one.
- **Columns.** Freeze, hide, resize, and filter by picking values.
- **Views.** Table, rows as columns, JSON, and a side view of one row. Cells are selected and copied the same way in the first two.
- **Foreign keys** open the row they point to.
- **Nothing is written unseen.** Saving edits, new rows, deleting and importing first show the exact statements, with Execute, Copy and Open in an editor. If the server refuses, the reason is shown there and your changes stay. **What ran on the server**, next to the time of a query, shows the query with the limit that was added and the one that counts the rows.
- **Export** to Excel, CSV, JSON, SQL, Markdown and Parquet. The text formats can also be opened in an editor or copied. **Import** CSV, TSV, JSON and Excel, also over existing rows.
- The look of the grid can be set from the panel itself.

Also new:

- **Icons in the gutter** show for each statement of a file whether it is running, went through or failed. They move along with it, and go away when it is changed.
- **Settings and tools**, the gear on top of the Connections view: all settings on one page, your saved connections, and tools for hashes, encodings, random values, timestamps, byte sizes, colours, QR codes, images and SVG.
- An UPDATE or DELETE without a WHERE asks before it runs.
- A SELECT without a limit is read page by page instead of all at once. Both can be turned off.
- The first result of a connection without a port, such as a SQLite one from the config file, could not be edited until its tree was opened. Fixed.

# 0.4.0

- One **Connections** list for everything. Databases, caches, queues and servers are no longer split over two sections, and saved connections move over by themselves.
- The history has every query you run, on every kind of connection: also Elasticsearch requests, Redis commands, actions on Kafka, Docker and the like, opened tables, edited rows, dropped tables and queries that failed. Each line tells the connection and database. Passwords sent from the Redis terminal are left out.
- Redis: the terminal is always the built-in one, so its commands are in the history. It understands quotes: `set greeting "hello world"`. Adding an item to a list no longer adds a "0" too.
- The connection config file has one list too. Files with the old `database` and `nosql` parts are still read.

# 0.3.0

- A database can have as many query files as you like. They are listed under **Query** in the tree, next to its tables, together with the file it already had. Create, rename, run and delete them there, or use **New Query File...** from the command palette.
- Elasticsearch connections no longer connect before you open them, and their query file is not overwritten when it is opened again.

# 0.2.1

- Starts faster and with less memory, a tenth of the code is loaded: Excel, Word, mock data, SSH, the SQL formatter and the Elasticsearch helpers are loaded when they are first used.
- Connections start folded, and nothing connects before you open one. Until now every saved connection was opened when the view was shown.
- Closing or deleting a connection ends it on the server. It used to stay open until the window closed.
- Typing in large SQL files is lighter: a file is parsed once per change instead of by each feature.
- Status pages stop asking the server while they are hidden. The Redis one now shows new numbers when it refreshes.
- Compare structure loads all connections at once instead of one after the other.
- "Query Table" and "Run Selected SQL" in the hover work again.

# 0.2.0

- Results open in the bottom panel; the editor keeps the focus.
- `Shift+Alt+P` opens a database: connection first, then database, the active one on top. More shortcuts for tables, queries, results and history.
- New design for every page, following the VS Code theme.
- 46 kinds of servers, see the README.
- Rows are edited in the grid and saved together. Filters and sorting apply to the query itself.
- Edits saved together are kept together: if one fails, none is applied. A refused commit is reported instead of shown as saved.
- SSH tunnels reconnect without "address in use", and report the real reason when they fail.
- Binary columns of MySQL are shown and saved as hex. Columns with two constraints are listed once on PostgreSQL and SQL Server.
- Pages moved from Vue to React and Redux Toolkit.

# 0.1.0

- Fork of vscode-database-client 3.9.8, converted to TypeScript.

# 3.9.8 2021-7-27

- Support special ssl ca certificate.
- Hover info add action to query table data.
- Fix complection bug.
- ElasticSearch support connect with token or account.
- Support connect by native ssh command.
- Fix open struct sync fail.

# 3.9.6 2021-7-22

- Add hover to run selected sql.
- Add sql template action icon to table node.

# 3.9.5 2021-7-19

- Using mysqldump to dump database.
- Fix connect to elasticsearch using ssh tunnel fail.
- Better postgresql support.

# 3.9.3 2021-7-2

- Better sql complection.
- Fix multi line space ignored.

# 3.9.2 2021-6-24

- Enhance sql detect.
- Update run query shortcut.
- Keep query file content.
- Create SQL document outline.

# 3.9.0 2021-6-22

- Support edit connection config.
- Isolate the configuration of vscode and ssh-remote.
- Support load data when load timeout.
- Support install sqlite3 from connect page.
- Better change active database item.
- Fix vscode shortcut not working on ssh terminal.
- Fix mongo export data fail.
- Update some ui.

# 3.8.9 2021-6-16

- Add shortcut of run sql on result view(ctrl+enter).
- Support generate database document.
- Fix bugs.

# 3.8.8 2021-6-11

- Fix date incorrect of sqlserver #199.
- Prefre using connection name #215.
- Postgresql query with quote #217.
- Fix export occur undefined #218.

# 3.8.7 2021-6-8

- Update toolbar style.
- Fix trigger template error.
- Support using sqlite3 from path.

# 3.8.6 2021-6-3

- Support connect redis with ssl.
- Fix parse empty string or zero as null on result.

# 3.8.3 2021-5-18

- Support connect to MongoDB.
- Fix postgresql duplicate tables.

# 3.8.2 2021-5-15

- Connection keep origin position when edit.
- Support export SQLite data and struct.
- Fix possible connection delete bug.

# 3.8.0 2021-5-14

- Support sqlite.
- SSH support download folder.

# 3.7.6 2021-5-12

- Update ui operation icon.
- Set ssh terminal as full height.
- Support open mysql and postgresql terminal.
- Fix some legacy bugs.

# 3.7.4 2021-5-11

- Support config ssl connection.
- Update ui operation icon.
- Better sql server support.
- Fix sqlserver cannot edit.
- Fix sqlserver show object source fail.

# 3.7.3 2021-5-9

- Compatible icon with version 1.56.0 of vscode.
- Fix include database not work.

# 3.7.2 2021-5-8

- Add cost time to result view.
- Fix ssh connnection private key not persist.
- Result show column type.

# 3.7.0 2021-5-7

- Fix struct sync open fail.
- Mssql add  windows auth option.
- Fix first data load fail.
- Trigger refresh when create object.
- Add run all sql comand.
- Format postgresql timestamp show like pgadmin4.

# 3.6.9 2021-4-28

- Support show multi DML execute result.
- Result view select column without '*'.
- Disable retry.
- Fix filter trigger save on result view.
- Update donate button style.

# 3.6.7 2021-4-2

- Postgresql support config ssl enable option.
- Support delimiter on codelen.
- Change ElasticSearch connect host:port to url.

# 3.6.5 2021-3-29

- Support connect to ftp server.
- Support delete ssh connection.
- Support show procedure one result.
- Fix bugs.

# 3.6.0 2021-3-11

- Support connect to database server without exists connection.
- Support connect to ssh server.
- Implment some ui feature of postgresql.

# 3.5.6 2021-3-7

- Redis Support add、delete of list、set、hash

# 3.5.5 2021-3-5

- Redis terminal support show some command.

# 3.5.3 2021-2-24

- SqlServer support change connection port.
- Fix postgresql import sql fail.
- Sort table by name.

# 3.5.2 2021-2-5

- Fix treeview not refresh when drop node.
- Result view update and get better update interactive.

# 3.5.0 2021-2-3

- Result View :
  - Adapt scroll bar when height change.
  - Move full button position.
  - Split only when run from editor
  - Fix elasticSearch query error message not showed
- Tree Ui :
  - Support hide userNode, viewNode.
  - Add some node info as tooltip.
  - Reduce connection name.
  - Support remember workspace connection status.
- Support sql intellisense cross schema.
- Update server status view.
- Support show postgresql, sqlserver schemas.

# 3.4.4 2021-1-29

- Support schema with postgresql、sqlserver.
- Design table view update.
- Add ui config
- Support config  connection timeout.

# 3.4.3 2021-1-28

- Fix new table panel cannot execute sql.
- Speed up data dump and support sqlserver、postgresql.
- Support disable sql code lens.
- Support connect to mssql with encrypt disabled.

# 3.3.4 2021-1-27

- Fix 3.3.1 add connection fail.
- Trim legacy code, better peformance right now.
- Add full result view icon.

# 3.3.1 2021-1-26

- More implement or table design.

# 3.3.0 2021-1-26

- Support close connection.
- Add snippet to sql editor.
- compatible with old vscode version.
- Fix code len detect comment as sql.
- Add context menu to result view.
- Add more chinese content.
- Init design table.

# 3.2.2 2021/1/25

- Fix redis folder Infinite recursion load bug.
- Add GUI of index manager view.
- Implement database struct sync feature.
- Enhance intetllisense sql.

# 3.2.1 2021/1/23

- Resign connect page.
- Add sql code lens.

# 3.2.0 2020/1/20

- Migrate elasticsearch node to nosql explorer.
- Support connect to redis server.

# 3.1.0 2021/1/17

- Support connect to elasticsearch.

# 3.0.0 2021/1/13

- Support connect to postgresql and sqlserver.
- Reduce resource consumption.
- Fix cannot edit json column data.

# 2.9.2 2021/1/4

- Better result view border color.
- Remember page size.
- Fix sql formatter could not be detect comment correctly.
- Add i18n of chinese.

# 2.9.0 2020/12/31

- Better update operation interactive.
- Support auto show total.
- Show column require hint.

# 2.8.9 2020/12/29

- Support export as csv、json.
- Enhance result UX.

# 2.8.8 2020/12/28

- Resign result page.

## 2.8.7 2020/12/22

- Resign connect page @donnisnoni.
- Reduce resource consumption when node change.
- Support save query as query node.

## 2.8.5 2020/12/6

- Add more feature to view node.
- Support change column position.

## 2.8 - 2020/11/29

- Support change active database from status bar.
- Support export view, procedure, function.
- Fix multi query page database change.
- Change mysql client to mysql2, now support mysql8.

## 2.7.5 - 2020/11/19

- Migrate status to status bar.

## 2.7.0 -2020/11/9

- Resule view theme follow vscode theme.

## 2.6.0 - 2020/10/20

- Support config connection per workspace.
- Hide error messages.

## 2.5.7 - 2020/9/21

- Refacotr export panel.

## 2.5.5 - 2020/9/6

- Change update as edit in same view.

## 2.5.0 - 2020/8/17

- Improvement query result render performance.

## 2.4.8 - 2020/8/14

- Fix new panel bug.

## 2.4.7 - 2020/8/13

- Fix overview render bug.

## 2.4.6 - 2020/8/11

- Add more keyword.

## 2.4.5 - 2020/8/10

- Support big number type.

## 2.4.3 - 2020/8/7

- Add database overview.
- Add diagram design.

## 2.4.2 - 2020/8/5

- Fix limit generator error.
- Adjust result page height.

## 2.4.0 - 2020/8/3

- Enhance dump performance.
- Refactor data import.

## 2.3.12 - 2020/8/3

- Auto add limit for select statement.

## 2.3.11 - 2020/8/2

- Hight light active connection.
- Show more info when open edit panel.
- Add column type tooltip in result panel.
- Fix copy fail.

## 2.3.7 - 2020/7/20

- Support config default limit of query.

## 2.3.6 - 2020/7/15

- Support edit date in result view.

## 2.3.5 - 2020/7/14

- Not record repeat history.
- Support query in new panel.
- Add count query to content menu of table node.
- Add truncate database to content menu of database node.

## 2.3.0 - 2020/7/10

- Update result view.

## 2.3.0 - 2020/7/8

- Add dark theme.

## 2.2.8 - 2020/7/7

- Add count button in view.

## 2.2.4~2.2.7

- Fix bugs and adjust result view.

## 2.2.3 - 2020/6/24

- Add copy host feature.
- Support add name prefix to connection.

## 2.2.0 - 2020/6/13

- Reduce package size.
- Support export data as xlsx.

## 2.1.4 - 2020/5/20

- Fix connect database by ssh tunnel fail.

## 2.1.0 - 2020/5/14

- Update Query Result Page

## 2.0.1 (2020/5/6)

- Highlight active database.
- Enhance dashboard.
- Support open table in new panel.

## 1.9.6 (2020/5/1)

- Fix bugs.

## 1.9.0 - 2020/4/28

- Support SSH tunel.
- Show comment of column、table on tree view.
- Suport export table struct.

## 1.8.1 - 2020/4/23

- Connect can specify database.
- Add mock data feature.
- Update mysql connect client to newest version.
- Fix inteliij bugs.

## 1.8.0 - 2020/4/22

- Show template sql in same file.
- Get connection correctly when connection multi server.
- Improve UI Interactive.
- Rollback when batch execute sql occur error.
- Fix bugs.

## 1.7.32 - 2020/4/18

- Fix legacy bug: connect to same host fail.

## 1.7.31 - 2020/4/17

- Switch active database using open query.
- support insert or update in any query result page.
- intellij insert|update code.
- show comment when edit.
- fix bugs.

## 1.7.2 - 2020/4/15

- Support copy database、table、column name
- Support show error message when importing data occur error.
- Remeber sql history for database
- Ui improve

## 1.7.1 - 2020/4/11

- Support sort、filter in result page.
- Enhance sql intelliCode.

## 1.7.0 - 2020/4/10

- Support Insert,Update,Delete in reuslt page.
- Refactoring event message.

## 1.6.37- 2020/3/20

- Table name inference
- Sql formatter
- Record History
- Import sql file
- Hover table to get info

## 1.6.36 - 2020/3/19

- Fix many mysql connection error.

## 1.6.35 - 2020/3/18

- get sql divisiton with semicolon on editor
- fix mysql 8.0 get function|procedure info fail.

## 1.6.2 (2020/3/9)

- Beautify query result page.

## 1.6.0 (2020/3/8)

- Fix refresh not update treeview
- Support operate user、trigger、view、procedure、function

## 1.5.4 (2020/3/7)

- Fix change database fail
- Query result page beautify
- Sql assistant enhance

## 1.5.3 - 2020/2/22

- Focus query result panel when query

## 0.3.0 (2018-03-12)

* Show query result as HTML table

## 0.2.3 (2018-02-23)

* Add support for executing selected query

## 0.2.2 (2017-12-31)

* [#10](https://github.com/formulahendry/vscode-mysql/issues/10): Add key bindings for 'Run MySQL Query'

## 0.2.1 (2017-12-05)

* Keep original properties when creating connection
* Close the connection after query

## 0.2.0 (2017-12-04)

* Support SSL connection

## 0.1.1 (2017-12-03)

* List columns

## 0.1.0 (2017-11-30)

* Support multiple statement queries

## 0.0.3 (2017-11-26)

* Activate extension when running MySQL query

## 0.0.2 (2017-11-24)

* Better output format: display output as table
* [#2](https://github.com/formulahendry/vscode-mysql/issues/2): Add option to set maximum table count, and increase the dafault count

## 0.0.1 (2017-11-22)

* Initial Release
