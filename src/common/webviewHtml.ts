import { readFileSync } from "fs";
import { join } from "path";
import { Uri, Webview } from "vscode";
import { Global } from "./global";

/** Sets up a webview with the react app in out/webview. Which page it shows is decided by the "route" message. */
export function loadApp(webview: Webview) {
    const root = Global.getExtPath("out", "webview");
    webview.options = { enableScripts: true, localResourceRoots: [Uri.file(root)] };
    const source = webview.cspSource;
    const policy = `default-src 'none'; script-src ${source}; style-src ${source} 'unsafe-inline'; font-src ${source} data:; img-src ${source} data:`;
    webview.html = readFileSync(join(root, "index.html"), "utf8")
        .replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`)
        .replace(/(src|href)="\.\//g, `$1="${webview.asWebviewUri(Uri.file(root))}/`);
}
