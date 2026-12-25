import { createServer, Server, Socket } from "net";
import { Client, ConnectConfig } from "ssh2";
import { Algorithms, withoutEmptyLists } from "@/model/interface/sshConfig";

export interface TunnelConfig extends Omit<ConnectConfig, "algorithms"> {
    algorithms?: Algorithms;
    /** address the ssh server connects to */
    dstHost?: string;
    dstPort: number;
    /** local listen address */
    localHost?: string;
    localPort?: number;
}

/**
 * Listen on a local port and forward every connection through one shared ssh session.
 * Listen and ssh failures are emitted as "error" on the returned server.
 */
export function createTunnel(config: TunnelConfig, onListening?: (server: Server) => void): Server {
    if (!config.host) throw new Error("host not set");
    if (!config.dstPort) throw new Error("dstPort not set");

    // ssh2 has a localPort too: the port its own connection leaves from. Ours must not reach it.
    const { dstHost, dstPort, localHost, localPort, ...login } = config;
    const sockets = new Set<Socket>();
    let session: Promise<Client> | null = null;

    const getSession = () => {
        if (session) return session;
        const client = new Client();
        const current: Promise<Client> = new Promise<Client>((resolve, reject) => {
            const lost = () => { if (session === current) session = null; };
            client.on("ready", () => resolve(client))
                .on("error", err => { lost(); reject(err); server.emit("error", err); })
                .on("close", () => { lost(); reject(new Error("ssh connection closed")); });
            client.connect({
                username: process.env.USER || process.env.USERNAME || "root",
                agent: process.env.SSH_AUTH_SOCK,
                ...login,
                algorithms: withoutEmptyLists(login.algorithms),
            });
        });
        return session = current;
    };

    const server = createServer(socket => {
        sockets.add(socket);
        // a dropped local client must not take the whole tunnel down
        socket.on("error", () => socket.destroy()).on("close", () => sockets.delete(socket));
        getSession().then(client => {
            client.forwardOut("127.0.0.1", 0, dstHost || "127.0.0.1", dstPort, (err, stream) => {
                if (err) {
                    socket.destroy();
                    server.emit("error", err);
                    return;
                }
                stream.on("error", () => socket.destroy());
                socket.on("close", () => stream.destroy());
                socket.pipe(stream).pipe(socket);
            });
        }).catch(() => socket.destroy()); // already emitted on the server
    });

    server.on("close", () => session?.then(client => client.end(), () => { }));
    const close = server.close.bind(server);
    server.close = (callback?: (err?: Error) => void) => {
        sockets.forEach(socket => socket.destroy());
        return close(callback);
    };

    server.listen(localPort ?? dstPort, localHost || "127.0.0.1", () => onListening?.(server));
    return server;
}
