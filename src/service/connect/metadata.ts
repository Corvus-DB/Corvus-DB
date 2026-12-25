/**
 * Some servers list their tables through an api instead of sql. Their dialect
 * returns one of these requests where the others return a query, and
 * SimpleConnection hands it to the driver's metadata().
 */
export type MetadataKind = "schemas" | "tables" | "views" | "columns" | "procedures" | "functions" | "source";

const PREFIX = "/*metadata*/";

export const metadataRequest = (kind: MetadataKind, ...args: string[]): string => PREFIX + JSON.stringify([kind, ...args]);

export const parseMetadataRequest = (sql: string): [MetadataKind, ...string[]] | null =>
    sql.startsWith(PREFIX) ? JSON.parse(sql.slice(PREFIX.length)) : null;

/** Paging for servers without OFFSET: the driver skips the rows itself. */
export const pageRequest = (sql: string, start: number, limit: number): string => `${withoutPage(sql)} /*rows ${start},${limit}*/`;

export const parsePageRequest = (sql: string): { sql: string, start: number, limit?: number } => {
    const page = PAGE.exec(sql);
    return page ? { sql: withoutPage(sql), start: +page[1], limit: +page[2] } : { sql, start: 0 };
};

export const PAGE = /\/\*rows (\d+),(\d+)\*\/\s*;?\s*$/;
const withoutPage = (sql: string) => sql.replace(PAGE, "").trim().replace(/;$/, "");
