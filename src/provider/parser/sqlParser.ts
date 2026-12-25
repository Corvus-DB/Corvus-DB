import { DelimiterHolder } from '@/service/common/delimiterHolder';
import { ConnectionManager } from '@/service/connectionManager';
import * as vscode from 'vscode';
import { SQLBlock } from './sqlBlcok';
import { isSpace, TokenContext } from './tokenContext';

interface Parsed { version: number; delimiter: string; blocks: SQLBlock[] }

export class SQLParser {

    private static parsed = new WeakMap<vscode.TextDocument, Parsed>();

    /** The statement at a position, or the next one, or the last one. */
    public static parseBlockSingle(document: vscode.TextDocument, position: vscode.Position): SQLBlock | undefined {
        const blocks = this.parseBlocks(document);
        return blocks.find(({ range }) => range.contains(position) || range.start.line > position.line) ?? blocks.at(-1);
    }

    /** Code lenses, symbols, the highlight and the completion all ask for the same document: it is parsed once per change. */
    public static parseBlocks(document: vscode.TextDocument): SQLBlock[] {
        const delimiter = this.getDelimter(), { version } = document;
        let parsed = this.parsed.get(document);
        if (!parsed || parsed.version !== version || parsed.delimiter != delimiter) {
            this.parsed.set(document, parsed = { version, delimiter, blocks: this.parse(document, delimiter) });
        }
        return parsed.blocks;
    }

    private static parse(document: vscode.TextDocument, delimter: string): SQLBlock[] {

        const blocks: SQLBlock[] = []
        let lastLineLength: number;
        const context = { inSingleQuoteString: false, inDoubleQuoteString: false, inComment: false, sql: '', start: null }
        let tokenContext = new TokenContext()

        const lineCount = Math.min(document.lineCount, 5000);
        for (var i = 0; i < lineCount; i++) {
            var text = document.lineAt(i).text
            lastLineLength = text.length;
            for (let j = 0; j < text.length; j++) {
                const ch = text.charAt(j);
                // comment check
                if (ch == '*' && text.charAt(j + 1) == '/') {
                    j++;
                    context.inComment = false;
                    continue;
                }
                if (context.inComment) continue;
                // string check
                if (ch == `'`) {
                    context.inSingleQuoteString = !context.inSingleQuoteString;
                } else if (ch == `"`) {
                    context.inDoubleQuoteString = !context.inDoubleQuoteString;
                }
                const inString = context.inSingleQuoteString || context.inDoubleQuoteString;
                if (!inString) {
                    // line comment
                    if (ch == '-' && text.charAt(j + 1) == '-') break;
                    // block comment start
                    if (ch == '/' && text.charAt(j + 1) == '*') {
                        j++;
                        context.inComment = true;
                        continue;
                    }
                    // check sql end 
                    if (ch == delimter) {
                        if (!context.start) continue;
                        tokenContext.endToken(i, j)
                        const range = new vscode.Range(context.start, new vscode.Position(i, j + 1));
                        const block: SQLBlock = { sql: context.sql, range, tokens: tokenContext.tokens, scopes: tokenContext.scopes };
                        blocks.push(block);
                        context.sql = ''
                        context.start = null
                        tokenContext = new TokenContext()
                        continue;
                    }
                }

                tokenContext.appendChar(i, j, ch)

                if (!context.start) {
                    if (isSpace(ch)) continue;
                    context.start = new vscode.Position(i, j)
                }
                context.sql = context.sql + ch;
            }
            if (context.sql) {
                context.sql = context.sql + '\n';
                tokenContext.appendChar(i, text.length, '\n')
            }

        }

        // if end withtout delimter
        if (context.start) {
            const range = new vscode.Range(context.start, new vscode.Position(lineCount, lastLineLength));
            const block: SQLBlock = { sql: context.sql, range, tokens: tokenContext.tokens, scopes: tokenContext.scopes };
            blocks.push(block)
        }

        return blocks

    }
    private static getDelimter() {

        const node = ConnectionManager.tryGetConnection()
        if (node) {
            return DelimiterHolder.get(node.getConnectId()).replace(/\\/g, '')
        }
        return ";";
    }

}
