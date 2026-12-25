import { AbstractPageSerivce, unlimited } from "./pageService";

export class PostgreSqlPageService extends AbstractPageSerivce {
    protected buildPageSql(sql: string, start: number, limit: number): string { return `${unlimited(sql)} LIMIT ${limit} OFFSET ${start}`; }
}
