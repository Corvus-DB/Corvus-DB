import { Connection, ConnectionConfiguration, Request } from "tedious";
import { Node } from "@/model/interface/node";
import { EventEmitter } from "events";
import { queryCallback } from "./connection";
import { ConnectionPool } from "./pool/connectionPool";

/** Several errors at once come without a message of their own. */
const told = (error: Error & { errors?: Error[] }) => error?.errors?.length ? Object.assign(error.errors[0], { message: error.errors.map(({ message }) => message).join("\n") }) : error;

/** As the server would write it. An offset is not sent by the driver, only the moment. */
export function dateText(value: Date & { nanosecondsDelta?: number }, type: string): string {
    const [day, time] = value.toISOString().slice(0, -1).split("T");
    if (type == "Date") return day;
    const [clock, thousandths] = time.split("."), rest = Math.round((value.nanosecondsDelta ?? 0) * 1e7), fraction = (thousandths + String(rest).padStart(4, "0")).replace(/0+$/, "");
    return `${type == "Time" ? "" : `${day} `}${clock}${fraction && `.${fraction}`}${type == "DateTimeOffset" ? " +00:00" : ""}`;
}

/** Every way to sign in has its own options. */
function authentication({ authType, domain, user, password, options }: Node): any {
    switch (authType) {
        case "azure-active-directory-access-token": return { token: options?.token };
        case "azure-active-directory-service-principal-secret": return { clientId: options?.clientId, clientSecret: options?.clientSecret, tenantId: options?.tenantId };
        default: return { domain, userName: user, password };
    }
}

/**
 * tedious not support connection queue, so need using pool.
 * http://tediousjs.github.io/tedious/getting-started.html
 */
export class MSSqlConnnection extends ConnectionPool<Connection>{
    private config: ConnectionConfiguration;
    private running = new Set<Connection>();
    constructor(node: Node) {
        super()
        this.config = {
            server: node.host,
            options: {
                port: node.instanceName?undefined:parseInt(node.port as any),
                instanceName: node.instanceName,
                useUTC: true, // as the server wrote it, without the clock changes of this computer
                trustServerCertificate: true,
                database: node.database || undefined,
                connectTimeout: node.connectTimeout ? parseInt(node.connectTimeout as any) : 5000,
                requestTimeout: node.requestTimeout ? parseInt(node.requestTimeout as any) : 10000,
                encrypt: node.encrypt
            },
            authentication: {
                type: node.authType as any,
                options: authentication(node)
            }
        };
    }
    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: any, callback?: queryCallback): void;
    query(sql: any, values?: any, callback?: any) {
        if (!callback && values instanceof Function) {
            callback = values;
        }
        let fields = [];
        let datas = [];

        const event = new EventEmitter()

        this.getConnection(poolConnection => {

            let tempDatas = [];
            let columnCount = 0;
            const connection = poolConnection.actual;

            this.running.add(connection);
            const isDML = sql.match(/^\s*\b(insert|update|delete)\b/i)
            // `execSql` would drop a #table and undo a SET when the statement ends
            connection.execSqlBatch(new Request(sql, (err, rowCount) => {
                this.running.delete(connection);
                const multi = columnCount > 1;
                event.emit("end")
                if (callback) {
                    if (err) {
                        callback(told(err), null)
                    } else if (isDML && !columnCount) {
                        callback(null, { affectedRows: rowCount })
                    } else {
                        if (multi) datas.push(tempDatas)
                        callback(null, multi ? datas : tempDatas, multi ? fields : fields[0] || [])
                    }
                }
                this.release(poolConnection)
            }).on('columnMetadata', (columns: any) => {
                columnCount++;
                let tempFields = []
                columns.forEach((column) => {
                    tempFields.push({
                        name: column.colName,
                        orgTable: ((column) as any).tableName
                    })
                });
                fields.push(tempFields)
                if (columnCount > 1) {
                    datas.push(tempDatas)
                    tempDatas = []
                }
            }).on('row', (columns: any[]) => {
                let temp = {};
                columns.forEach((column) => {
                    temp[column.metadata.colName] = column.value
                    if (column.value instanceof Date) {
                        temp[column.metadata.colName] = dateText(column.value, column.metadata.type.name)
                    }
                    if (this.dumpMode) {
                        temp[column.metadata.colName] = `'${temp[column.metadata.colName]}'`
                    }
                });
                if (!callback) {
                    event.emit("result", temp)
                    return;
                }
                tempDatas.push(temp)
            }))

        })
        return event;
    }
    /** How a statement would run. With the switch on, the server describes what it is sent instead of running it: a harmless query has to show that first. */
    async planOf(sql: string): Promise<Record<string, any>[]> {
        const pooled = await this.getConnection(), connection = pooled.actual;
        const send = (batch: string) => new Promise<Record<string, any>[]>((resolve, reject) => {
            const rows: Record<string, any>[] = [];
            connection.execSqlBatch(new Request(batch, error => error ? reject(told(error)) : resolve(rows))
                .on("row", (columns: any[]) => { rows.push(Object.fromEntries(columns.map(({ metadata, value }) => [metadata.colName, value]))); }));
        });
        try {
            await send("SET SHOWPLAN_ALL ON");
            if (!(await send("SELECT 1 AS corvusDB"))[0]?.StmtText) throw new Error("The server does not show plans here, so the statement was not sent.");
            return await send(sql);
        } finally {
            await send("SET SHOWPLAN_ALL OFF").then(() => this.release(pooled), () => { this.endConnnection(pooled); this.fill(); });
        }
    }
    async cancel() { for (const connection of this.running) connection.cancel(); }
    connect(callback: (err: Error) => void): void {
        try {
            const con = new Connection(this.config)
            con.on("connect", err => {
                callback(err)
                if (!err) {
                    this.fill()
                    con.close() // it only had to work
                }
            }).on("error", err => {
                callback(err)
            })
            con.connect()
        } catch (error) {
            callback(error)
        }
    }

    protected close(connection: Connection) { connection.close(); }
    protected newConnection(callback: (err: Error, connection: Connection) => void): void {
        const connection = new Connection(this.config)
        connection.on("connect", err => {
            callback(err, connection)
        })
        connection.connect()
    }
    async beginTransaction(callback: (err: Error) => void) {
        const connection = await this.getConnection();
        connection.actual.beginTransaction((err) => {
            this.release(connection)
            callback(err)
        })
    }
    get savepoint(): [string, string] { return ["SAVE TRANSACTION corvusDB", "ROLLBACK TRANSACTION corvusDB"]; }
    rollback() { return this.endTransaction("rollbackTransaction"); }
    commit() { return this.endTransaction("commitTransaction"); }
    private async endTransaction(how: "rollbackTransaction" | "commitTransaction") {
        const connection = await this.getConnection();
        await new Promise<void>((resolve, reject) => connection.actual[how](err => {
            this.release(connection)
            err ? reject(err) : resolve()
        }))
    }
}