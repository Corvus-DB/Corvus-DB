import { FetchPageService } from "./offsetPageServices";

/** SQL Server pages only what is sorted, and TOP cannot be combined with it. */
export class MssqlPageService extends FetchPageService {
    protected buildPageSql(sql: string, start: number, limit: number): string {
        sql = sql.replace(/^(\s*select\s+(?:distinct\s+)?)top\s*\(?\s*\d+\s*\)?\s+/i, "$1");
        const sorted = /\border\s+by\b[^()]*(\([^()]*\)[^()]*)*;?\s*$/i.test(sql);
        return super.buildPageSql(sorted ? sql : `${sql.trim().replace(/;$/, "")} ORDER BY (SELECT NULL)`, start, limit);
    }
    protected pageMatch() { return /\b(?:top\s*\(?|fetch\s+next)\s*(\d+)/i; }
}
