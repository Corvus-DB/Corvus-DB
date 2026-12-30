# CHANGELOG

# 1.1.0

- **No semicolons needed** between statements in a SQL file, a notebook or the query box, as long as each one begins on a new line. Run and Analyze, the marked statement, `Ctrl/Cmd+Enter`, running a whole file and the completion all go by that. Functions, procedures, triggers and `BEGIN` or `DECLARE` blocks still end with a semicolon.
- The new setting `corvusDB.result.confirmChanges`, on by default, shows the statements and asks before changes made in the results are saved. Without it they are saved at once. **Production connections always ask.**
- SQL Server: `#temp` tables and `SET` options stay for the next statements, and an INSERT with an OUTPUT or a `SELECT SCOPE_IDENTITY()` after it shows those rows.
- PostgreSQL: a SELECT that fails in an open transaction shows its own error, and no longer "current transaction is aborted".
- A `CREATE TABLE … AS SELECT` no longer opens a result tab without rows.
- `Ctrl/Cmd+Enter` with the cursor behind a comment at the end of a line runs the statement of that line, and no longer the next one.
- A custom `DELIMITER` of more than one character, like `$$`, separates the statements in the editor.

# 1.0.1

- The extension panel and the Marketplace page link to the repository and to its issues.

# 1.0.0

The first public release.