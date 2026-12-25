import type { Client, ClientConfig } from "pg";
import { PostgreSqlConnection } from "./postgreSqlConnection";
const gaussdb = require("gaussdb-node");

/** GaussDB and openGauss sign in with their own sha256 handshake, which pg does not know. The rest is the protocol of PostgreSQL. */
export class GaussConnection extends PostgreSqlConnection {
    protected createClient(config: ClientConfig): Client { return new gaussdb.Client(config); }
}
