import { DatabaseType, serverOf } from "./servers";

/** What is known about how careful one has to be with a connection. */

export type Environment = "production" | "staging" | "development" | "local";
export const ENVIRONMENTS: readonly { value: Environment; label: string; /** Theme color of the tree and the pages. */ color: string }[] = [
    { value: "production", label: "Production", color: "charts.red" },
    { value: "staging", label: "Staging", color: "charts.orange" },
    { value: "development", label: "Development", color: "charts.blue" },
    { value: "local", label: "Local", color: "charts.green" },
];

/** What a result tab shows of its connection. */
export interface Guard {
    /** The connection its queries go through: tabs with the same one share a transaction. */
    session: string;
    connection: string;
    environment?: Environment;
    readOnly: boolean;
    /** Whether changes can be held back until a commit. */
    transactions: boolean;
}

/** Everything these do goes through one place that can refuse it. Files over SSH and FTP do not, nor does a remote desktop. */
export const canBeReadOnly = (dbType: string) => ![DatabaseType.SSH, DatabaseType.FTP, DatabaseType.RDP].includes(dbType as DatabaseType);

/** Servers with a session that keeps changes until they are committed. */
export function hasTransactions(dbType: string): boolean {
    return ["postgres", "mssql"].includes(serverOf(dbType).family) || [DatabaseType.MYSQL, DatabaseType.MARIADB, DatabaseType.TIDB, DatabaseType.SINGLESTORE, DatabaseType.ORACLE].includes(dbType as DatabaseType);
}
