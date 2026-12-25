import { execFile } from "child_process";

let command: Promise<[string, ...string[]]> | undefined;
const works = (file: string, ...args: string[]) => new Promise<boolean>(resolve => { execFile(file, [...args, "version"], { timeout: 10_000, windowsHide: true }, error => resolve(!error)); });

/** Compose is a part of docker, or a program of its own. */
export async function composeCommand(args: string[]): Promise<{ command: string, args: string[] }> {
    command ??= (async () => {
        if (await works("docker", "compose")) return ["docker", "compose"];
        if (await works("docker-compose")) return ["docker-compose"];
        command = undefined; // it may be installed later
        throw new Error("Docker Compose is not installed on this computer.");
    })();
    const [file, ...first] = await command;
    return { command: file, args: [...first, ...args] };
}
