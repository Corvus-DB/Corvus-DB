import { DelimiterHolder } from "@/service/common/delimiterHolder";
import { ConnectionManager } from "@/service/connectionManager";
import { DatabaseType } from "@/shared/servers";
import { statementsAt } from "@/shared/sql";
import { withoutComments } from "@/shared/tokens";
import * as vscode from "vscode";

export interface SQLBlock { /** Without its comments. */ sql: string; range: vscode.Range }
interface Parsed { version: number; language: string; blocks: SQLBlock[] }

// ponytail: the lines after these have no buttons, and more of them would make the editor slow
const LINES = 5000;

export class SQLParser {

    private static parsed = new WeakMap<vscode.TextDocument, Parsed>();

    /** The statement at a position, or the one that ends on its line, or the next one, or the last one. */
    public static parseBlockSingle(document: vscode.TextDocument, position: vscode.Position): SQLBlock | undefined {
        const blocks = this.parseBlocks(document), { line, character } = position;
        return blocks.find(({ range }) => range.contains(position))
            ?? blocks.findLast(({ range: { end } }) => end.line == line && end.character < character)
            ?? blocks.find(({ range }) => range.start.line >= line) ?? blocks.at(-1);
    }

    /** Code lenses, symbols, the highlight and the completion all ask for the same document: it is parsed once per change. */
    public static parseBlocks(document: vscode.TextDocument): SQLBlock[] {
        const node = ConnectionManager.tryGetConnection(), dbType = node?.dbType ?? DatabaseType.MYSQL, delimiter = node ? DelimiterHolder.get(node.getConnectId()).replace(/\\/g, "") : ";";
        const { version } = document, language = `${dbType} ${delimiter}`;
        let parsed = this.parsed.get(document);
        if (parsed?.version !== version || parsed.language != language) {
            this.parsed.set(document, parsed = { version, language, blocks: this.parse(document, delimiter, dbType) });
        }
        return parsed.blocks;
    }

    private static parse(document: vscode.TextDocument, delimiter: string, dbType: string): SQLBlock[] {
        const text = document.getText(new vscode.Range(new vscode.Position(0, 0), new vscode.Position(LINES, 0)));
        // another delimiter takes the place of the semicolon, which then means nothing
        const cut = delimiter == ";" ? text : text.replaceAll(";", " ").replaceAll(delimiter, () => ";".padEnd(delimiter.length));
        return statementsAt(cut, dbType).map(({ from, to }) => ({ sql: withoutComments(text.slice(from, to), dbType), range: new vscode.Range(document.positionAt(from), document.positionAt(to)) }));
    }

}
