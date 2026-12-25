import { AthenaClient, GetQueryExecutionCommand, GetQueryResultsCommand, GetTableMetadataCommand, paginateListDatabases, paginateListTableMetadata, StartQueryExecutionCommand, StopQueryExecutionCommand } from "@aws-sdk/client-athena";
import { setTimeout as sleep } from "timers/promises";
import { awsConfig } from "./awsConfig";
import { lossless, toRows } from "./convert/lossless";
import { MetadataKind } from "./metadata";
import { QueryRows } from "./simpleConnection";
import { StatelessConnection } from "./statelessConnection";

export class AthenaConnection extends StatelessConnection {
    private readonly client = new AthenaClient(awsConfig(this.node));
    private readonly CatalogName = String(this.node.options?.catalog || "AwsDataCatalog");
    private readonly WorkGroup = String(this.node.options?.workgroup || "primary");

    protected open() { return this.metadata("schemas"); }

    protected async execute(sql: string): Promise<QueryRows> {
        const { output } = this.node.options ?? {};
        const { QueryExecutionId } = await this.client.send(new StartQueryExecutionCommand({
            QueryString: sql, WorkGroup: this.WorkGroup, QueryExecutionContext: { Catalog: this.CatalogName, Database: this.schema || undefined },
            ResultConfiguration: output ? { OutputLocation: String(output) } : undefined,
        }));
        const deadline = Date.now() + this.timeout;
        for (let wait = 200; ; wait = Math.min(wait * 1.5, 2000)) {
            const { QueryExecution: { Status } } = await this.client.send(new GetQueryExecutionCommand({ QueryExecutionId }));
            if (Status.State == "SUCCEEDED") break;
            if (Status.State == "FAILED" || Status.State == "CANCELLED") throw new Error(Status.StateChangeReason ?? Status.State);
            if (Date.now() > deadline) {
                await this.client.send(new StopQueryExecutionCommand({ QueryExecutionId })).catch(() => { });
                throw new Error(`The query took longer than ${this.timeout} ms.`);
            }
            await sleep(wait);
        }
        const data: unknown[][] = [];
        let columns: { Name?: string, Type?: string }[], NextToken: string, updated: number;
        do {
            const page = await this.client.send(new GetQueryResultsCommand({ QueryExecutionId, NextToken }));
            columns ??= page.ResultSet.ResultSetMetadata?.ColumnInfo ?? [];
            updated ??= page.UpdateCount;
            for (const { Data } of page.ResultSet.Rows ?? []) {
                data.push(Data.map(({ VarCharValue }, i) => VarCharValue == null ? null : /int|double|float|real/.test(columns[i]?.Type) ? lossless(VarCharValue) : VarCharValue));
            }
            NextToken = page.NextToken;
        } while (NextToken);
        if (!columns.length) return { affectedRows: updated ?? 0 };
        // selects start with a row of column names, statements like SHOW TABLES do not
        if (data[0]?.every((value, i) => value == columns[i].Name)) data.shift();
        const { names, rows } = toRows(columns.map(({ Name }) => Name), data);
        return { rows, fields: names.map((name, i) => ({ name, type: columns[i].Type as any })) };
    }

    protected async metadata(kind: MetadataKind, DatabaseName?: string, TableName?: string): Promise<QueryRows> {
        const { client, CatalogName, WorkGroup } = this, rows: Record<string, unknown>[] = [];
        if (kind == "schemas") {
            for await (const page of paginateListDatabases({ client }, { CatalogName, WorkGroup })) rows.push(...page.DatabaseList.map(({ Name }) => ({ schema: Name })));
        } else if (kind == "tables" || kind == "views") {
            for await (const page of paginateListTableMetadata({ client }, { CatalogName, DatabaseName, WorkGroup })) {
                rows.push(...page.TableMetadataList.filter(({ TableType }) => /VIEW/.test(TableType) == (kind == "views")).map(({ Name, Parameters }) => ({ name: Name, comment: Parameters?.comment })));
            }
        } else if (kind == "columns") {
            const { TableMetadata: { Columns = [], PartitionKeys = [] } } = await client.send(new GetTableMetadataCommand({ CatalogName, DatabaseName, TableName, WorkGroup }));
            rows.push(...[...Columns, ...PartitionKeys].map(({ Name, Type, Comment }) => ({ name: Name, type: Type, nullable: "YES", comment: Comment })));
        } else return super.metadata(kind);
        return { rows };
    }

    protected close() { this.client.destroy(); }
}
