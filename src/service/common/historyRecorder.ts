import { Selection } from "vscode";
import format = require("date-format");
import { FileManager } from "../../common/filesManager";
import { serverOf } from "@/shared/servers";
import type { Node } from "@/model/interface/node";

const FILE = "history.sql";

/** What the user ran, on every kind of connection, newest last. What the extension asks for by itself is not in it. */
export class HistoryRecorder {

    public static async show() {
        const editor = await FileManager.show(FILE);
        const { range } = editor.document.lineAt(editor.document.lineCount - 1);
        editor.selection = new Selection(range.end, range.end);
        editor.revealRange(range);
    }

    /** Runs a task and records the queries it stands for, also when it fails. */
    public static async run<T>(node: Node, queries: string | string[], task: () => Promise<T>): Promise<T> {
        const start = Date.now();
        try {
            const result = await task();
            this.record(node, queries, Date.now() - start);
            return result;
        } catch (error) {
            this.record(node, queries);
            throw error;
        }
    }

    /** The outcome is how many ms it took, or what became of it. ponytail: the file only grows, start a new one per month if it gets too big to open. */
    public static record(node: Node, queries: string | string[], outcome: number | string = "failed") {
        const head = `${format("yyyy-MM-dd hh:mm:ss", new Date())} [${typeof outcome == "number" ? `${outcome} ms` : outcome}] ${origin(node)}`.replace(/\*\/|[\r\n]/g, " ");
        const end = ["custom", "resources"].includes(serverOf(node.dbType).tree) ? "" : ";"; // keeps the statements apart when one is run again
        const lines = [queries].flat().map(query => `/* ${head} */ ${query.trim().replace(/\s*[\r\n]+\s*/g, " ").replace(/;$/, "")}${end}\n`);
        if (lines.length) FileManager.record(FILE, lines.join("")).catch(error => console.error(error)); // the query itself went well
    }

}

/** `MySQL shop > orders`: the server, the connection and the database. */
function origin(node: Node) {
    let connection = node;
    while (connection.parent && !/connection$/i.test(connection.contextValue)) connection = connection.parent;
    const database = node.schema ?? node.database;
    return `${node.dbType} ${connection.label ?? node.name ?? node.host}${database ? ` > ${database}` : ""}`;
}
