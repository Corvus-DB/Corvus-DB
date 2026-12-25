import * as child_process from 'child_process';
import { NULL_MARK, onePerLine, parseResultSet } from './resultSetParser';
import { EOL } from 'os';
import { Result, ResultNew, ResultSet } from "./common";
import { validateSqliteCommand } from "./sqliteCommandValidation";
import { FieldInfo } from "../../../common/typeDef";

class SQLite {

    public readonly dbPath: string;
    private sqliteCommand!: string;

    constructor(dbPath: string, private readonly extensionPath?: string) {
        this.dbPath = dbPath;
        this.setSqliteCommand(null);
    }

    query(query: string): Promise<ResultNew | ResultNew[]> {
        if (!this.sqliteCommand) return Promise.reject(new Error("sqlite3 was not found, please install it and make sure it is on the PATH."));
        return new Promise((res, rej) => {


            let output = "";
            let errorMessage = "";

            let args = [
                `-bail`, // the statements after a failed one must not run, least of all a commit
                `-cmd`, `.mode tcl`,
                // after .mode: sqlite >= 3.5x resets both when the mode changes
                `-cmd`, `.headers on`, // print the headers before the result rows
                `-cmd`, `.nullvalue ${NULL_MARK}`,
                `-cmd`, `.explain off`, // rows for these too, and no drawing
            ];

            let proc = child_process.spawn(this.sqliteCommand, args, { stdio: ['pipe', "pipe", "pipe"] });
            // these next lines are written in the stdin to avoid errors when using unicode characters (see issues #32, #37)
            proc.stdin.write(`.open '${this.dbPath.replace(/'/g, "''")}'${EOL}`);
            proc.stdin.write(`.echo on${EOL}`);
            proc.stdin.end(onePerLine(query));

            proc.stdout.setEncoding("utf8").on('data', data => output += data);

            proc.stderr.on('data', (data) => {
                errorMessage += data.toString().trim();
            });

            proc.once('error', (data) => {
                errorMessage += data;
            });

            proc.once('close', () => {
                if (errorMessage) {
                    // its line numbers count our own setup lines, not the user's
                    rej(new Error(errorMessage.replace(/ near line \d+/g, "")))
                    return;
                }
                let resultSet: Result[] = parseResultSet(output);
                if (!resultSet.length) resultSet = [{
                    stmt: query, rows: [], header: []
                }];
                const newResult = resultSet.map(result => {
                    return {
                        sql: result.stmt,
                        fields: result.header.map(head => ({ name: head })) as FieldInfo[],
                        rows: result.rows.map((row) => {
                            const obj = {};
                            for (let i = 0; i < result.header.length; i++) {
                                const head = result.header[i];
                                obj[head] = row[i];
                            }
                            return obj;
                        })
                    }
                })
                if (newResult.length == 1) {
                    res(newResult[0])
                } else {
                    res(newResult);
                }
            });
        })
    }

    setSqliteCommand(sqliteCommand: string) {
        this.sqliteCommand = validateSqliteCommand(sqliteCommand, this.extensionPath);
    }
}

export interface QueryResult { resultSet?: ResultSet; error?: Error; }

export default SQLite;