/**
 * Every kind of server the extension can talk to. The connect form, the tree
 * and the driver registry are all derived from this list. No vscode or node
 * imports here: it is bundled into the webview as well.
 */
import type { Environment } from "./policy";

export enum DatabaseType {
    MYSQL = "MySQL", MARIADB = "MariaDB", TIDB = "TiDB", SINGLESTORE = "SingleStore", DORIS = "Doris",
    PG = "PostgreSQL", COCKROACH = "CockroachDB", REDSHIFT = "Redshift", GAUSS = "GaussDB", KINGBASE = "Kingbase",
    MSSQL = "SqlServer", AZURE_SQL = "AzureSQL", ORACLE = "Oracle", DB2 = "DB2", DAMENG = "Dameng",
    SQLITE = "SQLite", LIBSQL = "libSQL", D1 = "CloudflareD1", DUCKDB = "DuckDB",
    CLICKHOUSE = "ClickHouse", SNOWFLAKE = "Snowflake", BIGQUERY = "BigQuery", DATABRICKS = "Databricks", ATHENA = "Athena",
    TRINO = "Trino", PRESTO = "Presto", HIVE = "Hive", TDENGINE = "TDengine", EXASOL = "Exasol", JDBC = "JDBC",
    CASSANDRA = "Cassandra", NEO4J = "Neo4j", MONGO_DB = "MongoDB", REDIS = "Redis", ES = "ElasticSearch",
    ETCD = "etcd", ZOOKEEPER = "ZooKeeper", KAFKA = "Kafka", RABBITMQ = "RabbitMQ", LOKI = "Loki",
    SSH = "SSH", FTP = "FTP", S3 = "S3", WEBDAV = "WebDAV", DOCKER = "Docker", RDP = "RDP",
}

/** Servers of one family share a wire protocol and sql dialect. */
export type Family = "mysql" | "postgres" | "mssql" | "sqlite" | "other";

export type Category = "Relational" | "Embedded" | "Analytics" | "NoSQL" | "Messaging" | "Files & servers";

/**
 * How a connection unfolds in the tree. `tables`: connection > tables,
 * `schemas`: connection > schema > tables, `catalogs`: connection > database >
 * schema > tables, `resources`: whatever the ResourceDriver lists.
 */
export type TreeShape = "tables" | "schemas" | "catalogs" | "resources" | "custom";

export type ConnectionValue = string | number | boolean | null | undefined;

export interface SshOption {
    host: string; port: number; username: string; type: "password" | "privateKey" | "native";
    password?: string; privateKeyPath?: string; passphrase?: string; watingTime?: number;
    algorithms: { cipher: string[] };
}

/** What the connect form edits and what is stored for a connection. */
export interface ConnectionOption {
    dbType: DatabaseType;
    key?: string | null; name?: string; global: boolean; isGlobal?: boolean;
    host?: string; port?: number | null; user?: string | null; password?: string | null; database?: string | null;
    usingSSH: boolean; useSSL: boolean; ssh: SshOption;
    environment?: Environment | null; readOnly?: boolean; group?: string | null;
    /** Settings only one kind of server needs, see the `options.*` fields. */
    options: Record<string, ConnectionValue>;
    [legacy: string]: unknown;
}

export interface Field {
    /** Path inside ConnectionOption: "host", "ssh.port", "options.token". */
    key: string;
    label: string;
    type?: "text" | "number" | "password" | "switch" | "select" | "file";
    placeholder?: string;
    hint?: string;
    required?: boolean;
    wide?: boolean;
    options?: readonly { value: string; label: string }[];
    visible?: (option: ConnectionOption) => boolean;
}

export interface Server {
    type: DatabaseType;
    label: string;
    category: Category;
    family: Family;
    tree: TreeShape;
    /** Identifier quotes. */
    quote: "`" | "\"" | "[" | "";
    fields: readonly Field[];
    defaults: Partial<ConnectionOption>;
    ssh: boolean;
    ssl: boolean;
}

const HOST: Field = { key: "host", label: "Host", required: true, placeholder: "127.0.0.1" };
const PORT: Field = { key: "port", label: "Port", type: "number", required: true };
const USER: Field = { key: "user", label: "Username", placeholder: "Username" };
const PASSWORD: Field = { key: "password", label: "Password", type: "password", placeholder: "Password" };
const DATABASE: Field = { key: "database", label: "Database", placeholder: "Connect to this database" };
const INCLUDE: Field = { key: "includeDatabases", label: "Show databases", placeholder: "app*, !*_test", hint: "Only shows these. * stands for anything, ! leaves out" };
const CONNECT_TIMEOUT: Field = { key: "connectTimeout", label: "Connect timeout (ms)", type: "number", placeholder: "5000" };
const REQUEST_TIMEOUT: Field = { key: "requestTimeout", label: "Request timeout (ms)", type: "number", placeholder: "10000" };
const URL: Field = { key: "options.url", label: "URL", required: true, wide: true };
const TOKEN: Field = { key: "options.token", label: "Access token", type: "password", required: true, wide: true };
const REGION: Field = { key: "options.region", label: "Region", required: true, placeholder: "us-east-1" };
const AWS: readonly Field[] = [
    { key: "options.accessKeyId", label: "Access key id", hint: "Leave empty to use the AWS profile below" },
    { key: "options.secretAccessKey", label: "Secret access key", type: "password" },
    { key: "options.sessionToken", label: "Session token", type: "password" },
    { key: "options.profile", label: "AWS profile", placeholder: "default" },
];
const HTTPS: Field = { key: "options.https", label: "HTTPS", type: "switch" };

const NETWORK = [HOST, PORT, { ...USER, required: true }, PASSWORD, DATABASE, INCLUDE, CONNECT_TIMEOUT, REQUEST_TIMEOUT];
const HTTP_SQL = [HOST, PORT, USER, PASSWORD, HTTPS, DATABASE, REQUEST_TIMEOUT];
const JAR: Field = {
    key: "options.driverPath", label: "JDBC driver jar", type: "file", required: true, wide: true,
    hint: "Runs through your local Java (11 or newer). Separate several jars with a comma.",
};

export const SSH_FIELDS: readonly Field[] = [
    { key: "ssh.host", label: "SSH host", required: true },
    { key: "ssh.port", label: "SSH port", type: "number", required: true },
    { key: "ssh.username", label: "SSH username", required: true },
    {
        key: "ssh.algorithms.cipher.0", label: "Cipher", type: "select",
        options: [{ value: "", label: "Default" }, ...["aes128-cbc", "aes192-cbc", "aes256-cbc", "3des-cbc", "aes128-ctr", "aes192-ctr", "aes256-ctr"].map(value => ({ value, label: value }))],
    },
    {
        key: "ssh.type", label: "Authentication", type: "select",
        options: [{ value: "password", label: "Password" }, { value: "privateKey", label: "Private key" }, { value: "native", label: "Native ssh command" }],
    },
    { key: "ssh.password", label: "SSH password", type: "password", required: true, visible: o => o.ssh.type == "password" },
    { key: "ssh.privateKeyPath", label: "Private key", type: "file", visible: o => o.ssh.type != "password" },
    { key: "ssh.passphrase", label: "Passphrase", type: "password", visible: o => o.ssh.type != "password" },
    { key: "ssh.watingTime", label: "Wait for tunnel (ms)", type: "number", visible: o => o.ssh.type == "native" },
];

export const SSL_FIELDS: readonly Field[] = [
    { key: "caPath", label: "CA certificate", type: "file" },
    { key: "clientCertPath", label: "Client certificate", type: "file" },
    { key: "clientKeyPath", label: "Client key", type: "file" },
];

type Spec = Omit<Server, "ssh" | "ssl"> & Partial<Pick<Server, "ssh" | "ssl">>;
const T = DatabaseType;

const mysql = (type: DatabaseType, label: string, port = 3306, category: Category = "Relational"): Spec => ({
    type, label, category, family: "mysql", tree: "schemas", quote: "`", ssl: true,
    fields: [...NETWORK, { key: "timezone", label: "Timezone", placeholder: "+HH:MM" }], defaults: { port, user: "root", timezone: "+00:00" },
});
const postgres = (type: DatabaseType, label: string, port: number, defaults: Partial<ConnectionOption>, category: Category = "Relational"): Spec => ({
    type, label, category, family: "postgres", tree: "catalogs", quote: "\"", ssl: true, fields: NETWORK, defaults: { port, ...defaults },
});
const jdbc = (type: DatabaseType, label: string, fields: Field[], defaults: Partial<ConnectionOption>, category: Category = "Relational"): Spec => ({
    type, label, category, family: "other", tree: "schemas", quote: "\"", fields: [...fields, JAR], defaults,
});

const SPECS: Spec[] = [
    mysql(T.MYSQL, "MySQL"),
    mysql(T.MARIADB, "MariaDB"),
    postgres(T.PG, "PostgreSQL", 5432, { user: "postgres", database: "postgres" }),
    {
        type: T.MSSQL, label: "SQL Server", category: "Relational", family: "mssql", tree: "catalogs", quote: "[",
        defaults: { port: 1433, user: "sa", database: "master", encrypt: true, authType: "default" },
        fields: [HOST, { ...PORT, required: false }, { key: "instanceName", label: "Instance name", hint: "The port is ignored when this is set" },
            {
                key: "authType", label: "Authentication", type: "select",
                options: [{ value: "default", label: "SQL Server login" }, { value: "ntlm", label: "Windows (NTLM)" }],
            },
            { key: "domain", label: "Domain", required: true, visible: o => o.authType == "ntlm" },
            { ...USER, required: true }, PASSWORD, DATABASE, INCLUDE, { key: "encrypt", label: "Encrypt", type: "switch" }, CONNECT_TIMEOUT, REQUEST_TIMEOUT],
    },
    {
        type: T.AZURE_SQL, label: "Azure SQL", category: "Relational", family: "mssql", tree: "catalogs", quote: "[",
        defaults: { port: 1433, encrypt: true, authType: "default", database: "master" },
        fields: [{ ...HOST, placeholder: "server.database.windows.net" }, PORT, {
            key: "authType", label: "Authentication", type: "select",
            options: [{ value: "default", label: "SQL login" }, { value: "azure-active-directory-access-token", label: "Entra ID access token" },
                { value: "azure-active-directory-service-principal-secret", label: "Entra ID service principal" }],
        },
            { ...USER, required: true, visible: o => o.authType == "default" }, { ...PASSWORD, visible: o => o.authType == "default" },
            { ...TOKEN, visible: o => o.authType == "azure-active-directory-access-token", hint: "az account get-access-token --resource https://database.windows.net" },
            ...["tenantId", "clientId", "clientSecret"].map((key): Field => ({
                key: `options.${key}`, label: { tenantId: "Tenant id", clientId: "Client id", clientSecret: "Client secret" }[key]!, required: true,
                type: key == "clientSecret" ? "password" : "text", visible: o => o.authType == "azure-active-directory-service-principal-secret",
            })), DATABASE, INCLUDE, CONNECT_TIMEOUT, REQUEST_TIMEOUT],
    },
    {
        type: T.ORACLE, label: "Oracle", category: "Relational", family: "other", tree: "schemas", quote: "\"", defaults: { port: 1521, user: "system", database: "FREEPDB1" },
        fields: [HOST, PORT, { ...DATABASE, label: "Service name", required: true }, { ...USER, required: true }, PASSWORD, INCLUDE, CONNECT_TIMEOUT, REQUEST_TIMEOUT],
    },
    jdbc(T.DB2, "IBM Db2", NETWORK, { port: 50000, user: "db2inst1", database: "SAMPLE" }),
    mysql(T.TIDB, "TiDB", 4000),
    mysql(T.SINGLESTORE, "SingleStore"),
    postgres(T.COCKROACH, "CockroachDB", 26257, { user: "root", database: "defaultdb" }),
    postgres(T.GAUSS, "GaussDB", 8000, { user: "gaussdb", database: "postgres" }),
    postgres(T.KINGBASE, "KingbaseES", 54321, { user: "system", database: "test" }),
    jdbc(T.DAMENG, "Dameng", [HOST, PORT, { ...USER, required: true }, PASSWORD, INCLUDE, REQUEST_TIMEOUT], { port: 5236, user: "SYSDBA" }),
    jdbc(T.JDBC, "Any JDBC driver", [
        { ...URL, label: "JDBC URL", placeholder: "jdbc:h2:mem:test" }, USER, PASSWORD, { key: "options.driverClass", label: "Driver class", hint: "Only for drivers that do not register themselves" }, INCLUDE,
    ], {}),

    { type: T.SQLITE, label: "SQLite", category: "Embedded", family: "sqlite", tree: "tables", quote: "\"", ssh: false, defaults: {}, fields: [{ key: "dbPath", label: "Database file", type: "file", required: true, wide: true }] },
    { type: T.DUCKDB, label: "DuckDB", category: "Embedded", family: "other", tree: "schemas", quote: "\"", ssh: false, defaults: {}, fields: [{ key: "dbPath", label: "Database file", type: "file", required: true, wide: true }] },
    { type: T.LIBSQL, label: "libSQL / Turso", category: "Embedded", family: "sqlite", tree: "tables", quote: "\"", ssh: false, defaults: {}, fields: [{ ...URL, placeholder: "libsql://db-org.turso.io" }, { ...TOKEN, required: false }] },
    {
        type: T.D1, label: "Cloudflare D1", category: "Embedded", family: "sqlite", tree: "tables", quote: "\"", ssh: false, defaults: {},
        fields: [{ key: "options.accountId", label: "Account id", required: true }, { key: "options.databaseId", label: "Database id", required: true }, { ...TOKEN, label: "API token" }],
    },

    { type: T.CLICKHOUSE, label: "ClickHouse", category: "Analytics", family: "other", tree: "schemas", quote: "`", fields: [...HTTP_SQL, INCLUDE], defaults: { port: 8123, user: "default" } },
    {
        type: T.SNOWFLAKE, label: "Snowflake", category: "Analytics", family: "other", tree: "catalogs", quote: "\"", ssh: false, defaults: {},
        fields: [{ key: "options.account", label: "Account", required: true, placeholder: "org-account" }, { ...USER, required: true },
            { ...TOKEN, label: "Programmatic access token", required: false }, { key: "options.privateKeyPath", label: "Or private key (.p8)", type: "file" }, { key: "options.passphrase", label: "Key passphrase", type: "password" },
            { key: "options.warehouse", label: "Warehouse" }, { key: "options.role", label: "Role" }, DATABASE, INCLUDE, REQUEST_TIMEOUT],
    },
    {
        type: T.BIGQUERY, label: "BigQuery", category: "Analytics", family: "other", tree: "schemas", quote: "`", ssh: false, defaults: {},
        fields: [{ key: "options.projectId", label: "Project id", required: true }, { key: "options.keyFile", label: "Service account key (.json)", type: "file", hint: "Leave empty for an endpoint without authentication" },
            { key: "options.location", label: "Location", placeholder: "US" }, { key: "options.endpoint", label: "Endpoint", placeholder: "https://bigquery.googleapis.com" }, INCLUDE],
    },
    {
        type: T.DATABRICKS, label: "Databricks", category: "Analytics", family: "other", tree: "catalogs", quote: "`", ssh: false, defaults: {},
        fields: [{ ...HOST, placeholder: "adb-123.azuredatabricks.net" }, { key: "options.httpPath", label: "HTTP path", required: true, placeholder: "/sql/1.0/warehouses/abc" }, TOKEN, INCLUDE, REQUEST_TIMEOUT],
    },
    {
        type: T.ATHENA, label: "Amazon Athena", category: "Analytics", family: "other", tree: "schemas", quote: "\"", ssh: false, defaults: {},
        fields: [REGION, { key: "options.workgroup", label: "Workgroup", placeholder: "primary" }, { key: "options.output", label: "Results location", placeholder: "s3://bucket/path/" }, { key: "options.catalog", label: "Catalog", placeholder: "AwsDataCatalog" }, ...AWS, INCLUDE],
    },
    postgres(T.REDSHIFT, "Amazon Redshift", 5439, { user: "awsuser", database: "dev", useSSL: true }, "Analytics"),
    { type: T.TRINO, label: "Trino", category: "Analytics", family: "other", tree: "catalogs", quote: "\"", fields: [...HTTP_SQL, INCLUDE], defaults: { port: 8080, user: "trino" } },
    { type: T.PRESTO, label: "Presto", category: "Analytics", family: "other", tree: "catalogs", quote: "\"", fields: [...HTTP_SQL, INCLUDE], defaults: { port: 8080, user: "presto" } },
    { ...jdbc(T.HIVE, "Apache Hive", [HOST, PORT, USER, PASSWORD, DATABASE, INCLUDE], { port: 10000, user: "hive", database: "default" }, "Analytics"), quote: "`" },
    mysql(T.DORIS, "Apache Doris", 9030, "Analytics"),
    { type: T.EXASOL, label: "Exasol", category: "Analytics", family: "other", tree: "schemas", quote: "\"", fields: NETWORK, defaults: { port: 8563, user: "sys" } },
    { type: T.TDENGINE, label: "TDengine", category: "Analytics", family: "other", tree: "schemas", quote: "`", fields: [...HTTP_SQL, INCLUDE], defaults: { port: 6041, user: "root", password: "taosdata" } },

    {
        type: T.MONGO_DB, label: "MongoDB", category: "NoSQL", family: "other", tree: "catalogs", quote: "", ssl: true, defaults: { port: 27017 },
        fields: [{ key: "useConnectionString", label: "Use a connection string", type: "switch" },
            { key: "connectionUrl", label: "Connection string", required: true, wide: true, placeholder: "mongodb+srv://user:password@host/admin", visible: o => !!o.useConnectionString },
            ...[HOST, PORT, USER, PASSWORD, { key: "srv", label: "SRV record", type: "switch" } as Field].map(field => ({ ...field, visible: (o: ConnectionOption) => !o.useConnectionString })), CONNECT_TIMEOUT],
    },
    {
        type: T.REDIS, label: "Redis", category: "NoSQL", family: "other", tree: "custom", quote: "", ssl: true, defaults: { port: 6379, database: "0" },
        fields: [{ ...HOST, required: false, visible: o => !o.socketPath }, { ...PORT, required: false, visible: o => !o.socketPath }, { key: "socketPath", label: "Socket path", placeholder: "/tmp/redis.sock" }, PASSWORD, { ...DATABASE, label: "Database number" }, CONNECT_TIMEOUT],
    },
    {
        type: T.ES, label: "Elasticsearch", category: "NoSQL", family: "other", tree: "custom", quote: "", defaults: { host: "127.0.0.1:9200", port: null, esAuth: "none" },
        fields: [{ ...HOST, label: "URL", wide: true, placeholder: "https://localhost:9200" },
            { key: "esAuth", label: "Authentication", type: "select", options: [{ value: "none", label: "None" }, { value: "account", label: "Username and password" }, { value: "token", label: "Token" }] },
            { ...USER, required: true, visible: o => o.esAuth == "account" }, { ...PASSWORD, visible: o => o.esAuth == "account" },
            { key: "esToken", label: "Token", type: "password", required: true, wide: true, placeholder: "Bearer <token>", visible: o => o.esAuth == "token" }, { ...CONNECT_TIMEOUT, placeholder: "2000" }],
    },
    {
        type: T.CASSANDRA, label: "Cassandra", category: "NoSQL", family: "other", tree: "schemas", quote: "\"", defaults: { port: 9042, options: { datacenter: "datacenter1" } }, ssl: true,
        fields: [HOST, PORT, USER, PASSWORD, { key: "options.datacenter", label: "Local datacenter", required: true }, INCLUDE, REQUEST_TIMEOUT],
    },
    { type: T.NEO4J, label: "Neo4j", category: "NoSQL", family: "other", tree: "schemas", quote: "`", defaults: { port: 7687, user: "neo4j" }, fields: [HOST, PORT, USER, PASSWORD, { key: "options.encrypted", label: "Encrypted", type: "switch" }, INCLUDE] },
    { type: T.ETCD, label: "etcd", category: "NoSQL", family: "other", tree: "resources", quote: "", defaults: { port: 2379 }, fields: [HOST, PORT, USER, PASSWORD, HTTPS] },
    { type: T.ZOOKEEPER, label: "ZooKeeper", category: "NoSQL", family: "other", tree: "resources", quote: "", defaults: { port: 2181 }, fields: [HOST, PORT, USER, PASSWORD, CONNECT_TIMEOUT] },

    {
        type: T.KAFKA, label: "Kafka", category: "Messaging", family: "other", tree: "resources", quote: "", ssh: false, ssl: true, defaults: { host: "127.0.0.1:9092", options: { mechanism: "none" } },
        fields: [{ ...HOST, label: "Brokers", wide: true, placeholder: "broker1:9092,broker2:9092" },
            { key: "options.mechanism", label: "SASL mechanism", type: "select", options: [["none", "None"], ["plain", "PLAIN"], ["scram-sha-256", "SCRAM-SHA-256"], ["scram-sha-512", "SCRAM-SHA-512"]].map(([value, label]) => ({ value, label })) },
            { ...USER, visible: o => o.options.mechanism != "none" }, { ...PASSWORD, visible: o => o.options.mechanism != "none" }, CONNECT_TIMEOUT],
    },
    { type: T.RABBITMQ, label: "RabbitMQ", category: "Messaging", family: "other", tree: "resources", quote: "", defaults: { port: 15672, user: "guest", password: "guest" }, fields: [HOST, { ...PORT, hint: "The management plugin's port" }, USER, PASSWORD, HTTPS] },
    { type: T.LOKI, label: "Grafana Loki", category: "Messaging", family: "other", tree: "resources", quote: "", defaults: { port: 3100 }, fields: [HOST, PORT, USER, PASSWORD, HTTPS, { key: "options.tenant", label: "Tenant id" }] },

    { type: T.SSH, label: "SSH / SFTP", category: "Files & servers", family: "other", tree: "custom", quote: "", ssh: false, defaults: {}, fields: [...SSH_FIELDS, { key: "showHidden", label: "Show hidden files", type: "switch" }] },
    { type: T.FTP, label: "FTP", category: "Files & servers", family: "other", tree: "custom", quote: "", ssh: false, defaults: { port: 21, encoding: "utf8" }, fields: [HOST, PORT, USER, PASSWORD, { key: "encoding", label: "Encoding" }, { key: "showHidden", label: "Show hidden files", type: "switch" }, CONNECT_TIMEOUT] },
    {
        type: T.S3, label: "Amazon S3", category: "Files & servers", family: "other", tree: "resources", quote: "", ssh: false, defaults: { options: { region: "us-east-1" } },
        fields: [REGION, { key: "options.endpoint", label: "Endpoint", placeholder: "http://localhost:9000 for MinIO and others" }, { key: "options.bucket", label: "Bucket", hint: "Set it when you may not list buckets" }, { key: "options.pathStyle", label: "Path-style URLs", type: "switch" }, ...AWS],
    },
    { type: T.WEBDAV, label: "WebDAV", category: "Files & servers", family: "other", tree: "resources", quote: "", ssh: false, defaults: {}, fields: [{ ...URL, placeholder: "https://cloud.example.com/dav" }, USER, PASSWORD] },
    { type: T.DOCKER, label: "Docker", category: "Files & servers", family: "other", tree: "resources", quote: "", ssh: false, defaults: { socketPath: "/var/run/docker.sock" }, fields: [{ key: "socketPath", label: "Socket or URL", required: true, wide: true, placeholder: "/var/run/docker.sock or http://host:2375" }] },
    { type: T.RDP, label: "Remote Desktop", category: "Files & servers", family: "other", tree: "resources", quote: "", ssh: false, defaults: { port: 3389 }, fields: [HOST, PORT, USER] },
];

export const SERVERS: readonly Server[] = SPECS.map(spec => ({ ssh: true, ssl: false, ...spec }));

const byType = new Map(SERVERS.map(server => [server.type as string, server]));

/** Connections saved by old versions have no type: they are MySQL. */
export function serverOf(type?: string): Server {
    return byType.get(type ?? DatabaseType.MYSQL) ?? byType.get(DatabaseType.MYSQL)!;
}

/** Servers that are asked in sql, with a WHERE and a LIMIT of some kind. */
export const isSql = (dbType: string) => serverOf(dbType).tree != "resources" && ![DatabaseType.ES, DatabaseType.MONGO_DB, DatabaseType.REDIS, DatabaseType.NEO4J, DatabaseType.CASSANDRA, DatabaseType.SSH, DatabaseType.FTP].includes(dbType as DatabaseType);

/** Whether it has tables whose structure can be compared. */
export function hasTables(type?: string): boolean {
    return !["custom", "resources"].includes(serverOf(type).tree) && type != DatabaseType.MONGO_DB;
}

export function newConnection(type: DatabaseType): ConnectionOption {
    const { defaults } = serverOf(type);
    return {
        dbType: type, host: "127.0.0.1", global: true, usingSSH: false, useSSL: false,
        ssh: { host: "", port: 22, username: "root", type: "password", watingTime: 5000, algorithms: { cipher: [] } },
        ...defaults, options: { ...defaults.options },
    };
}
