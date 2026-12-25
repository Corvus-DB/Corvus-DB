import includes from "lodash/includes";
import trimEnd from "lodash/trimEnd";
import tokenTypes, { FormatConfig, Token } from "./tokenTypes";
import Tokenizer from "./Tokenizer";
import Indentation from "./Indentation";
import InlineBlock from "./InlineBlock";
import Params from "./Params";

export default class Formatter {
    private cfg: FormatConfig;
    private indentation: Indentation;
    private inlineBlock: InlineBlock;
    private params: Params;
    private previousReservedWord: Partial<Token>;
    private tokens: Token[];
    private index: number;

    /**
     * @param {Object} cfg
     *   @param {Object} cfg.indent
     *   @param {Object} cfg.params
     * @param {Tokenizer} tokenizer
     */
    constructor(cfg: FormatConfig, private tokenizer: Tokenizer) {
        this.cfg = cfg || {};
        this.indentation = new Indentation(this.cfg.indent);
        this.inlineBlock = new InlineBlock();
        this.params = new Params(this.cfg.params);
        this.previousReservedWord = {};
        this.tokens = [];
        this.index = 0;
    }

    /**
     * Formats whitespaces in a SQL string to make it easier to read.
     *
     * @param {String} query The SQL query string
     * @return {String} formatted query
     */
    format(query: string): string {
        this.tokens = this.tokenizer.tokenize(query);
        if (this.cfg.uppercase) this.tokens.forEach((token, i) => {
            const after = this.tokens.slice(i + 1).find(({ type }) => type != tokenTypes.WHITESPACE), before = this.tokens.slice(0, i).findLast(({ type }) => type != tokenTypes.WHITESPACE);
            if (token.type.startsWith(tokenTypes.RESERVED) && before?.value != "." && after?.value != ".") token.value = token.value.toUpperCase(); // t.date is a column
        });
        const formattedQuery = this.getFormattedQueryFromTokens();

        return formattedQuery.trim();
    }

    private getFormattedQueryFromTokens(): string {
        let formattedQuery = "";

        this.tokens.forEach((token, index) => {
            this.index = index;

            if (token.type === tokenTypes.WHITESPACE) {
                // ignore (we do our own whitespace formatting)
            }
            else if (token.type === tokenTypes.LINE_COMMENT) {
                formattedQuery = this.formatLineComment(token, formattedQuery);
            }
            else if (token.type === tokenTypes.BLOCK_COMMENT) {
                formattedQuery = this.formatBlockComment(token, formattedQuery);
            }
            else if (token.type === tokenTypes.RESERVED_TOPLEVEL) {
                formattedQuery = this.formatToplevelReservedWord(token, formattedQuery);
                this.previousReservedWord = token;
            }
            else if (token.type === tokenTypes.RESERVED_NEWLINE) {
                formattedQuery = this.formatNewlineReservedWord(token, formattedQuery);
                this.previousReservedWord = token;
            }
            else if (token.type === tokenTypes.RESERVED) {
                formattedQuery = this.formatWithSpaces(token, formattedQuery);
                this.previousReservedWord = token;
            }
            else if (token.type === tokenTypes.OPEN_PAREN) {
                formattedQuery = this.formatOpeningParentheses(token, formattedQuery);
            }
            else if (token.type === tokenTypes.CLOSE_PAREN) {
                formattedQuery = this.formatClosingParentheses(token, formattedQuery);
            }
            else if (token.type === tokenTypes.PLACEHOLDER) {
                formattedQuery = this.formatPlaceholder(token, formattedQuery);
            }
            else if (token.value === ",") {
                formattedQuery = this.formatComma(token, formattedQuery);
            }
            else if (token.value === ":") {
                formattedQuery = this.formatWithSpaceAfter(token, formattedQuery);
            }
            else if (token.value === ".") {
                formattedQuery = this.formatWithoutSpaces(token, formattedQuery);
            }
            else if (token.value === ";") {
                formattedQuery = this.formatQuerySeparator(token, formattedQuery);
            }
            else {
                formattedQuery = this.formatWithSpaces(token, formattedQuery);
            }
        });
        return formattedQuery;
    }

    private formatLineComment(token: Token, query: string): string {
        return this.addNewline(query + token.value);
    }

    private formatBlockComment(token: Token, query: string): string {
        return this.addNewline(this.addNewline(query) + this.indentComment(token.value));
    }

    private indentComment(comment: string): string {
        return comment.replace(/\n/g, "\n" + this.indentation.getIndent());
    }

    private formatToplevelReservedWord(token: Token, query: string): string {
        this.indentation.decreaseTopLevel();

        query = this.addNewline(query);

        this.indentation.increaseToplevel();

        query += this.equalizeWhitespace(token.value);
        return this.addNewline(query);
    }

    private formatNewlineReservedWord(token: Token, query: string): string {
        return this.addNewline(query) + this.equalizeWhitespace(token.value) + " ";
    }

    // Replace any sequence of whitespace characters with single space
    private equalizeWhitespace(string: string): string {
        return string.replace(/\s+/g, " ");
    }

    // Opening parentheses increase the block indent level and start a new line
    private formatOpeningParentheses(token: Token, query: string): string {
        // Take out the preceding space unless there was whitespace there in the original query
        // or another opening parens or line comment
        const preserveWhitespaceFor = [
            tokenTypes.WHITESPACE,
            tokenTypes.OPEN_PAREN,
            tokenTypes.LINE_COMMENT,
        ];
        if (!includes(preserveWhitespaceFor, this.previousToken().type)) {
            query = trimEnd(query);
        }
        query += token.value;

        this.inlineBlock.beginIfPossible(this.tokens, this.index);

        if (!this.inlineBlock.isActive()) {
            this.indentation.increaseBlockLevel();
            query = this.addNewline(query);
        }
        return query;
    }

    // Closing parentheses decrease the block indent level
    private formatClosingParentheses(token: Token, query: string): string {
        if (this.inlineBlock.isActive()) {
            this.inlineBlock.end();
            return this.formatWithSpaceAfter(token, query);
        }
        else {
            this.indentation.decreaseBlockLevel();
            return this.formatWithSpaces(token, this.addNewline(query));
        }
    }

    private formatPlaceholder(token: Token, query: string): string {
        return query + this.params.get(token) + " ";
    }

    // Commas start a new line (unless within inline parentheses or SQL "LIMIT" clause)
    private formatComma(token: Token, query: string): string {
        query = this.trimTrailingWhitespace(query) + token.value + " ";

        if (this.inlineBlock.isActive()) {
            return query;
        }
        else if (/^LIMIT$/i.test(this.previousReservedWord.value)) {
            return query;
        }
        else {
            return this.addNewline(query);
        }
    }

    private formatWithSpaceAfter(token: Token, query: string): string {
        return this.trimTrailingWhitespace(query) + token.value + " ";
    }

    private formatWithoutSpaces(token: Token, query: string): string {
        return this.trimTrailingWhitespace(query) + token.value;
    }

    private formatWithSpaces(token: Token, query: string): string {
        return query + token.value + " ";
    }

    private formatQuerySeparator(token: Token, query: string): string {
        return this.trimTrailingWhitespace(query) + token.value + "\n";
    }

    private addNewline(query: string): string {
        return trimEnd(query) + "\n" + this.indentation.getIndent();
    }

    private trimTrailingWhitespace(query: string): string {
        if (this.previousNonWhitespaceToken().type === tokenTypes.LINE_COMMENT) {
            return trimEnd(query) + "\n";
        }
        else {
            return trimEnd(query);
        }
    }

    private previousNonWhitespaceToken(): Partial<Token> {
        let n = 1;
        while (this.previousToken(n).type === tokenTypes.WHITESPACE) {
            n++;
        }
        return this.previousToken(n);
    }

    private previousToken(offset = 1): Partial<Token> {
        return this.tokens[this.index - offset] || {};
    }
}
