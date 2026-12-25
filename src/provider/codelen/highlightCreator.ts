import { ConfigKey } from '@/common/constants';
import { Global } from '@/common/global';
import * as vscode from 'vscode';
import { SQLParser } from '../parser/sqlParser';

/** Marks the statement the cursor is in. */
export class HighlightCreator implements vscode.Disposable {

    private readonly color = vscode.window.createTextEditorDecorationType({
        light: { backgroundColor: '#5B8DDE20' },
        dark: { backgroundColor: '#0AAAF420' },
    });
    private timer: NodeJS.Timeout;
    private readonly parts: vscode.Disposable[];

    constructor() {
        this.parts = [
            this.color,
            vscode.window.onDidChangeActiveTextEditor(editor => this.schedule(editor)),
            vscode.workspace.onDidChangeTextDocument(({ document }) => { if (document == vscode.window.activeTextEditor?.document) this.schedule(vscode.window.activeTextEditor); }),
            vscode.window.onDidChangeTextEditorSelection(({ textEditor }) => this.schedule(textEditor)),
        ];
        this.schedule(vscode.window.activeTextEditor);
    }

    /** Once for a burst of keys. */
    private schedule(editor?: vscode.TextEditor) {
        if (editor?.document.languageId != 'sql') return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.update(editor), 50);
    }

    private update(editor: vscode.TextEditor) {
        if (!Global.getConfig(ConfigKey.HIGHLIGHT_SQL_BLOCK)) return;
        const block = editor.selection.isEmpty && SQLParser.parseBlockSingle(editor.document, editor.selection.active);
        editor.setDecorations(this.color, block ? [block.range] : editor.selections.filter(selection => !selection.isEmpty));
    }

    dispose() {
        clearTimeout(this.timer);
        this.parts.forEach(part => part.dispose());
    }

}
