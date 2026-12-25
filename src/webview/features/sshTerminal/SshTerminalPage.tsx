import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import "./sshTerminal.css";
import { toHost, type HostMessage } from "../../app/host";
import { useAppDispatch } from "../../app/store";
import { IconButton, Input } from "../../ui";
import { cx } from "../../ui/cx";

const COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];

/** The terminal colors of the user's theme. */
function theme(): ITheme {
    const style = getComputedStyle(document.documentElement);
    const color = (name: string) => style.getPropertyValue(`--vscode-${name}`) || undefined;
    const title = (name: string) => name[0].toUpperCase() + name.slice(1);
    return {
        foreground: color("terminal-foreground") ?? color("foreground"), background: color("terminal-background") ?? color("editor-background"),
        cursor: color("terminalCursor-foreground") ?? color("editorCursor-foreground"), selectionBackground: color("terminal-selectionBackground"),
        ...Object.fromEntries(COLORS.flatMap(name => [[name, color(`terminal-ansi${title(name)}`)], [`bright${title(name)}`, color(`terminal-ansiBright${title(name)}`)]])),
    };
}

/** The stream of the shell goes straight into xterm: it is not state, and the store would only slow it down. */
export default function SshTerminalPage() {
    const dispatch = useAppDispatch();
    const container = useRef<HTMLDivElement>(null);
    const search = useRef<{ find: (text: string, back?: boolean) => void; close: () => void }>(null);
    const [status, setStatus] = useState({ text: "Connecting…", state: "" });
    const [needle, setNeedle] = useState<string | null>(null);

    useEffect(() => {
        const send = (type: string, content?: unknown) => dispatch(toHost(type, content));
        const terminal = new Terminal({ theme: theme(), cursorStyle: "bar", cursorBlink: true, scrollback: 10_000, rightClickSelectsWord: false, fontFamily: getComputedStyle(document.body).getPropertyValue("--vscode-editor-font-family") || "monospace" });
        const fit = new FitAddon(), finder = new SearchAddon();
        terminal.loadAddon(fit);
        terminal.loadAddon(finder);
        terminal.loadAddon(new WebLinksAddon((_, uri) => send("openLink", uri)));
        terminal.open(container.current!);
        terminal.onData(data => send("data", data));
        search.current = { find: (text, back) => back ? finder.findPrevious(text) : finder.findNext(text), close: () => { finder.clearDecorations(); terminal.focus(); } };

        const paste = async () => terminal.paste(await navigator.clipboard.readText());
        const copy = () => { navigator.clipboard.writeText(terminal.getSelection()); terminal.clearSelection(); };
        terminal.attachCustomKeyEventHandler(event => {
            const command = event.metaKey || event.ctrlKey && !event.altKey;
            if (!command || event.type != "keydown") return true;
            if (event.key == "f") setNeedle("");
            else if (event.key == "c" && terminal.hasSelection()) copy();
            else if (event.key == "v") paste();
            else return true;
            event.preventDefault();
            return false;
        });
        const menu = (event: MouseEvent) => { event.preventDefault(); if (terminal.hasSelection()) copy(); else paste(); };
        const resize = () => { fit.fit(); send("resize", { cols: terminal.cols, rows: terminal.rows }); };
        const receive = ({ data: { type, content } }: MessageEvent<HostMessage>) => {
            const text = String(content ?? "");
            switch (type) {
                case "terminalConfig":
                    terminal.options.fontSize = (content as { fontSize: number }).fontSize;
                    fit.fit();
                    terminal.focus();
                    send("initTerminal", { cols: terminal.cols, rows: terminal.rows });
                    break;
                case "connecting": case "data": terminal.write(text); break;
                case "path": send("data", `cd ${/^[\w./~-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`}\n`); break;
                case "status": setStatus({ text: "Connected", state: "on" }); resize(); break;
                case "ssherror": case "error": setStatus({ text, state: "off" }); break;
            }
        };
        const observer = new ResizeObserver(resize);
        const element = container.current!;
        element.addEventListener("contextmenu", menu);
        addEventListener("message", receive);
        observer.observe(element);
        return () => { observer.disconnect(); removeEventListener("message", receive); element.removeEventListener("contextmenu", menu); terminal.dispose(); };
    }, [dispatch]);

    return (
        <main className="ssh">
            {needle != null && (
                <form className="ssh-search with-button" onSubmit={event => { event.preventDefault(); search.current?.find(needle); }} onKeyDown={event => { if (event.key == "Escape") { setNeedle(null); search.current?.close(); } }}>
                    <Input autoFocus icon="search" aria-label="Find" placeholder="Find" value={needle} onChange={text => { setNeedle(text); search.current?.find(text); }} />
                    <IconButton icon="arrow-up" label="Previous" onClick={() => search.current?.find(needle, true)} />
                    <IconButton icon="arrow-down" label="Next" onClick={() => search.current?.find(needle)} />
                    <IconButton icon="close" label="Close" onClick={() => { setNeedle(null); search.current?.close(); }} />
                </form>
            )}
            <div ref={container} className="ssh-screen" />
            <footer className={cx(status.state)}><i />{status.text}</footer>
        </main>
    );
}
