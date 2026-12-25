import { ColumnMeta, FieldInfo } from "@/common/typeDef";

export interface RunResponse { sql: string; /** Of the query box, which keeps its text. */ inBox?: boolean }

export interface MessageResponse { message: string; success: boolean }

export interface ErrorResponse { sql?: string; message: string }

export interface DMLResponse { sql: string; costTime: number; affectedRows?: number }

export interface DataResponse {
    sql: string;
    costTime: number;
    data: any[];
    fields: FieldInfo[];
    /** Only elasticsearch knows it without counting. */
    total?: number;
    pageSize?: number;
    database?: string;
    table?: string;
    /** The table as the query spelled it. */
    tableRef?: string;
    columnList?: ColumnMeta[];
    primaryKey?: string;
    /** Empty when rows cannot be addressed, and so not be edited. */
    primaryKeyList?: ColumnMeta[];
    /** There is no primary key: a row is found by the values it has. */
    byValues?: boolean;
    /** Rows that come from no query: nothing to run again, sort or edit on the server. */
    readonly?: boolean;
    title?: string;
    /** Ask for a row per column. */
    flipped?: boolean;
    /** Which page of the query the rows are. */
    page?: number;
}
