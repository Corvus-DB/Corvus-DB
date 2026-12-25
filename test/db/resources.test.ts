import { assert, connect, ConnectionManager, mock } from "./helper"; // first, it loads the extension
import { connect as dial, createServer } from "node:net";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { composeCommand } from "@/service/compose";
import type { ResourceConnection, ResourceContent } from "@/service/connect/resourceConnection";
import { ConnectionOption, DatabaseType as T, newConnection } from "@/shared/servers";

const dir = mkdtempSync(join(tmpdir(), "corvusDB-"));
const reachable = (port: number) => new Promise<boolean>(resolve => {
    const socket = dial(port, "127.0.0.1", () => { socket.destroy(); resolve(true); }).on("error", () => resolve(false));
});

/** Opens the connection the way the tree does and gives the driver short names for what the tree and its menus call. */
async function open(type: T, option: Partial<ConnectionOption>) {
    const node = await connect({ ...newConnection(type), ...option, name: `test-${type}` });
    assert.doesNotMatch((await node.getChildren()).map(child => child.label).join(), /error/i);
    const driver = await ConnectionManager.getConnection(node) as ResourceConnection;
    return {
        node, driver,
        names: async (...path: string[]) => (await driver.list(path)).map(({ label, name }) => label ?? name),
        read: (...path: string[]) => driver.read(path),
        act: (path: string[], label: string, ...inputs: string[]) => {
            const action = driver.actions(path).find(action => action.label == label);
            assert.ok(action, `${label} not in ${driver.actions(path).map(({ label }) => label)}`);
            return action.run(...inputs);
        },
    };
}
const text = (content: ResourceContent | string | void) => typeof content == "object" && content.kind == "text" ? content.text : content;
const rows = (content: ResourceContent | string | void) => { assert.ok(typeof content == "object" && content.kind == "rows"); return content.rows; };

function server(type: T, port: number, option: Partial<ConnectionOption>, body: (t: TestContext, opened: Awaited<ReturnType<typeof open>>) => Promise<void>) {
    test(type, { timeout: 90_000 }, async t => {
        if (process.env.ENGINE && !process.env.ENGINE.split(",").includes(type)) return t.skip();
        if (!await reachable(port)) return t.skip("not running, see docker-compose.yml");
        await body(t, await open(type, { host: "127.0.0.1", port, ...option }));
    });
}

server(T.ETCD, 32379, {}, async (t, { names, read, act }) => {
    await act([], "Put key", "/app/ü", "{\"a\":1}");
    await act([], "Put key", "/app/sub/x", "");
    await act([], "Put key", "plain", "text");
    assert.deepEqual(await names(), ["/", "plain"]);
    assert.deepEqual(await names("/", "app/"), ["sub/", "ü"]);
    assert.equal(text(await read("/", "app/", "ü")), "{\n  \"a\": 1\n}");
    await act(["/", "app/", "ü"], "Set value", "changed");
    assert.equal(text(await read("/", "app/", "ü")), "changed");
    assert.equal(rows(await act([], "Show members")).length, 1);
    assert.equal(await act(["/", "app/"], "Delete all keys below"), "2 keys deleted.");
    await act(["plain"], "Delete");
    assert.deepEqual(await names(), []);
    await assert.rejects(read("plain"), /gone/);
    await t.test("with authentication", async () => {
        const call = (path: string, body: object, token?: string) => fetch(`http://127.0.0.1:32379/v3/auth/${path}`, { method: "POST", body: JSON.stringify(body), headers: token ? { Authorization: token } : {} }).then(r => r.json()) as any;
        await call("user/add", { name: "root", password: "Passw0rd!" });
        await call("user/grant", { user: "root", role: "root" });
        await call("enable", {});
        try {
            await assert.rejects(open(T.ETCD, { host: "127.0.0.1", port: 32379, user: "root", password: "wrong" }), /authentication failed/);
            const { act, names } = await open(T.ETCD, { host: "127.0.0.1", port: 32379, user: "root", password: "Passw0rd!" });
            await act([], "Put key", "secret", "1");
            assert.deepEqual(await names(), ["secret"]);
            await act(["secret"], "Delete");
        } finally {
            await call("disable", {}, (await call("authenticate", { name: "root", password: "Passw0rd!" })).token);
        }
    });
});

server(T.ZOOKEEPER, 32181, {}, async (_, { names, read, act }) => {
    if ((await names()).includes("app")) await act(["app"], "Delete");
    await act([], "Create node", "/app/deep/leaf", "ü");
    assert.deepEqual((await names()).sort(), ["app", "zookeeper"]);
    assert.deepEqual(await names("app", "deep"), ["leaf"]);
    assert.equal(text(await read("app", "deep", "leaf")), "ü");
    await act(["app", "deep"], "Set value", "folders have values too");
    assert.equal(text(await act(["app", "deep"], "Show value")), "folders have values too");
    await assert.rejects(act([], "Create node", "/app", ""), /EXISTS/);
    await act(["app"], "Delete");
    assert.deepEqual(await names(), ["zookeeper"]);
});

server(T.KAFKA, 39092, { host: "127.0.0.1:39092" }, async (_, { names, read, act }) => {
    const topic = `t-${Date.now()}`, at = ["Topics", topic];
    await act(["Topics"], "Create topic", topic, "2", "1");
    assert.ok((await names("Topics")).includes(topic));
    assert.deepEqual(rows(await read(...at)), []);
    for (let i = 0; i < 5; i++) assert.match(await act(at, "Produce message", i % 2 ? "" : `k${i}`, `ü ${i}`) as string, /Written to partition/);
    const all = rows(await read(...at));
    assert.deepEqual(all.map(({ value }) => value).sort(), [0, 1, 2, 3, 4].map(i => `ü ${i}`));
    assert.ok(all.some(({ key }) => key === null) && all.some(({ key }) => key == "k0"));
    assert.equal(rows(await act(at, "Show latest messages", "2")).length, 2);
    assert.ok(rows(await act(at, "Show first messages", "1")).length == 1);
    assert.equal(rows(await act(at, "Show partitions")).length, 2);
    assert.ok(rows(await act(at, "Show settings")).some(({ name }) => name == "retention.ms"));
    assert.deepEqual((await names("Consumer groups")).filter(name => name.startsWith("corvusDB-")), [], "leaves no groups behind");
    assert.ok(rows(await read("Brokers", "1")).length > 10);
    await act(at, "Delete");
    await sleep(500);
    assert.ok(!(await names("Topics")).includes(topic));
});

server(T.RABBITMQ, 35673, { user: "bob", password: "Passw0rd!" }, async (_, { names, read, act }) => {
    const queue = ["/", "Queues", "jobs/ü"], exchange = ["/", "Exchanges", "news"];
    assert.deepEqual(await names(), ["/"]);
    await act(["/", "Queues"], "Create queue", queue[2]);
    await act(["/", "Exchanges"], "Create exchange", "news", "fanout");
    await act(queue, "Bind to exchange", "news", "");
    assert.equal(await act(queue, "Publish message", "first ü"), "Message published.");
    assert.equal(await act(exchange, "Publish message", "", "second"), "Message published.");
    assert.deepEqual(rows(await act(queue, "Get messages", "10")).map(({ payload }) => payload), ["first ü", "second"]);
    assert.ok(rows(await act(queue, "Show bindings")).some(({ source }) => source == "news"));
    assert.equal(rows(await act(exchange, "Show bindings")).length, 1);
    assert.match(text(await read(...queue)) as string, /"name": "jobs\/ü"/);
    await act(queue, "Purge");
    assert.deepEqual(rows(await act(queue, "Get messages", "10")), []);
    await act(queue, "Delete");
    assert.equal(await act(exchange, "Publish message", "", "x"), "The message was not routed to any queue.");
    await act(exchange, "Delete");
    assert.ok(!(await names("/", "Exchanges")).includes("news"));
    assert.deepEqual(await names("/", "Connections"), []);
    await assert.rejects(open(T.RABBITMQ, { host: "127.0.0.1", port: 35673, user: "bob", password: "wrong" }), /not.authori[sz]ed|login failed/i);
});

server(T.LOKI, 33100, {}, async (_, { names, read, act, driver }) => {
    const line = `line ü ${Date.now()}`;
    await fetch("http://127.0.0.1:33100/loki/api/v1/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ streams: [{ stream: { job: "test" }, values: [[`${Date.now()}000000`, line]] }] }) });
    for (let i = 0; i < 20 && !(await names()).includes("job"); i++) await sleep(500);
    assert.ok((await names()).includes("job"));
    assert.deepEqual(await names("job"), ["test"]);
    assert.equal(rows(await read("job", "test"))[0].line, line);
    await act(["job", "test"], "Push line", "pushed");
    assert.ok(rows(await act([], "Run LogQL query", "{job=\"test\"} |= \"pushed\"", "1")).length >= 1);
    assert.ok(Number(rows(await act([], "Run LogQL query", "sum(count_over_time({job=\"test\"}[1h]))", "1")).at(-1).value) >= 1);
    await assert.rejects(new Promise((resolve, reject) => driver.query("{oops", (error: Error) => error ? reject(error) : resolve(null))), /parse error|syntax/);
});

for (const [type, port, option, root] of [
    [T.S3, 37070, { options: { region: "us-east-1", endpoint: "http://127.0.0.1:37070", accessKeyId: "bob", secretAccessKey: "Passw0rd!" } }, ["files"]],
    [T.WEBDAV, 36065, { user: "bob", password: "Passw0rd!", options: { url: "http://127.0.0.1:36065" } }, []],
] as [T, number, Partial<ConnectionOption>, string[]][]) server(type, port, option, async (_, { names, read, act }) => {
    const folder = [...root, "a ü/"], file = [...folder, "hello.txt"], path = join(dir, "hello.txt"), saved = join(dir, `${type}.txt`);
    writeFileSync(path, "hello ü");
    if (type == T.S3) await act([], "Create bucket", "files");
    await act(root, "New folder", "a ü");
    await act(folder, "Upload file", path);
    await act(folder, "New folder", "sub");
    assert.deepEqual(await names(...root), ["a ü/"]);
    assert.deepEqual(await names(...folder), ["sub/", "hello.txt"]);
    const content = await read(...file);
    assert.ok(content.kind == "file" && content.name == "hello.txt" && Buffer.from(content.data).toString() == "hello ü");
    await act(file, "Download", saved);
    assert.equal(readFileSync(saved, "utf8"), "hello ü");
    if (type == T.S3) {
        assert.match(await act(file, "Copy temporary link", "1") as string, /in the clipboard/);
        assert.equal(await (await fetch(await (mock as any).env.clipboard.readText())).text(), "hello ü");
        for (const hours of ["0", "x", "200"]) await assert.rejects(act(file, "Copy temporary link", hours) as Promise<unknown>, /up to 168/);
    }
    await act(file, "Delete");
    assert.deepEqual(await names(...folder), ["sub/"]);
    await act(folder, type == T.S3 ? "Delete folder" : "Delete");
    assert.deepEqual(await names(...root), []);
    if (type == T.S3) {
        await act(root, "Delete bucket");
        await assert.rejects(open(type, { options: { ...option.options, secretAccessKey: "wrong" } }), /signature/i);
    } else await assert.rejects(open(type, { ...option, password: "wrong" }), /401|unauthorized/i);
});

test(T.DOCKER, async t => {
    const socketPath = process.env.DOCKER_HOST ?? `unix://${process.env.HOME}/.colima/corvusdb-test/docker.sock`;
    const opened = await open(T.DOCKER, { socketPath }).catch(error => { assert.match(error.message, /not running/); return null; });
    if (!opened) return t.skip("no docker at " + socketPath);
    const { names, read, act, driver } = opened;
    assert.deepEqual(await names(), ["Containers", "Compose", "Images", "Volumes", "Networks"]);
    assert.ok((await names("Networks")).includes("bridge"));
    assert.ok((await names("Images")).length && (await names("Volumes")).length >= 0);
    const redis = (await driver.list(["Containers"])).find(({ label }) => label == "corvusdb-test-redis-1");
    if (!redis) return t.skip("the redis test container does not exist");
    const at = ["Containers", redis.name], state = async () => (await driver.list(["Containers"])).find(({ name }) => name == redis.name).description;
    assert.match(text(await read(...at)) as string, /"Name": "\/corvusdb-test-redis-1"/);
    await act(at, "Restart");
    assert.match(await state(), /Up/);
    assert.match(text(await act(at, "Show logs", "5")) as string, /Ready to accept connections/);
    await act(at, "Stop");
    assert.match(await state(), /Exited/);
    await act(at, "Start");
    assert.match(await state(), /Up/);
    await assert.rejects(read("Containers", "nope"), /No such container/);
});

/** What a terminal shows, and typing into it. */
async function live(content: ResourceContent | string | void) {
    assert.ok(typeof content == "object" && content.kind == "live");
    let shown = "", over = false;
    const session = await content.start({ write: text => { shown += text; }, ended: () => { over = true; }, columns: 100, rows: 30 });
    const see = async (what: RegExp) => { for (let i = 0; i < 400; i++, await sleep(25)) { const found = what.exec(shown); if (found) return found; } throw new Error(`no ${what} in ${JSON.stringify(shown)}`); };
    const end = async () => { for (let i = 0; i < 400 && !over; i++) await sleep(25); assert.ok(over, "it did not end"); };
    return { session, see, end, clear: () => { shown = ""; } };
}

test("Docker: images, terminals, logs and compose", { timeout: 100_000 }, async t => {
    const socketPath = process.env.DOCKER_HOST ?? `unix://${process.env.HOME}/.colima/corvusdb-test/docker.sock`;
    const opened = await open(T.DOCKER, { socketPath }).catch(() => null);
    if (!opened) return t.skip("no docker at " + socketPath);
    const { act, driver, names } = opened, find = async (group: string[], label: RegExp) => (await driver.list(group)).find(each => label.test(each.label ?? each.name));
    const labels = (path: string[]) => driver.actions(path).map(({ label }) => label);
    if (!await find(["Images"], /^alpine:latest/)) await act(["Images"], "Pull image", "alpine");
    await assert.rejects(act(["Images"], "Pull image", "corvusdb/not-there") as Promise<unknown>, /denied|not exist|not found/);
    const image = ["Images", (await find(["Images"], /^alpine:latest/))!.name], old = await find(["Containers"], /^corvusdb-run$/);
    if (old) await act(["Containers", old.name], "Remove");

    await assert.rejects(act(image, "Run container", "corvusdb-run", "http", "", "", "") as Promise<unknown>, /not a port/);
    await assert.rejects(act(image, "Run container", "corvusdb-run", "", "NOPE", "", "") as Promise<unknown>, /NAME=value/);
    await assert.rejects(act(image, "Run container", "corvusdb-run", "127.0.0.1:36379:80", "", "", "sleep 5") as Promise<unknown>, /port/, "that of redis");
    assert.equal(await find(["Containers"], /^corvusdb-run$/), undefined, "nothing stays behind");
    assert.equal(await act(image, "Run container", "corvusdb-run", "127.0.0.1:38099:80, 81", "GREETING=\"hello ü\" B=2", "", "sh -c 'i=0; while true; do i=$((i+1)); echo \"$GREETING $i\"; echo oops >&2; sleep 0.2; done'"), "Running corvusdb-run.");
    const at = ["Containers", (await find(["Containers"], /^corvusdb-run$/))!.name], { NetworkSettings: { Ports } } = JSON.parse(text(await driver.read!(at)) as string);
    assert.equal(Ports["80/tcp"][0].HostPort, "38099"); assert.ok(+Ports["81/tcp"][0].HostPort > 0);

    const logs = await live(await act(at, "Follow logs"));
    const [, first] = await logs.see(/hello ü (\d+)\r\n/); await logs.see(/oops\r\n/); await logs.see(new RegExp(`hello ü ${+first + 5}\r\n`));
    logs.session.stop();

    const shell = await live(await act(at, "Open terminal"));
    shell.session.input!("echo $GREETING-$((40+2)); stty size\r"); await shell.see(/hello ü-42/); await shell.see(/30 100/);
    shell.session.resize!(80, 20); await sleep(200); shell.session.input!("stty size\r"); await shell.see(/20 80/);
    shell.session.input!("exit\r"); await shell.end();

    const stats = await live(await act(at, "Live stats"));
    await stats.see(/NAME +CPU +MEMORY[^]*corvusdb-run +[\d.]+% +[\d.]+ [KM]B/); stats.clear(); await stats.see(/corvusdb-run/); // and again
    stats.session.stop();

    assert.ok(labels(at).includes("Pause") && !labels(at).includes("Start"));
    await act(at, "Pause"); assert.match((await find(["Containers"], /^corvusdb-run$/))!.description!, /Paused/);
    assert.ok(labels(at).includes("Unpause") && !labels(at).includes("Open terminal"));
    await act(at, "Unpause"); assert.doesNotMatch((await find(["Containers"], /^corvusdb-run$/))!.description!, /Paused/);
    const last = await live(await act(at, "Follow logs"));
    await act(at, "Remove"); await last.end();

    // from the menu of the tree
    const choose = async (what: RegExp, path: RegExp[]) => {
        let node = opened.node;
        for (const label of path) node = (await node.getChildren()).find(each => label.test(each.label))!;
        mock.answers.quickPick = items => items.find((item: any) => what.test(item.label));
        await (node as any).showActions();
        mock.answers.quickPick = undefined;
    };
    await choose(/Follow logs/, [/^Containers/, /^corvusdb-test-redis-1$/]);
    const { pty } = mock.terminals.at(-1); let printed = "";
    pty.onDidWrite((written: string) => { printed += written; });
    pty.open(undefined); for (let i = 0; i < 100 && !/Ready to accept connections/.test(printed); i++) await sleep(25);
    assert.match(printed, /Ready to accept connections[^\n]*\r\n/); pty.close();

    // compose: started by its own program, seen through ours
    const folder = join(dir, "it's a project"), file = join(folder, "compose.yml"), project = "corvusdbtest";
    mkdirSync(folder); writeFileSync(file, `name: ${project}\nservices:\n  one: { image: alpine, stop_grace_period: 0s, command: "sh -c 'while true; do echo from one; sleep 1; done'" }\n  two: { image: alpine, stop_grace_period: 0s, command: "sh -c 'while true; do echo from two; sleep 1; done'" }\n`);
    const compose = async (...args: string[]) => { const run = await composeCommand(["-f", file, ...args]); execFileSync(run.command, run.args, { env: { ...process.env, DOCKER_HOST: socketPath }, stdio: "ignore" }); };
    await compose("up", "-d");
    const group = ["Compose", project], shown = async () => (await find(["Compose"], /^corvusdbtest$/))?.description;
    assert.equal(await shown(), "2 of 2 running"); assert.equal((await names(...group)).length, 2);
    const both = await live(await act(group, "Follow logs"));
    await both.see(/corvusdbtest-one-1\x1b\[0m from one\r\n/); await both.see(/corvusdbtest-two-1\x1b\[0m from two\r\n/); both.session.stop();
    await act(group, "Stop"); assert.equal(await shown(), "0 of 2 running");
    await act(group, "Start"); assert.equal(await shown(), "2 of 2 running");
    await choose(/\) Up$/, [/^Compose$/, /^corvusdbtest$/]);
    assert.deepEqual([mock.ran.at(-1).name, mock.ran.at(-1).execution.options.cwd], ["Compose up corvusdbtest", folder]);
    const up = await act(group, "Up");
    assert.ok(typeof up == "object" && up.kind == "command");
    execFileSync(up.command, up.args, { cwd: up.cwd, env: { ...process.env, ...up.env }, stdio: "ignore" });
    await act([...group, (await driver.list(group))[0].name], "Restart");
    await act(group, "Down"); assert.equal(await shown(), undefined);
    assert.ok(!(await names("Networks")).some(name => name.startsWith(project)));
});

test(T.RDP, async () => {
    const listener = createServer().listen(0, "127.0.0.1");
    await new Promise(resolve => listener.once("listening", resolve));
    const { port } = listener.address() as { port: number };
    const opened: string[] = [];
    (mock as any).env.openExternal = async (uri: { fsPath: string }) => { opened.push(uri.fsPath); return true; };
    const { names, driver } = await open(T.RDP, { host: "127.0.0.1", port, user: "bob\r\nprompt for credentials:i:0" });
    await driver.read(await names());
    assert.equal(readFileSync(opened[0], "utf8"), `full address:s:127.0.0.1:${port}\r\nusername:s:bobprompt for credentials:i:0\r\nprompt for credentials:i:1\r\nadministrative session:i:0\r\n`);
    listener.close();
    await assert.rejects(open(T.RDP, { host: "127.0.0.1", port }), /ECONNREFUSED/);
});
