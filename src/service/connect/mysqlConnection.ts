import { Node } from "@/model/interface/node";
import { isUtf8 } from "buffer";
import * as fs from "fs";
import * as mysql from "mysql2";
import { IConnection, queryCallback } from "./connection";
import { dumpTypeCast, geometryText } from './convert/mysqlTypeCast';
import { lossless } from './convert/lossless';

export class MysqlConnection extends IConnection {
    private con: mysql.Connection;
    private config: mysql.ConnectionOptions;
    constructor(node: Node) {
        super()
        let config = {
            host: node.host, port: node.port, user: node.user, password: node.password, database: node.database,
            timezone: node.timezone,
            multipleStatements: true, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
            connectTimeout: node.connectTimeout || 5000,
            typeCast: (field, next) => {
                if (this.dumpMode) return dumpTypeCast(field)
                if (field.type == 'JSON') return field.string('utf8');
                const buf = field.buffer();
                if (field.type == 'BIT') {
                    return !buf ? null : (field as any).length == 1 ? buf[0] == 1 : lossless(String(BigInt(`0x${buf.toString("hex")}`)))
                }
                if (buf && field.type == 'GEOMETRY') return geometryText(buf);
                return buf == null ? null : isUtf8(buf) ? buf.toString() : buf; // bytes stay bytes: the grid shows and saves them as hex
            }
        } as mysql.ConnectionOptions;
        if (node.useSSL) {
            config.ssl = {
                rejectUnauthorized: false,
                ca: (node.caPath) ? fs.readFileSync(node.caPath) : null,
                cert: (node.clientCertPath) ? fs.readFileSync(node.clientCertPath) : null,
                key: (node.clientKeyPath) ? fs.readFileSync(node.clientKeyPath) : null,
                minVersion: 'TLSv1'
            }
        }
        this.config = config;
        this.con = mysql.createConnection(config);
    }
    async cancel() {
        const other = mysql.createConnection(this.config).promise();
        try { await other.query(`KILL QUERY ${(this.con as any).threadId}`); } finally { other.destroy(); }
    }
    isAlive(): boolean {
        return !this.dead && (this.con.state == 'authenticated' || this.con.authorized)
    }
    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: any, callback?: queryCallback): void;
    query(sql: any, values?: any, callback?: any) {
        return this.con.query({ sql, infileStreamFactory: (path: string) => fs.createReadStream(path) } as any, values, callback)
    }
    connect(callback: (err: Error) => void): void {
        this.con.connect(callback)
        this.con.on("error", () => {
            this.dead = true;
        })
        this.con.on("end", () => {
            this.dead = true;
        })
    }
    beginTransaction(callback: (err: Error) => void): void {
        this.con.beginTransaction(callback)
    }
    rollback() { return this.con.promise().rollback(); }
    commit() { return this.con.promise().commit(); }
    end(): void {
        this.dead = true;
        this.con.end()
    }

}