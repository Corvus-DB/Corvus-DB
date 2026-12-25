/**
 * Constants for token types
 */
const tokenTypes = {
    WHITESPACE: "whitespace",
    WORD: "word",
    STRING: "string",
    RESERVED: "reserved",
    RESERVED_TOPLEVEL: "reserved-toplevel",
    RESERVED_NEWLINE: "reserved-newline",
    OPERATOR: "operator",
    OPEN_PAREN: "open-paren",
    CLOSE_PAREN: "close-paren",
    LINE_COMMENT: "line-comment",
    BLOCK_COMMENT: "block-comment",
    NUMBER: "number",
    PLACEHOLDER: "placeholder"
};

export default tokenTypes;

export interface Token {
    type: string;
    value: string;
    key?: string;
}

export interface FormatConfig {
    language?: string;
    indent?: string;
    params?: any;
    /** Writes keywords in capitals. */
    uppercase?: boolean;
}
