import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

/** CodeMirror in the colors of VS Code. */
export const look = [
    EditorView.theme({
        "&": { color: "var(--vscode-input-foreground)" }, "&.cm-editor": { height: "100%" }, // the box for the suggestions, at the end of the page, has the theme too
        "&.cm-focused": { outline: "none" }, ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.5" }, ".cm-content": { caretColor: "var(--vscode-editorCursor-foreground)" },
        ".cm-cursor": { borderLeftColor: "var(--vscode-editorCursor-foreground)" },
        ".cm-gutters": { color: "var(--vscode-editorLineNumber-foreground)", backgroundColor: "transparent", border: "0" },
        ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--vscode-foreground) 5%, transparent)" },
        "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--vscode-editor-selectionBackground)" },
        ".cm-foldPlaceholder": { color: "inherit", backgroundColor: "var(--surface)", borderColor: "var(--line)" },
        ".cm-panels, .cm-tooltip": { color: "var(--vscode-editorWidget-foreground)", backgroundColor: "var(--vscode-editorWidget-background)", border: "1px solid var(--line)" },
        ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--mono)", maxHeight: "14em" }, ".cm-tooltip-autocomplete > ul > li[aria-selected]": { color: "var(--vscode-editorSuggestWidget-selectedForeground, inherit)", background: "var(--vscode-editorSuggestWidget-selectedBackground, var(--vscode-list-activeSelectionBackground))" },
        ".cm-completionDetail": { fontStyle: "normal", opacity: ".65" }, ".cm-completionMatchedText": { textDecoration: "none", color: "var(--vscode-editorSuggestWidget-highlightForeground, var(--vscode-textLink-foreground))" },
        ".cm-searchMatch": { backgroundColor: "var(--vscode-editor-findMatchHighlightBackground)" }, ".cm-textfield, .cm-button": { color: "inherit", background: "var(--vscode-input-background)", borderColor: "var(--line)" },
    }),
    syntaxHighlighting(HighlightStyle.define([
        { tag: tags.propertyName, color: "var(--vscode-symbolIcon-propertyForeground, var(--vscode-textLink-foreground))" }, { tag: tags.string, color: "var(--vscode-debugTokenExpression-string)" },
        { tag: tags.number, color: "var(--vscode-debugTokenExpression-number)" }, { tag: [tags.bool, tags.null], color: "var(--vscode-debugTokenExpression-boolean)" },
        { tag: [tags.keyword, tags.typeName], color: "var(--vscode-symbolIcon-keywordForeground, var(--vscode-debugTokenExpression-name))" }, { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
    ])),
];
