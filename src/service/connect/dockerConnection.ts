import { existsSync } from "fs";
import { IncomingMessage, request as http, RequestOptions } from "http";
import { request as https } from "https";
import type { Duplex } from "stream";
import { StringDecoder } from "string_decoder";
import type { Node } from "@/model/interface/node";
import { composeCommand } from "../compose";
import { parseJson } from "./convert/lossless";
import { bytes, LiveTerminal, Resource, ResourceAction, ResourceConnection, ResourceContent } from "./resourceConnection";

const CONTAINERS = "Containers", COMPOSE = "Compose", IMAGES = "Images", VOLUMES = "Volumes", NETWORKS = "Networks";
const KIND = { [CONTAINERS]: "containers", [COMPOSE]: "projects", [IMAGES]: "images", [VOLUMES]: "volumes", [NETWORKS]: "networks" };
const PROJECT = "com.docker.compose.project";

interface Container { Id: string; Names?: string[]; Image: string; State: string; Status: string; Labels?: Record<string, string> }
const nameOf = ({ Id, Names }: Container) => Names?.[0]?.replace(/^\//, "") ?? Id.slice(0, 12);

/** https://docs.docker.com/reference/api/engine/ over the socket, a named pipe or tcp. */
export class DockerConnection extends ResourceConnection {
    private readonly target: string;
    /** As they were listed last. */
    private states = new Map<string, string>();

    constructor(node: Node) {
        super();
        this.target = (node.socketPath || "/var/run/docker.sock").replace(/^(unix|npipe):\/\//, "").replace(/^tcp:/, "http:");
    }

    protected open() { return this.call("GET", "/version"); }

    /** An answer whose body is still coming, or with `upgrade` the raw connection. */
    private async start(method: string, path: string, { body, timeout = 60_000, upgrade }: { body?: unknown, timeout?: number, upgrade?: boolean } = {}): Promise<{ response: IncomingMessage, socket?: Duplex, head?: Buffer }> {
        const answer = await new Promise<{ response: IncomingMessage, socket?: Duplex, head?: Buffer }>((resolve, reject) => {
            const content = body === undefined ? undefined : JSON.stringify(body), headers = { ...content && { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(content) }, ...upgrade && { Connection: "Upgrade", Upgrade: "tcp" } };
            const options: RequestOptions = { method, timeout }, done = (response: IncomingMessage) => resolve({ response });
            const request = /^https?:/.test(this.target) ? (this.target.startsWith("https") ? https : http)(new URL(path, this.target), { ...options, headers }, done)
                : http({ ...options, path, headers: { Host: "docker", ...headers }, socketPath: this.target }, done);
            request.on("upgrade", (response, socket, head) => resolve({ response, socket, head }));
            request.on("timeout", () => request.destroy(new Error("Docker did not answer in time.")));
            request.on("error", (error: NodeJS.ErrnoException) => reject(["ENOENT", "ECONNREFUSED"].includes(error.code) ? new Error(`Docker is not running at ${this.target}.`) : error));
            request.end(content);
        });
        if (answer.response.statusCode < 400) return answer;
        let message = (await read(answer.response)).toString();
        try { message = JSON.parse(message).message; } catch { /* plain text */ }
        throw new Error(message || `Docker answered ${answer.response.statusCode}.`);
    }
    private async call(method: string, path: string, body?: unknown): Promise<Buffer> { return read((await this.start(method, path, { body })).response); }
    private async json(path: string) { return parseJson((await this.call("GET", path)).toString()); }

    private async containers(project?: string): Promise<Container[]> {
        const all: Container[] = await this.json("/containers/json?all=true");
        this.states = new Map(all.map(({ Id, State }) => [Id, State]));
        return project == null ? all : all.filter(({ Labels }) => Labels?.[PROJECT] == project);
    }

    async list([group, project]: string[]): Promise<Resource[]> {
        const asResource = (container: Container): Resource => ({
            name: container.Id, label: nameOf(container), description: `${container.Image} ${container.Status}`, icon: container.State == "running" ? "vm-running" : container.State == "paused" ? "debug-pause" : "vm-outline", tooltip: container.Id,
        });
        switch (group) {
            case undefined: return Object.keys(KIND).map(name => ({ name, folder: true }));
            case CONTAINERS: return (await this.containers()).map(asResource);
            case COMPOSE: {
                if (project != null) return (await this.containers(project)).map(asResource);
                const projects = new Map<string, Container[]>();
                for (const container of await this.containers()) {
                    const name = container.Labels?.[PROJECT];
                    if (name) projects.set(name, [...projects.get(name) ?? [], container]);
                }
                return [...projects].sort(([a], [b]) => a.localeCompare(b)).map(([name, all]) => ({ name, folder: true, icon: "layers", description: `${all.filter(({ State }) => State == "running").length} of ${all.length} running` }));
            }
            case IMAGES: return (await this.json("/images/json")).map(({ Id, RepoTags, Size }): Resource =>
                ({ name: Id, label: RepoTags?.join(", ") || `<none> ${Id.replace("sha256:", "").slice(0, 12)}`, description: bytes(Size), icon: "package" }));
            case VOLUMES: return ((await this.json("/volumes")).Volumes ?? []).map(({ Name, Driver }): Resource => ({ name: Name, description: Driver, icon: "database" }));
            default: return (await this.json("/networks")).map(({ Id, Name, Driver }): Resource => ({ name: Id, label: Name, description: Driver, icon: "type-hierarchy" }));
        }
    }

    /** A container of a project is one like the others. */
    private at = ([group, id, inner]: string[]) => group == COMPOSE && inner != null ? [CONTAINERS, inner] : [group, id];
    private path([group, id]: string[]) { return `/${KIND[group]}/${encodeURIComponent(id)}`; }

    async read(path: string[]): Promise<ResourceContent> {
        const at = this.at(path);
        return { kind: "text", language: "json", text: JSON.stringify(await this.json(this.path(at) + (["containers", "images"].includes(KIND[at[0]]) ? "/json" : "")), null, 2) };
    }

    actions(path: string[]): ResourceAction[] {
        const at = this.at(path), [group, id] = at;
        if (group == null) return [];
        if (group == COMPOSE) return id == null ? [] : this.projectActions(id);
        if (id == null) return [
            ...group == CONTAINERS ? [{ label: "Live stats", icon: "pulse", run: () => this.stats("Docker stats") }] : [],
            ...group == IMAGES ? [{ label: "Pull image", icon: "cloud-download", inputs: [{ prompt: "Name of the image, like postgres:16. Only what needs no login" }], run: (name: string) => this.pull(name) }] : [],
            {
                label: "Remove unused", icon: "clear-all", confirm: { [CONTAINERS]: "Remove all stopped containers?", [IMAGES]: "Remove all untagged images that no container uses?", [VOLUMES]: "Remove all anonymous volumes that no container uses? Their data is lost.", [NETWORKS]: "Remove all networks that no container uses?" }[group],
                run: async () => {
                    const { SpaceReclaimed } = parseJson((await this.call("POST", `/${KIND[group]}/prune`)).toString());
                    return SpaceReclaimed == null ? "Done." : `${bytes(+SpaceReclaimed)} freed.`;
                },
            }];
        const post = (action: string) => async () => { await this.call("POST", `${this.path(at)}/${action}`); };
        const remove: ResourceAction = {
            label: "Remove", icon: "trash", confirm: group == VOLUMES ? "Remove this volume and its data?" : `Remove this ${KIND[group].slice(0, -1)}?`,
            run: async () => { await this.call("DELETE", this.path(at)); },
        };
        const inspect: ResourceAction = { label: "Inspect", icon: "json", run: () => this.read(at) };
        if (group == IMAGES) return [{
            label: "Run container", icon: "play", inputs: [
                { prompt: "Name of the container. Empty lets Docker choose", optional: true }, { prompt: "Ports, host:container, like 8080:80, 5432:5432", optional: true }, { prompt: "Environment, like USER=me PASSWORD=\"a b\"", optional: true },
                { prompt: "Volumes, volume or folder:path, like data:/var/lib/data", optional: true }, { prompt: "Command. Empty runs that of the image", optional: true }],
            run: (...inputs) => this.runImage(id, inputs),
        }, inspect, remove];
        if (group != CONTAINERS) return [inspect, remove];
        const state = this.states.get(id), running = state == null || state == "running";
        return [
            { label: "Follow logs", icon: "output", run: () => this.follow([id]) },
            { label: "Show logs", icon: "file", inputs: [{ prompt: "How many lines?", value: "1000" }], run: async lines => ({ kind: "text", text: demultiplex(await this.call("GET", `${this.path(at)}/logs?stdout=true&stderr=true&tail=${+lines || 1000}`)), language: "log" }) },
            ...running ? [{ label: "Open terminal", icon: "terminal", run: () => this.terminal(id) }, { label: "Live stats", icon: "pulse", run: () => this.stats("Docker stats", container => container.Id == id) }] : [],
            ...state == "running" ? [] : state == "paused" ? [] : [{ label: "Start", icon: "play", run: post("start") }],
            ...running ? [{ label: "Pause", icon: "debug-pause", run: post("pause") }] : state == "paused" ? [{ label: "Unpause", icon: "debug-continue", run: post("unpause") }] : [],
            ...running || state == "paused" ? [{ label: "Stop", icon: "debug-stop", run: post("stop") }] : [],
            { label: "Restart", icon: "debug-restart", run: post("restart") },
            inspect,
            { ...remove, confirm: "Remove this container? It is stopped first when it is running.", run: async () => { await this.call("DELETE", `${this.path(at)}?force=true`); } },
        ];
    }

    private projectActions(project: string): ResourceAction[] {
        const all = (action: string) => async () => { await Promise.all((await this.containers(project)).map(({ Id }) => this.call("POST", `/containers/${Id}/${action}`))); };
        return [
            { label: "Follow logs", icon: "output", run: async () => this.follow((await this.containers(project)).map(({ Id }) => Id), project) },
            { label: "Live stats", icon: "pulse", run: () => this.stats(`Stats of ${project}`, ({ Labels }) => Labels?.[PROJECT] == project) },
            { label: "Start", icon: "play", run: all("start") },
            { label: "Stop", icon: "debug-stop", run: all("stop") },
            { label: "Restart", icon: "debug-restart", run: all("restart") },
            {
                label: "Up", icon: "arrow-up", run: async () => {
                    const labels = (await this.containers(project)).map(({ Labels }) => Labels).find(each => each["com.docker.compose.project.config_files"]);
                    const files = labels?.["com.docker.compose.project.config_files"].split(",") ?? [], missing = files.find(file => !existsSync(file));
                    if (!files.length || missing) throw new Error(missing ? `${missing} is not on this computer.` : "It does not say which compose file it is from.");
                    const { command, args } = await composeCommand(["-p", project, ...files.flatMap(file => ["-f", file]), "up", "-d"]);
                    return { kind: "command", name: `Compose up ${project}`, command, args, cwd: existsSync(labels["com.docker.compose.project.working_dir"] ?? "") ? labels["com.docker.compose.project.working_dir"] : undefined, env: { DOCKER_HOST: this.host() } };
                },
            },
            {
                label: "Down", icon: "trash", confirm: `Remove the containers and networks of ${project}? Its volumes stay.`, run: async () => {
                    await Promise.all((await this.containers(project)).map(({ Id }) => this.call("DELETE", `/containers/${Id}?force=true`)));
                    const networks = (await this.json("/networks")).filter(({ Labels }) => Labels?.[PROJECT] == project);
                    await Promise.all(networks.map(({ Id }) => this.call("DELETE", `/networks/${Id}`)));
                },
            },
        ];
    }

    private host = () => /^http/.test(this.target) ? this.target.replace(/^https?/, "tcp") : `${this.target.startsWith("\\\\") || this.target.startsWith("//./") ? "npipe" : "unix"}://${this.target}`;

    /** Docker says what went wrong in the middle of an answer that looks fine. */
    private async pull(name: string): Promise<string> {
        const tagged = /@|:[^/]+$/.test(name.trim()) ? name.trim() : `${name.trim()}:latest`;
        const { response } = await this.start("POST", `/images/create?fromImage=${encodeURIComponent(tagged)}`, { timeout: 600_000 });
        const lines = (await read(response)).toString().split("\n").filter(Boolean).map(line => JSON.parse(line)), failed = lines.find(({ error }) => error);
        if (failed) throw new Error(failed.error);
        return lines.at(-1)?.status ?? "Done.";
    }

    private async runImage(id: string, [name, ports, environment, volumes, command]: string[]): Promise<string> {
        const { RepoTags } = await this.json(`/images/${encodeURIComponent(id)}/json`), bindings: Record<string, { HostIp: string, HostPort: string }[]> = {};
        for (const each of words(ports.replaceAll(",", " "))) {
            const [, HostIp = "", HostPort = "", port, protocol = "tcp"] = /^(?:(?:(\[[\da-f:]+\]|[\d.]+):)?(\d*):)?(\d+)(?:\/(\w+))?$/i.exec(each) ?? [];
            if (!port) throw new Error(`"${each}" is not a port. Write it as 8080:80.`);
            (bindings[`${port}/${protocol}`] ??= []).push({ HostIp: HostIp.replace(/[[\]]/g, ""), HostPort });
        }
        const Env = words(environment), wrong = Env.find(each => !/^[^=]+=/.test(each));
        if (wrong) throw new Error(`"${wrong}" has no value. Write it as NAME=value.`);
        const Cmd = words(command);
        const { Id } = parseJson((await this.call("POST", `/containers/create${name ? `?name=${encodeURIComponent(name)}` : ""}`, {
            Image: RepoTags?.[0] ?? id, Env, ...Cmd.length && { Cmd }, ExposedPorts: Object.fromEntries(Object.keys(bindings).map(port => [port, {}])), HostConfig: { PortBindings: bindings, Binds: words(volumes) },
        })).toString());
        try { await this.call("POST", `/containers/${Id}/start`); } catch (error) {
            await this.call("DELETE", `/containers/${Id}?force=true`).catch(() => { }); // like a port that is taken: nothing stays behind
            throw error;
        }
        return `Running ${nameOf({ Id, Names: [(await this.json(`/containers/${Id}/json`)).Name] } as Container)}.`;
    }

    private async follow(ids: string[], project?: string): Promise<ResourceContent> {
        const all = await Promise.all(ids.map(async id => { const { Name, Config } = await this.json(`/containers/${id}/json`); return { id, name: Name.replace(/^\//, ""), tty: Config.Tty as boolean }; }));
        const width = Math.max(0, ...all.map(({ name }) => name.length));
        return {
            kind: "live", name: `Logs of ${project ?? all[0]?.name}`, start: async ({ write, ended }) => {
                let open = all.length;
                const responses = await Promise.all(all.map(({ id }) => this.start("GET", `/containers/${id}/logs?stdout=true&stderr=true&follow=true&tail=${all.length > 1 ? 100 : 1000}`, { timeout: 0 })));
                for (const [i, { response }] of responses.entries()) {
                    const { name, tty } = all[i], color = 31 + (i + 1) % 6, decode = tty ? new StringDecoder() : new Demultiplexer();
                    let rest = "";
                    response.on("data", (chunk: Buffer) => {
                        const text = decode.write(chunk);
                        if (all.length == 1) return write(text.replace(/\r?\n/g, "\r\n"));
                        const lines = (rest + text).split(/\r?\n/);
                        rest = lines.pop();
                        if (lines.length) write(lines.map(line => `\x1b[${color}m${name.padEnd(width)}\x1b[0m ${line}\r\n`).join(""));
                    });
                    response.on("error", () => { }); // it was closed
                    response.on("close", () => { if (!--open) ended(); });
                }
                if (!open) ended();
                return { stop: () => responses.forEach(({ response }) => response.destroy()) };
            },
        };
    }

    private async terminal(id: string): Promise<ResourceContent> {
        const { Name } = await this.json(`/containers/${id}/json`);
        return {
            kind: "live", name: Name.replace(/^\//, ""), start: async ({ write, ended, columns, rows }) => {
                const shell = ["/bin/sh", "-c", "if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi"];
                const { Id } = parseJson((await this.call("POST", `/containers/${id}/exec`, { AttachStdin: true, AttachStdout: true, AttachStderr: true, Tty: true, Env: ["TERM=xterm-256color"], Cmd: shell })).toString());
                const { socket, head, response } = await this.start("POST", `/exec/${Id}/start`, { body: { Detach: false, Tty: true }, timeout: 0, upgrade: true });
                if (!socket) { response.destroy(); throw new Error("Docker did not open a terminal."); }
                const decoder = new StringDecoder(), resize = (w: number, h: number) => { this.call("POST", `/exec/${Id}/resize?w=${w}&h=${h}`).catch(() => { }); };
                if (head?.length) write(decoder.write(head));
                socket.on("data", (chunk: Buffer) => write(decoder.write(chunk))).on("close", ended).on("error", ended);
                resize(columns, rows);
                return { input: text => { socket.write(text); }, resize, stop: () => socket.destroy() };
            },
        };
    }

    /** Like `docker stats`. */
    private async stats(name: string, of: (container: Container) => boolean = () => true): Promise<ResourceContent> {
        return {
            kind: "live", name, start: async (terminal: LiveTerminal) => {
                let stopped = false;
                (async () => {
                    while (!stopped) {
                        const running = (await this.containers()).filter(container => container.State == "running" && of(container));
                        // each takes a second: it compares two moments
                        const rows = await Promise.all(running.map(async container => { try { return [nameOf(container), ...usageOf(await this.json(`/containers/${container.Id}/stats?stream=false`))]; } catch { return undefined; } }));
                        if (!stopped) terminal.write(`\x1b[?25l\x1b[H${table([["NAME", "CPU", "MEMORY", "OF", "NET IN", "NET OUT", "READ", "WRITTEN", "PROCESSES"], ...rows.filter(Boolean).sort(([a], [b]) => a.localeCompare(b))])}${running.length ? "" : "\r\nNothing is running.\x1b[K"}\x1b[J`);
                        if (!running.length) await new Promise(resolve => { setTimeout(resolve, 2000); });
                    }
                })().catch(error => { terminal.write(`\r\n${error.message}`); terminal.ended(); });
                return { stop: () => { stopped = true; } };
            },
        };
    }
}

async function read(response: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of response) chunks.push(chunk);
    return Buffer.concat(chunks);
}

/** Splits at spaces, except in quotes: `A=1 B="x y"`. */
export const words = (text = "") => (text.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).map(word => word.replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));

const table = (rows: string[][]) => {
    const widths = rows[0].map((_, i) => Math.max(...rows.map(row => row[i].length)));
    return rows.map(row => row.map((cell, i) => i ? cell.padStart(widths[i]) : cell.padEnd(widths[i])).join("   ") + "\x1b[K").join("\r\n");
};

/** Exported for the tests. */
export function usageOf({ cpu_stats: now, precpu_stats: before, memory_stats: memory, networks, blkio_stats: disk, pids_stats: pids }: any): string[] {
    const system = Number(now?.system_cpu_usage ?? 0) - Number(before?.system_cpu_usage ?? 0), used = Number(now?.cpu_usage?.total_usage ?? 0) - Number(before?.cpu_usage?.total_usage ?? 0);
    const cpus = now?.online_cpus || now?.cpu_usage?.percpu_usage?.length || 1, sum = (values: unknown[] = []) => values.reduce<number>((total, value) => total + Number(value ?? 0), 0);
    const io = (name: string) => bytes(sum((disk?.io_service_bytes_recursive ?? []).filter(({ op }) => op.toLowerCase() == name).map(({ value }) => value)));
    const cards: any[] = Object.values(networks ?? {});
    return [`${(system > 0 ? used / system * cpus * 100 : 0).toFixed(1)}%`, bytes(Math.max(0, Number(memory?.usage ?? 0) - Number(memory?.stats?.inactive_file ?? memory?.stats?.total_inactive_file ?? 0))), bytes(Number(memory?.limit ?? 0)),
        bytes(sum(cards.map(card => card.rx_bytes))), bytes(sum(cards.map(card => card.tx_bytes))), io("read"), io("write"), String(pids?.current ?? "")];
}

/** Without a tty every piece of output has a header of 8 bytes: the stream, three zeros and the length. The pieces do not end where a chunk does. */
export class Demultiplexer {
    private rest = Buffer.alloc(0);
    private left = 0;
    private readonly decoders = [new StringDecoder(), new StringDecoder(), new StringDecoder()];
    private stream = 1;
    write(chunk: Buffer): string {
        let data = Buffer.concat([this.rest, chunk]), text = "";
        for (;;) {
            if (this.left) {
                const part = data.subarray(0, this.left);
                text += this.decoders[this.stream].write(part);
                this.left -= part.length;
                data = data.subarray(part.length);
            }
            if (this.left || data.length < 8) break;
            this.stream = Math.min(data[0], 2);
            this.left = data.readUInt32BE(4);
            data = data.subarray(8);
        }
        this.rest = Buffer.from(data);
        return text;
    }
}

/** All of it at once. What has no headers is from a tty. */
export function demultiplex(data: Buffer): string {
    const parts: Buffer[] = [];
    for (let at = 0; at < data.length;) {
        if (data[at] > 2 || data.length - at < 8 || data.readUIntBE(at + 1, 3)) return data.toString();
        const length = data.readUInt32BE(at + 4);
        parts.push(data.subarray(at + 8, at + 8 + length));
        at += 8 + length;
    }
    return Buffer.concat(parts).toString();
}
