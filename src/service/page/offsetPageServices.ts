import { PAGE, pageRequest } from "../connect/metadata";
import { splitSelect } from "@/shared/sql";
import { MysqlPageSerivce } from "./mysqlPageSerivce";
import { AbstractPageSerivce } from "./pageService";

const end = (sql: string) => sql.trim().replace(/;$/, "");

/** `OFFSET n ROWS FETCH NEXT m ROWS ONLY`: Oracle. */
export class FetchPageService extends AbstractPageSerivce {
    protected buildPageSql(sql: string, start: number, limit: number): string {
        return `${end(sql).replace(/\s*(\boffset\s+\d+\s+rows?\s+)?\bfetch\s+(first|next)\s+\d+\s+rows?\s+only\s*$/i, "")} OFFSET ${start} ROWS FETCH NEXT ${limit} ROWS ONLY`;
    }
    protected pageMatch() { return /\bfetch\s+(?:first|next)\s+(\d+)/i; }
}

/** Trino wants the OFFSET first: Trino, Presto and Athena. */
export class OffsetLimitPageService extends AbstractPageSerivce {
    protected buildPageSql(sql: string, start: number, limit: number): string {
        return `${end(sql).replace(/\s*(\boffset\s+\d+\s+(rows?\s+)?)?\blimit\s+\d+\s*$/i, "")} OFFSET ${start} LIMIT ${limit}`;
    }
}

export class CypherPageService extends AbstractPageSerivce {
    protected buildPageSql(sql: string, start: number, limit: number): string {
        return `${end(sql).replace(/\s*(\bskip\s+\d+\s+)?\blimit\s+\d+\s*$/i, "")} SKIP ${start} LIMIT ${limit}`;
    }
}

/** The driver skips the rows: jdbc and Cassandra. */
export class DriverPageService extends AbstractPageSerivce {
    protected buildPageSql(sql: string, start: number, limit: number): string { return pageRequest(sql, start, limit); }
    public getPageSize(sql: string): number { return +(PAGE.exec(sql)?.[2] ?? 0) || super.getPageSize(sql); }
}

/**
 * Doris ignores the offset of a query without an order, every page would be the first.
 * ponytail: rows with the same first column can still move between pages, order by the whole key if that matters
 */
export class DorisPageService extends MysqlPageSerivce {
    protected buildPageSql(sql: string, start: number, limit: number): string {
        const select = splitSelect(sql);
        if (!select || select.order) return super.buildPageSql(sql, start, limit);
        const { head, from, where, group, tail } = select;
        return super.buildPageSql([head, from, where && `WHERE ${where}`, group, "ORDER BY 1", tail].filter(Boolean).join(" "), start, limit);
    }
}
