import { AbstractPageSerivce, unlimited } from "./pageService";

export class MysqlPageSerivce extends AbstractPageSerivce {
    protected buildPageSql(sql: string, start: number, limit: number): string { return `${unlimited(sql)} LIMIT ${start},${limit}`; }
}
