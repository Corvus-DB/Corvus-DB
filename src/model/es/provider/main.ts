import * as vscode from 'vscode';
import { EsUtil } from '../esUtil';
import type { ElasticCompletionItemProvider } from './ElasticCompletionItemProvider';
import type { ElasticMatch } from './ElasticMatch';

/** The JSON parser and the description of the REST API are only loaded for an Elasticsearch file. */
export function activeEs(context: vscode.ExtensionContext) {
    const languages = { language: 'es' };
    let completion: ElasticCompletionItemProvider;
    context.subscriptions.push(
        vscode.languages.registerCompletionItemProvider(languages, {
            provideCompletionItems: async (document, position) => {
                const { ElasticCompletionItemProvider } = await import('./ElasticCompletionItemProvider');
                return (completion ??= new ElasticCompletionItemProvider()).provideCompletionItems(document, position);
            }
        }, '/', '?', '&', '"'),
        vscode.languages.registerCodeLensProvider(languages, {
            provideCodeLenses: async () => (await import('./elasticCodeLenses')).elasticCodeLenses()
        }),
        vscode.commands.registerCommand('corvusDB.elastic.document', async (em: ElasticMatch) => (await import('./documentFinder')).DocumentFinder.open(em.Path.Text)),
        vscode.commands.registerCommand('corvusDB.elastic.execute', EsUtil.executeEsQueryFile),
        vscode.commands.registerCommand('corvusDB.elastic.lint', async (em: ElasticMatch) => {
            if (!em?.HasBody) return;
            const { stringify } = await import('comment-json');
            vscode.window.activeTextEditor.edit(editBuilder => editBuilder.replace(em.Body.Range, stringify(em.Body.obj, null, 2)));
        }),
    );
}
