import { writeFile } from "fs/promises";
import { connect } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { env, Uri } from "vscode";
import type { Node } from "@/model/interface/node";
import { Resource, ResourceConnection } from "./resourceConnection";

/** Hands the server to the remote desktop client of the system. */
export class RdpConnection extends ResourceConnection {
    constructor(private readonly node: Node) { super(); }

    /** Only checks that something listens there. */
    protected open() {
        const { host, port, connectTimeout } = this.node;
        return new Promise<void>((resolve, reject) => {
            const socket = connect({ host, port: port || 3389, timeout: connectTimeout || 5000 }, () => { socket.destroy(); resolve(); });
            socket.on("timeout", () => socket.destroy(new Error("The server did not answer in time.")));
            socket.on("error", reject);
        });
    }

    async list(): Promise<Resource[]> { return [{ name: "Open remote desktop", icon: "remote-explorer", description: this.node.user ?? "" }]; }

    async read(): Promise<undefined> {
        const path = join(tmpdir(), `corvusDB-${this.node.key}.rdp`);
        await writeFile(path, rdpFile(this.node));
        if (!await env.openExternal(Uri.file(path))) throw new Error("No remote desktop client is installed for .rdp files.");
    }
}

export function rdpFile({ host, port, user }: Pick<Node, "host" | "port" | "user">): string {
    const line = (text: string) => String(text).replace(/[\r\n]/g, "");
    return [`full address:s:${line(host)}:${port || 3389}`, ...user ? [`username:s:${line(user)}`] : [], "prompt for credentials:i:1", "administrative session:i:0", ""].join("\r\n");
}
