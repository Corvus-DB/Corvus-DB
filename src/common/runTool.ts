import { spawn } from "child_process";
import { createReadStream } from "fs";
import { ProgressLocation, window } from "vscode";
import type { Node } from "@/model/interface/node";
import { NodeUtil } from "@/model/nodeUtil";

/**
 * Runs a command line client of a server. Without a shell, so that names, paths and passwords may contain anything,
 * and with the password in the environment, because other programs can read the arguments. Fails with what the client said.
 */
export async function runTool(title: string, command: "mysql" | "mysqldump" | "psql", node: Node, args: string[], input?: string): Promise<void> {
    NodeUtil.of(node);
    const isPg = command == "psql", port = node.usingSSH ? NodeUtil.getTunnelPort(node.getConnectId()) : node.port;
    const address = ["-h", node.usingSSH ? "127.0.0.1" : node.host, isPg ? "-p" : "-P", String(port), ...node.user ? [isPg ? "-U" : "-u", node.user] : []];
    await window.withProgress({ title, location: ProgressLocation.Notification }, () => new Promise<void>((resolve, reject) => {
        const child = spawn(command, [...address, ...args], { env: { ...process.env, [isPg ? "PGPASSWORD" : "MYSQL_PWD"]: node.password ?? "" }, windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
        let said = "";
        child.stderr.on("data", part => { said = (said + part).slice(-4000); });
        child.on("error", reject);
        child.on("close", code => code == 0 ? resolve() : reject(new Error(said.trim() || `${command} ended with code ${code}`)));
        child.stdin.on("error", () => { /* it ended before it read everything, `close` tells why */ });
        if (input) createReadStream(input).on("error", error => { child.kill(); reject(error); }).pipe(child.stdin);
        else child.stdin.end();
    }));
}
