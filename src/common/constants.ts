import * as vscode from "vscode";
import * as path from "path";

import { name, publisher } from "@/../package.json";

export class Constants {
    public static CONFIG_PREFIX = "corvusDB"
    public static RES_PATH = path.join(vscode.extensions.getExtension(`${publisher}.${name}`).extensionPath, "resources");
}

export class Pattern {
    public static TABLE_PATTERN = "\\b(from|join|update|into)\\b\\s*\\[?((\\w|\\.|-|`|\"|')+)\\]?";
    public static DML_PATTERN = "\\b(update|into)\\b\\s*`{0,1}(\\w|\\.|-)+`{0,1}";
    public static MULTI_PATTERN = /\b(TRIGGER|PROCEDURE|FUNCTION)\b/ig
}

export enum CacheKey {
    CONNECTIONS = "corvusDB.connections",
    /** Where NoSQL connections and servers were kept before 0.4.0. */
    OLD_NOSQL_CONNECTIONS = "redis.connections",
    DATABASE_SATE = "corvusDB.database.cache.collapseState",
    RESULT_TABS = "corvusDB.result.tabs",
    /** What was typed last for the parameters of queries, by name. */
    PARAMETERS = "corvusDB.parameters",
}

export enum ConfigKey {
    HIGHLIGHT_SQL_BLOCK = "highlightSQLBlock",
    DEFAULT_LIMIT = "defaultSelectLimit",
    PREFER_CONNECTION_NAME = "preferConnectionName",
    DISABLE_SQL_CODELEN = "disableSqlCodeLen",
    CONFIRM_UNSAFE = "confirmUnsafeQuery",
    LIMIT_SELECTS = "limitSelects",
    COUNT_ROWS = "countRows",
    RESTORE_TABS = "restoreTabs",
    CHECK_NAMES = "checkNames",
}

export enum CodeCommand {
    Refresh = "corvusDB.refresh"
}

export class Cursor {
    public static FIRST_POSITION = new vscode.Position(0, 0);
    public static getRangeStartTo(end: vscode.Position): vscode.Range {
        return new vscode.Range(this.FIRST_POSITION, end);
    }
}

export enum Confirm {
    YES = "YES", NO = "NO"
}

export { DatabaseType } from "@/shared/servers";

export enum ModelType {
    CONNECTION_GROUP = "connectionGroup", FAVORITES = "favorites",
    RESOURCE_CONNECTION = "resourceConnection", RESOURCE = "resource",
    MONGO_CONNECTION="mongoConnection",MONGO_TABLE="mongoTable",
    /**
     * ftp
     */
     FTP_CONNECTION="ftpConnection", FTP_FOLDER = 'ftpFolder', FTP_FILE = "ftpFile",FTP_Link = "ftpLink",
    /**
     * ssh
     */
    SSH_CONNECTION="sshConnection", FOLDER = 'folder', FILE = "file",Link = "link",
    /**
     * redis
     */
    REDIS_CONNECTION = "redisConnection", REDIS_FOLDER = "redisFolder", REDIS_KEY = "redisKey",
    /**
     * ElasticSearch
     */
    ES_CONNECTION = "esConnection", ES_INDEX = "esIndex", ES_COLUMN = "esColumn", ES_STREAM = "esStream", ES_STREAM_GROUP = "esStreamGroup",
    /**
     * database
     */
    CONNECTION = "connection",CATALOG = "catalog", SCHEMA = "database", USER_GROUP = "userGroup", USER = "user",
    TABLE = "table", COLUMN = "column", INFO = "info", TABLE_GROUP = "tableGroup",
    VIEW = "view", VIEW_GROUP = "viewGroup",  TRIGGER_GROUP = "triggerGroup", TRIGGER = "trigger",
    PROCEDURE_GROUP = "procedureGroup", PROCEDURE = "procedure", FUNCTION_GROUP = "functionGroup", FUNCTION = "function",
    EVENT_GROUP = "eventGroup", EVENT = "event", SEQUENCE_GROUP = "sequenceGroup", SEQUENCE = "sequence",
    QUERY_GROUP = "queryGroup", QUERY = "query",
    DIAGRAM_GROUP = "diagramGroup", DIAGRAM = "diagram"
}

export enum MessageType {
    DATA = 'DATA',
    DML = 'DML',
    DDL = 'DDL',
    MESSAGE_BLOCK = 'MESSAGE_BLOCK',
    ERROR = "ERROR",
    RUN = "RUN",
    MESSAGE = "MESSAGE",
    /** How a server would run a query. */
    PLAN = "PLAN",
    NEXT_PAGE = "NEXT_PAGE",
    THEME = "theme"
}

export enum Template {
    table = "sql-template.sql",
    alter = "alter-template.sql"
}


export enum RedisType {
    hash = 'hash', list = 'list', string = 'string', zset = 'zset', set = 'set'
}