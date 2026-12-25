// Writes resources/servers/<type>.svg. Logos come from simple-icons (CC0); servers it lacks get a lettered badge.
import { mkdirSync, writeFileSync } from "fs"
import * as simple from "simple-icons"

const dir = new URL("../resources/servers/", import.meta.url)
/** type: [simple-icons slug or letters, colour when it is not the brand's own] */
const ICONS = {
    MySQL: ["mysql"], MariaDB: ["mariadb", "#C0765A"], TiDB: ["tidb"], SingleStore: ["singlestore"], Doris: ["apachedoris"],
    PostgreSQL: ["postgresql"], CockroachDB: ["cockroachlabs"], Redshift: ["Rs", "#8C4FFF"], GaussDB: ["Gs", "#C7000B"], Kingbase: ["Kb", "#D7282F"],
    SqlServer: ["MS", "#CC2927"], AzureSQL: ["Az", "#0078D4"], Oracle: ["Or", "#F80000"], DB2: ["Db2", "#0F62FE"], Dameng: ["Dm", "#E60012"],
    SQLite: ["sqlite", "#3E8FC4"], libSQL: ["turso"], CloudflareD1: ["cloudflare"], DuckDB: ["duckdb", "#E8C500"],
    ClickHouse: ["clickhouse", "#E0B400"], Snowflake: ["snowflake"], BigQuery: ["googlebigquery"], Databricks: ["databricks"], Athena: ["At", "#8C4FFF"],
    Trino: ["trino"], Presto: ["presto", "#5890FF"], Hive: ["apachehive", "#D9A300"], TDengine: ["Td", "#0C67FF"], Exasol: ["Ex", "#0A9A5B"], JDBC: ["openjdk", "#E76F00"],
    Cassandra: ["apachecassandra"], Neo4j: ["neo4j"], MongoDB: ["mongodb"], Redis: ["redis"], ElasticSearch: ["elasticsearch", "#00A9A0"],
    etcd: ["etcd"], ZooKeeper: ["Zk", "#7A9A3B"], Kafka: ["apachekafka", "#8A8A8A"], RabbitMQ: ["rabbitmq"], Loki: ["Lk", "#F46800"],
    SSH: [">_", "#3FA34D"], FTP: ["Ftp", "#5B8DEF"], S3: ["S3", "#569A31"], WebDAV: ["Wd", "#4C7FB8"], Docker: ["docker"], RDP: ["Rd", "#0078D4"],
}
mkdirSync(dir, { recursive: true })
for (const [type, [name, colour]] of Object.entries(ICONS)) {
    const icon = simple[`si${name[0].toUpperCase()}${name.slice(1)}`]
    if (!icon && name.length > 3) console.warn(`${type}: simple-icons has no ${name}`)
    const letters = name.length > 3 ? type.slice(0, 2) : name
    writeFileSync(new URL(`${type}.svg`, dir), icon
        ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${colour ?? `#${icon.hex}`}"><path d="${icon.path}"/></svg>\n`
        : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="${colour ?? "#777"}"/><text x="12" y="16.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="${letters.length > 2 ? 9.5 : 12}" fill="#fff">${letters.replace(">", "&gt;")}</text></svg>\n`)
}
