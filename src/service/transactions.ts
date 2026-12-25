import * as vscode from "vscode";
import type { Node } from "@/model/interface/node";
import { hasTransactions } from "@/shared/policy";
import type { Control } from "@/shared/writes";
import { RolledBack, type IConnection } from "./connect/connection";
import { ConnectionManager } from "./connectionManager";
import { connectionOf, policyOf, shorten } from "./guard";

interface Open {
    node: Node;
    connection: IConnection;
    /** What the server knows the connection by. Another one has another transaction. */
    session: unknown;
    /** What was changed in it. */
    statements: string[];
    lost?: boolean;
}

/** The state of the open transactions, by session, for the results page. */
export type OpenTransactions = Record<string, { changes: number; lost?: boolean }>;

/** Changes that are held back until somebody commits them. One per connection to a server. */
export class Transactions {

    private static open = new Map<string, Open>();
    private static item: vscode.StatusBarItem;
    private static changed = new vscode.EventEmitter<{ rolledBack?: string }>();
    static readonly onDidChange = Transactions.changed.event;

    static isOpen(node: Node) { return this.open.has(node.getConnectId()); }
    static ofConnection(connection: IConnection) { return [...this.open.values()].find(open => open.connection == connection); }
    static state(): OpenTransactions { return Object.fromEntries([...this.open].map(([id, { statements, lost }]) => [id, { changes: statements.length, lost }])); }

    static async begin(node: Node) {
        if (!hasTransactions(node.dbType)) throw new Error(`Transactions cannot be held open on ${node.dbType}.`);
        if (this.isOpen(node)) throw new Error("A transaction is open already. Commit it or roll it back first.");
        const connection = await ConnectionManager.getConnection(node);
        await new Promise<void>((resolve, reject) => connection.beginTransaction(error => error ? reject(error) : resolve()));
        this.started(node, connection);
    }

    /** Also for one that a statement has started. */
    static started(node: Node, connection: IConnection) {
        connection.inTransaction = true;
        this.open.set(node.getConnectId(), { node, connection, session: connection.session, statements: [] });
        this.show();
    }

    /** False when it was not confirmed. */
    static async end(node: Node, how: Exclude<Control, "begin">): Promise<boolean> {
        const id = node.getConnectId(), open = this.open.get(id);
        if (!open) throw new Error("There is no open transaction.");
        if (open.lost) { this.forget(id); return true; }
        if (how == "commit" && open.statements.length && policyOf(node).environment == "production" && await vscode.window.showWarningMessage(
            `This commits ${open.statements.length} ${open.statements.length == 1 ? "change" : "changes"} on production.`, { modal: true, detail: `${connectionOf(node).label}\n\n${shorten(open.statements)}` }, "Commit") != "Commit") return false;
        if (this.isGone(open)) { this.lose(id); throw lostError(); }
        try { await open.connection[how](); } catch (error) {
            if (error instanceof RolledBack || how == "rollback") this.forget(id, true);
            if (how == "rollback") ConnectionManager.removeConnection(id); // whatever state it is in, the server ends it
            throw error;
        }
        this.forget(id, how == "rollback");
        return true;
    }

    static wrote(connection: IConnection, statements: string[]) {
        const open = this.ofConnection(connection);
        if (!open) return;
        open.statements.push(...statements);
        this.show();
    }

    /** Throws when the connection with the open transaction is gone: the next statement would be kept at once, on a new one. */
    static check(id: string) {
        const open = this.open.get(id);
        if (!open || !open.lost && !this.isGone(open)) return;
        this.lose(id);
        throw lostError();
    }

    /** Once the user was told. */
    static acknowledge(node: Node, error: unknown) {
        if (error instanceof LostTransaction) this.forget(node.getConnectId());
    }

    /** The connections were closed on purpose, and what was open went with them. */
    static closed(belongs: (id: string) => boolean) {
        for (const [id, { statements, node }] of this.open) {
            if (!belongs(id)) continue;
            this.forget(id);
            if (statements.length) vscode.window.showWarningMessage(`The open transaction on ${connectionOf(node).label} was rolled back, because its connection was closed.`);
        }
    }

    /** Asks what to do with the only open one, or with one of them. */
    static async finish(how?: Exclude<Control, "begin">) {
        const all = [...this.open.values()], label = ({ node }: Open) => [connectionOf(node).label, node.database ?? node.schema].filter(Boolean).join(" › ");
        if (!all.length) throw new Error("There is no open transaction.");
        const picked = all.length == 1 ? all[0] : (await vscode.window.showQuickPick(all.map(open => ({ label: label(open), description: changesOf(open), open })), { placeHolder: "Transaction" }))?.open;
        if (!picked) return;
        const COMMIT = "Commit", ROLLBACK = "Roll back";
        const answer = how ?? { [COMMIT]: "commit", [ROLLBACK]: "rollback" }[(await vscode.window.showQuickPick([{ label: COMMIT, description: changesOf(picked) }, { label: ROLLBACK }], { placeHolder: label(picked) }))?.label];
        if (answer) await this.end(picked.node, answer as Exclude<Control, "begin">);
    }

    private static isGone = ({ connection, session }: Open) => !connection.isAlive() || connection.session != session;

    private static lose(id: string) {
        this.open.get(id).lost = true;
        this.show();
    }

    private static forget(id: string, rolledBack = false) {
        const open = this.open.get(id);
        if (!open) return;
        open.connection.inTransaction = false;
        this.open.delete(id);
        this.show(rolledBack ? id : undefined);
    }

    private static show(rolledBack?: string) {
        const all = [...this.open.values()];
        if (all.length) {
            this.item ??= vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
            this.item.command = "corvusDB.transaction.finish";
            this.item.text = `$(git-commit) ${all.length == 1 ? `Transaction on ${connectionOf(all[0].node).label}: ${changesOf(all[0])}` : `${all.length} open transactions`}`;
            this.item.tooltip = "Nothing of it is kept until you commit. Click to commit or roll back.";
            this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
            this.item.show();
        } else this.item?.hide();
        this.changed.fire({ rolledBack });
    }
}

const changesOf = ({ statements, lost }: Open) => lost ? "lost" : statements.length ? `${statements.length} ${statements.length == 1 ? "change" : "changes"}` : "no changes yet";

class LostTransaction extends Error { }
const lostError = () => new LostTransaction("The connection was lost, and the server rolled back the open transaction. Nothing of it was kept, and this statement was not run.");
