import { DatabaseType, serverOf } from "./servers";
import { statementTokens } from "./statements";
import { isSymbol, isWord, tokenize, type Token } from "./tokens";

/**
 * Tells whether a statement may change something. What is not known to only read counts as a change:
 * read-only connections depend on it.
 */

const T = DatabaseType;
const READS = ["select", "with", "show", "describe", "desc", "explain", "use", "set", "values", "table", "pragma", "help", "begin", "start", "commit", "rollback", "savepoint", "release", "abort", "end", "from", "summarize", "exists", "list", "fetch"];
const CHANGES = ["insert", "update", "delete", "merge", "replace", "truncate", "drop", "alter", "create"];
/** T-SQL needs nothing between two statements, so these count wherever they are. All of them are reserved words there. */
const TSQL = [...CHANGES.filter(word => word != "replace"), "exec", "execute", "grant", "revoke", "deny", "backup", "restore", "kill", "bulk", "dbcc", "shutdown", "reconfigure", "into", "writetext", "updatetext"];
const TSQL_READS = /^(sp_(help\w*|who2?|columns\w*|tables\w*|pkeys|fkeys|databases|server_info|spaceused|depends|statistics|stored_procedures|describe_first_result_set))$/i;
/** Pragmas that only answer. Others can have an effect without an equals sign. */
const PRAGMAS = /^(table_x?info|table_list|foreign_key_(list|check)|index_(list|x?info)|database_list|collation_list|function_list|module_list|pragma_list|compile_options|integrity_check|quick_check|user_version|schema_version|application_id|encoding|page_(count|size)|freelist_count|foreign_keys|journal_mode|show_tables\w*|version|database_size|storage_info)$/i;

const has = (tokens: Token[], ...words: string[]) => tokens.some(token => isWord(token, ...words));

function statementWrites(tokens: Token[], dbType: string): boolean {
    const { family } = serverOf(dbType), [first, second] = tokens;
    if (isSymbol(first, "(")) return statementWrites(tokens.slice(1), dbType);
    if (tokens.some(token => isSymbol(token, "/*!", "/*M!"))) return true;
    if (family == "mssql") {
        const from = isWord(first, "exec", "execute") ? 1 : 0;
        if (TSQL_READS.test(tokens[from]?.text ?? "")) return has(tokens.slice(from + 1), ...TSQL);
        if (has(tokens, ...TSQL)) return true;
    }
    if (dbType == T.ORACLE && isWord(first, "alter") && isWord(second, "session")) return !isWord(tokens[3], "current_schema", "nls_date_format", "nls_timestamp_format", "time_zone");
    if (!isWord(first, ...READS)) return true;
    switch (first.text.toLowerCase()) {
        case "with": case "explain": {
            const locks = tokens.filter((token, i) => !(isWord(token, "update") && isWord(tokens[i - 1], "for", "key"))); // select ... for update
            if (isWord(first, "explain") && !has(tokens, "analyze", "analyse", "profile")) return false; // it does not run
            return has(locks, "into", ...CHANGES.filter(word => word != "replace")) || locks.some((token, i) => isWord(token, "replace") && !isSymbol(locks[i + 1], "("));
        }
        case "select": case "from": case "table": case "values": return has(tokens, "into");
        case "set": return has(tokens, "transaction", "global", "persist", "password", "default_transaction_read_only", "transaction_read_only", "tx_read_only", "super_read_only", "read_only", "read")
            || tokens.some(({ text }) => /read_only|^@@global/i.test(text));
        case "begin": case "start": return has(tokens, "write") || !isEnd(second) && !isWord(second, "transaction", "tran", "work", "isolation", "read", "deferred", "immediate", "exclusive", "not", "deferrable");
        case "pragma": {
            const name = isSymbol(tokens[2], ".") ? tokens[3] : second, value = tokens.slice(tokens.indexOf(name) + 1);
            return !PRAGMAS.test(name?.text ?? "") || value.some(token => isSymbol(token, "=")) || value.length > 0 && /^(user_version|schema_version|application_id|encoding|page_size|foreign_keys|journal_mode)$/i.test(name.text);
        }
        default: return false;
    }
}
const isEnd = (token?: Token) => !token;

const MONGO_READS = /^(db|collection|find|findOne|count|countDocuments|estimatedDocumentCount|distinct|aggregate|indexes|listIndexes|indexInformation|listCollections|listDatabases|stats|admin|toArray|limit|sort|skip|project|explain|next|hasNext|map|filter|ObjectID|ObjectId|Date|ISODate|RegExp|hint|collation|maxTimeMS|batchSize|command)$/;
function mongoWrites(statement: string): boolean {
    if (statement == "show dbs") return false;
    const code = statement.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, text => /^.\$(out|merge|function|where|accumulator)\b/.test(text) || /\$\{/.test(text) ? " =1 " : "\"\"");
    return /=(?!=)|\$(out|merge|function|where|accumulator)\b|\b(new Function|eval|process|require|import|globalThis|constructor|await|client)\b|[\w)\]]\s*\[\s*[^\d\s\]]|\.command\(/.test(code.replace(/=>|[<>!=]=+/g, ""))
        || [...code.matchAll(/([\w$]+)\s*\(/g)].some(([, name]) => !MONGO_READS.test(name));
}

const esWrites = (request: string) => {
    const [method = "", path = ""] = request.trim().split(/\s+/);
    return !/^(get|head)$/i.test(method) && !(/^post$/i.test(method) && /(^|\/)_(search|count|msearch|mget|validate|analyze|explain|field_caps|sql|rank_eval|termvectors|mtermvectors|search_shards)(\/|\?|$)/.test(path) && !/_sql\/close/.test(path));
};

function cypherWrites(statement: string): boolean {
    const tokens = tokenize(statement, T.NEO4J).filter((_, i, all) => !isSymbol(all[i - 1], ".", ":"));
    if (has(tokens, "create", "merge", "delete", "detach", "set", "remove", "drop", "load", "foreach", "alter", "grant", "revoke", "deny", "start", "stop")) return true;
    return [...statement.matchAll(/\bcall\s+([\w.]+)/gi)].some(([, name]) => !/^(db\.(labels|relationshipTypes|propertyKeys|schema\.\w+|indexes|constraints|info|ping)|dbms\.(components|info|listConfig|queryJmx|procedures|functions))$/i.test(name));
}

const REDIS_READS = new Set(("get mget strlen getrange substr exists type ttl pttl expiretime pexpiretime keys scan hget hmget hgetall hkeys hvals hlen hexists hscan hstrlen hrandfield lrange llen lindex lpos smembers scard sismember smismember sscan srandmember sinter sunion sdiff "
    + "sintercard zrange zrangebyscore zrangebylex zrevrange zrevrangebyscore zrevrangebylex zcard zcount zscore zmscore zrank zrevrank zscan zrandmember zlexcount zinter zintercard zunion zdiff xrange xrevrange xlen xread xinfo xpending info ping echo select time dbsize "
    + "command getbit bitcount bitpos bitfield_ro pfcount geopos geodist geohash geosearch georadius_ro georadiusbymember_ro sort_ro dump randomkey lcs lolwut auth hello quit json.get json.mget json.type json.strlen json.arrlen json.objkeys json.objlen ft.search ft.info ft._list ts.get ts.range ts.info").split(" "));
/** Commands with a second word, which decides. */
const REDIS_PARTS = /^(config get|client (list|info|getname|id)|slowlog (get|len|help)|memory (usage|stats|doctor|help)|object (encoding|idletime|freq|refcount|help)|cluster (info|nodes|slots|shards|keyslot|countkeysinslot|getkeysinslot|myid)|latency (latest|history|doctor)|acl (whoami|list|users|cat|getuser)|script exists|pubsub \w+)$/;
export const redisWrites = (command: string, argument = "") => !REDIS_READS.has(command.toLowerCase()) && !REDIS_PARTS.test(`${command} ${argument}`.toLowerCase());

/** Whether any statement of a script may change something on the server. */
export function writes(sql: string, dbType: string): boolean {
    if (sql.startsWith("/*metadata*/[")) return false; // see metadata.ts
    switch (dbType) {
        case T.MONGO_DB: return mongoWrites(sql.trim());
        case T.ES: return esWrites(sql);
        case T.NEO4J: return cypherWrites(sql);
        case T.REDIS: return redisWrites(...sql.trim().split(/\s+/) as [string, string]);
    }
    return statementTokens(sql, dbType).some(statement => statementWrites(statement, dbType));
}

export type Control = "begin" | "commit" | "rollback";

/** A statement that starts or ends a transaction. */
export function transactionControl(sql: string, dbType: string): Control | undefined {
    const [tokens, more] = statementTokens(sql, dbType), [first, second] = tokens ?? [];
    if (more || tokens?.some(token => token.kind != "word" && !isSymbol(token, ","))) return undefined;
    if (isWord(first, "start") && isWord(second, "transaction") || isWord(first, "begin") && !statementWrites(tokens.filter(token => !isWord(token, "write")), dbType)) return "begin";
    if (has(tokens ?? [], "to", "prepared", "chain")) return undefined;
    if (isWord(first, "commit") || isWord(first, "end") && serverOf(dbType).family == "postgres" && tokens.length <= 2) return "commit";
    return isWord(first, "rollback", "abort") && tokens.length <= 2 ? "rollback" : undefined;
}

/** Statements before which these servers commit what is open, without a word. */
export function commitsByItself(sql: string, dbType: string): boolean {
    if (serverOf(dbType).family != "mysql" && dbType != T.ORACLE) return false;
    return statementTokens(sql, dbType).some(([first, second]) => isWord(first, "create", "alter", "drop", "truncate", "rename", "grant", "revoke", "lock", "unlock", "analyze", "optimize", "repair", "comment", "flush", "install", "uninstall")
        && !(dbType == T.ORACLE ? isWord(second, "session") : isWord(second, "temporary")));
}

/** Counts the rows an UPDATE or DELETE would change. Null when it is not a simple one. */
export function affectedSql(sql: string, dbType: string): string | null {
    const [tokens, more] = statementTokens(sql, dbType);
    if (more || !isWord(tokens?.[0], "update", "delete")) return null;
    const update = isWord(tokens[0], "update"), from = update ? 1 : 2;
    if (!update && !isWord(tokens[1], "from")) return null;
    let depth = 0;
    const outer = tokens.filter(token => { if (isSymbol(token, ")")) depth--; const top = !depth; if (isSymbol(token, "(")) depth++; return top; });
    if (outer.slice(from).some(token => isWord(token, "from", "join", "using", "limit", "order", "output", "option", "current"))) return null;
    const where = outer.find(token => isWord(token, "where")), end = outer.find(token => isWord(token, "returning"))?.at ?? sql.trimEnd().replace(/;$/, "").length;
    const until = update ? outer.find(token => isWord(token, "set")) : where, head = tokens.slice(from, until ? tokens.indexOf(until) : undefined).filter(({ at }) => at < end);
    if (update && !until || !head.length || head.some(token => token.kind == "symbol" && token.text != ".") || isWord(head[0], "only", "top", "low_priority", "ignore")) return null;
    const last = head.at(-1)!;
    return `SELECT count(*) AS total FROM ${sql.slice(head[0].at, last.at + last.text.length)}${where ? ` ${sql.slice(where.at, end).trim()}` : ""}`;
}

/** A SELECT, also one that begins with WITH. Not a WITH that goes on with an INSERT, UPDATE or DELETE. */
export const onlySelects = (sql: string, dbType: string = T.MYSQL) => {
    const [, first] = /^(?:\s|\(|#.*\n)*(\w+)/.exec(sql) ?? [];
    return /^select$/i.test(first ?? "") || /^with$/i.test(first ?? "") && !writes(sql, dbType);
};
