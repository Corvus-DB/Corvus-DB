import { test } from "node:test";
import { connect as tcp } from "net";
import { createServer } from "net";
import { createReadStream, createWriteStream, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { transfer } from "@/common/transfer";
import { ClientManager } from "@/service/ssh/clientManager";
import { assert, child, connect, labels, run } from "./helper";
import { createTunnel } from "@/service/tunnel/sshTunnel";

const ssh = { host: "127.0.0.1", port: 32022, username: "bob", password: "Passw0rd!", type: "password", algorithms: { cipher: [] as string[] } };
const freePort = () => new Promise<number>(r => { const s = createServer().listen(0, () => { const { port } = s.address() as any; s.close(() => r(port)); }); });

test("mysql through an ssh tunnel", async () => {
    const root = await connect({ dbType: "MySQL", host: "mysql", port: 3306, user: "root", password: "Passw0rd!", usingSSH: true, ssh: { ...ssh } });
    const shop = await child(root, "shop");
    assert.equal((await run("select 1 as one", shop)).content.data[0].one, "1");
});
test("a wrong ssh password is what the user reads", async () => {
    await assert.rejects(connect({ dbType: "MySQL", host: "mysql", port: 3306, user: "root", password: "Passw0rd!", usingSSH: true, ssh: { ...ssh, password: "nope" } }), /authentication/i);
});
test("one tunnel serves many connections, in turn and in parallel", async () => {
    const localPort = await freePort();
    const server = createTunnel({ ...ssh, dstHost: "redis", dstPort: 6379, localPort });
    const ping = () => new Promise<string>((resolve, reject) => {
        const s = tcp(localPort, "127.0.0.1", () => s.write("PING\r\n"));
        s.once("data", d => { resolve(d.toString()); s.destroy(); }).once("error", reject);
    });
    assert.equal(await ping(), "+PONG\r\n");
    assert.deepEqual(await Promise.all([ping(), ping(), ping()]), Array(3).fill("+PONG\r\n"));
    await new Promise(r => server.close(r));
});
test("tunnel reports bad credentials", async () => {
    const server = createTunnel({ ...ssh, password: "nope", agent: undefined, dstHost: "redis", dstPort: 6379, localPort: await freePort() }, s => tcp((s.address() as any).port, "127.0.0.1").on("error", () => { }));
    const err: any = await new Promise(r => server.once("error", r));
    assert.match(err.message, /authentication/i);
    server.close();
});
test("ssh file tree", async () => {
    const root = await connect({ dbType: "SSH", host: "127.0.0.1", port: 32022, ssh: { ...ssh } });
    assert.ok((await labels(root)).length > 3);
});
test("files are copied to and from the server", async () => {
    const { sftp } = await ClientManager.getSSH({ ...ssh, key: "copy", tunnelPort: 0 });
    const dir = mkdtempSync(join(tmpdir(), "corvusDB-")), sent = join(dir, "sent"), received = join(dir, "received");
    const content = Buffer.alloc(3_000_000, "0123456789");
    writeFileSync(sent, content);
    assert.equal(await transfer("up", content.length, createReadStream(sent), sftp.createWriteStream("copy.bin") as any), true);
    assert.equal(await transfer("down", content.length, sftp.createReadStream("copy.bin") as any, createWriteStream(received)), true);
    assert.ok(readFileSync(received).equals(content));
    assert.equal(await transfer("missing", 1, sftp.createReadStream("missing.bin") as any, createWriteStream(received)), false);
    await new Promise(r => sftp.unlink("copy.bin", r));
});
test("ftp file tree", async () => {
    const root: any = await connect({ dbType: "FTP", host: "127.0.0.1", port: 32021, user: "bob", password: "Passw0rd!", encoding: "utf8" });
    const client = await root.getClient();
    const call = (method: string, ...args: any[]) => new Promise<any>((ok, fail) => client[method](...args, (err: Error, value: any) => err ? fail(err) : ok(value)));
    await call("put", Buffer.from("hello"), "/ftp/bob/a.txt").catch(() => call("put", Buffer.from("hello"), "a.txt"));
    const file = (await call("list")).find((e: any) => e.name == "a.txt");
    assert.equal(file.size, 5);
    const stream = await call("get", "a.txt");
    let text = "";
    for await (const chunk of stream) text += chunk;
    assert.equal(text, "hello");
    assert.ok((await labels(root)).length > 0);
    await call("delete", "a.txt");
});
