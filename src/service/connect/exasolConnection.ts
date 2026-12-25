import { ExasolDriver } from "@exasol/exasol-driver-ts";
import { WebSocket } from "ws";
import { parseJson, toRows } from "./convert/lossless";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

/** The driver parses the answers itself; big integers have to be text before it does. */
function lossless(socket: WebSocket): WebSocket {
    return new Proxy(socket, {
        get: (target, key) => { const value = target[key]; return typeof value == "function" ? value.bind(target) : value; },
        set: (target, key, value) => {
            target[key] = key != "onmessage" ? value : (event: any) => value({ data: typeof event.data == "string" ? JSON.stringify(parseJson(event.data)) : event.data });
            return true;
        },
    });
}

export class ExasolConnection extends StatelessConnection {
    private driver: ExasolDriver;
    /** The driver opens another session when it is asked twice at once, so ask one by one. */
    private last: Promise<unknown> = Promise.resolve();

    protected open() {
        const { host, port, user, password } = this.node;
        this.driver = new ExasolDriver(url => {
            // servers come with a self signed certificate
            const socket = new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: this.node.connectTimeout || 5000 });
            socket.on("close", () => { this.dead = true; });
            return lossless(socket) as any;
        }, {
            host: host.trim(), port: +port || 8563, user, password, clientName: "Corvus DB", clientVersion: "1",
            autocommit: true, encryption: true, compression: false, resultSetMaxRows: 100_000,
        });
        return this.driver.connect();
    }

    protected execute(sql: string): Promise<QueryRows> {
        const answer = this.last.then(async (): Promise<QueryRows> => {
            const { responseData: { results: [result] } } = await this.driver.query(sql, this.schema ? { currentSchema: this.schema } : undefined, undefined, "raw");
            if (result.resultType == "rowCount") return { affectedRows: result.rowCount ?? 0 };
            const { columns, data = [], numRowsInMessage } = result.resultSet;
            // the values come column by column
            const { names, rows } = toRows(columns.map(({ name }) => name), Array.from({ length: numRowsInMessage }, (_, row) => columns.map((_, column) => data[column][row])));
            return { rows, fields: names.map((name, i) => ({ name, type: columns[i].dataType?.type as any })) };
        });
        this.last = answer.catch(() => { });
        return answer;
    }

    protected close() { return this.driver?.close(); }
}
