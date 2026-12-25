import { DatabaseType, Family, serverOf } from "@/shared/servers";
import { Global } from "@/common/global";
import type { Node } from "@/model/interface/node";
import type { IConnection } from "./connect/connection";
import { EsDialect } from "./dialect/esDialect";
import { ExasolDialect } from "./dialect/exasolDialect";
import { MongoDialect } from "./dialect/mongoDialect";
import { MssqlDIalect } from "./dialect/mssqlDIalect";
import { MysqlDialect } from "./dialect/mysqlDialect";
import { PostgreSqlDialect, RedshiftDialect } from "./dialect/postgreSqlDialect";
import {
    AthenaDialect, BigQueryDialect, CassandraDialect, ClickHouseDialect, DatabricksDialect, DorisDialect, DuckDbDialect, HiveDialect, JdbcDialect, Neo4jDialect, OracleDialect,
    SnowflakeDialect, TDengineDialect, TrinoDialect,
} from "./dialect/serverDialects";
import { SqlDialect } from "./dialect/sqlDialect";
import { SqliTeDialect } from "./dialect/sqliteDialect";
import { EsPageService } from "./page/esPageService";
import { MongoPageService } from "./page/mongoPageService";
import { MssqlPageService } from "./page/mssqlPageService";
import { MysqlPageSerivce } from "./page/mysqlPageSerivce";
import { CypherPageService, DorisPageService, DriverPageService, FetchPageService, OffsetLimitPageService } from "./page/offsetPageServices";
import { PageService } from "./page/pageService";
import { PostgreSqlPageService } from "./page/postgreSqlPageService";

export interface Driver {
    /**
     * Loaded on first use, so that starting the extension does not load every client library.
     * Those modules should not import the tree or Global: the bundler would split the cyclic main graph for them.
     */
    connect(node: Node): Promise<IConnection>;
    dialect: new () => SqlDialect;
    page: new () => PageService;
}

type Load = Driver["connect"];
/** Most servers page with LIMIT and OFFSET. */
const sql = (connect: Load, dialect: Driver["dialect"], page: Driver["page"] = PostgreSqlPageService): Driver => ({ connect, dialect, page });
const resource = (connect: Load): Driver => sql(connect, SqlDialect);

const jdbc: Load = async node => new (await import("./connect/jdbcConnection")).JdbcConnection(node, Global.getExtPath("resources", "jdbc", "Bridge.java"));

const FAMILIES: Record<Exclude<Family, "other">, Driver> = {
    mysql: { connect: async node => new (await import("./connect/mysqlConnection")).MysqlConnection(node), dialect: MysqlDialect, page: MysqlPageSerivce },
    postgres: { connect: async node => new (await import("./connect/postgreSqlConnection")).PostgreSqlConnection(node), dialect: PostgreSqlDialect, page: PostgreSqlPageService },
    mssql: { connect: async node => new (await import("./connect/mssqlConnection")).MSSqlConnnection(node), dialect: MssqlDIalect, page: MssqlPageService },
    sqlite: { connect: async node => new (await import("./connect/sqliteConnection")).SqliteConnection(node, Global.getExtPath()), dialect: SqliTeDialect, page: PostgreSqlPageService },
};

/** Servers that need something else than what their family gives them, and those without a family. */
const DRIVERS: Partial<Record<DatabaseType, Partial<Driver>>> = {
    [DatabaseType.DORIS]: { dialect: DorisDialect, page: DorisPageService },
    [DatabaseType.REDSHIFT]: { dialect: RedshiftDialect },
    [DatabaseType.LIBSQL]: { connect: async node => new (await import("./connect/libsqlConnection")).LibsqlConnection(node) },
    [DatabaseType.D1]: { connect: async node => new (await import("./connect/d1Connection")).D1Connection(node) },
    [DatabaseType.GAUSS]: { connect: async node => new (await import("./connect/gaussConnection")).GaussConnection(node) },

    [DatabaseType.ORACLE]: sql(async node => new (await import("./connect/oracleConnection")).OracleConnection(node), OracleDialect, FetchPageService),
    [DatabaseType.DUCKDB]: sql(async node => new (await import("./connect/duckdbConnection")).DuckDbConnection(node), DuckDbDialect),
    [DatabaseType.CLICKHOUSE]: sql(async node => new (await import("./connect/clickhouseConnection")).ClickHouseConnection(node), ClickHouseDialect),
    [DatabaseType.TDENGINE]: sql(async node => new (await import("./connect/tdengineConnection")).TDengineConnection(node), TDengineDialect),
    [DatabaseType.TRINO]: sql(async node => new (await import("./connect/trinoConnection")).TrinoConnection(node, "X-Trino"), TrinoDialect, OffsetLimitPageService),
    [DatabaseType.PRESTO]: sql(async node => new (await import("./connect/trinoConnection")).TrinoConnection(node, "X-Presto"), TrinoDialect, OffsetLimitPageService),
    [DatabaseType.SNOWFLAKE]: sql(async node => new (await import("./connect/snowflakeConnection")).SnowflakeConnection(node), SnowflakeDialect),
    [DatabaseType.BIGQUERY]: sql(async node => new (await import("./connect/bigqueryConnection")).BigQueryConnection(node), BigQueryDialect),
    [DatabaseType.DATABRICKS]: sql(async node => new (await import("./connect/databricksConnection")).DatabricksConnection(node), DatabricksDialect),
    [DatabaseType.ATHENA]: sql(async node => new (await import("./connect/athenaConnection")).AthenaConnection(node), AthenaDialect, OffsetLimitPageService),
    [DatabaseType.EXASOL]: sql(async node => new (await import("./connect/exasolConnection")).ExasolConnection(node), ExasolDialect),
    [DatabaseType.JDBC]: sql(jdbc, JdbcDialect, DriverPageService),
    [DatabaseType.DB2]: sql(jdbc, JdbcDialect, DriverPageService),
    [DatabaseType.DAMENG]: sql(jdbc, JdbcDialect, DriverPageService),
    [DatabaseType.HIVE]: sql(jdbc, HiveDialect, DriverPageService),

    [DatabaseType.CASSANDRA]: sql(async node => new (await import("./connect/cassandraConnection")).CassandraConnection(node), CassandraDialect, DriverPageService),
    [DatabaseType.NEO4J]: sql(async node => new (await import("./connect/neo4jConnection")).Neo4jConnection(node), Neo4jDialect, CypherPageService),
    [DatabaseType.MONGO_DB]: sql(async node => new (await import("./connect/mongoConnection")).MongoConnection(node), MongoDialect, MongoPageService),
    [DatabaseType.ES]: sql(async node => new (await import("./connect/esConnection")).EsConnection(node), EsDialect, EsPageService),
    [DatabaseType.REDIS]: resource(async node => new (await import("./connect/redisConnection")).RedisConnection(node)),
    [DatabaseType.ETCD]: resource(async node => new (await import("./connect/etcdConnection")).EtcdConnection(node)),
    [DatabaseType.ZOOKEEPER]: resource(async node => new (await import("./connect/zookeeperConnection")).ZooKeeperConnection(node)),
    [DatabaseType.KAFKA]: resource(async node => new (await import("./connect/kafkaConnection")).KafkaConnection(node)),
    [DatabaseType.RABBITMQ]: resource(async node => new (await import("./connect/rabbitmqConnection")).RabbitMQConnection(node)),
    [DatabaseType.LOKI]: resource(async node => new (await import("./connect/lokiConnection")).LokiConnection(node)),
    [DatabaseType.FTP]: resource(async node => new (await import("./connect/ftpConnection")).FTPConnection(node)),
    [DatabaseType.S3]: resource(async node => new (await import("./connect/s3Connection")).S3Connection(node)),
    [DatabaseType.WEBDAV]: resource(async node => new (await import("./connect/webdavConnection")).WebDavConnection(node)),
    [DatabaseType.DOCKER]: resource(async node => new (await import("./connect/dockerConnection")).DockerConnection(node)),
    [DatabaseType.RDP]: resource(async node => new (await import("./connect/rdpConnection")).RdpConnection(node)),
    // ssh has no query connection, ConnectService and the ssh nodes use the ClientManager
    [DatabaseType.SSH]: resource(() => Promise.reject(new Error("SSH connections cannot run queries."))),
};

export function driverOf(type?: string): Driver {
    const { type: known, family } = serverOf(type);
    return { ...(family == "other" ? null : FAMILIES[family]), ...DRIVERS[known] } as Driver;
}
