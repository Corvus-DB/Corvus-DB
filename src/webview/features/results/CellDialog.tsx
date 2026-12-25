import { useMemo, useState } from "react";
import { blobOf, fileOf, kindOf, problemOf, sizeOf, type ColumnInput } from "@/shared/cells";
import { linkOf } from "@/shared/links";
import { toHost } from "../../app/host";
import { useAppDispatch } from "../../app/store";
import { Button, Checkbox, Dialog, Input, Notice, Tabs } from "../../ui";
import { cellText, distinctValues } from "./rows";
import { cellsEdited, cellsOf, fillCells, filledCells, isEditable, refine, refusal, selectInputs, valueAt, type ResultTab } from "./slice";
import { ValueInput } from "./ValueInput";

type Look = "value" | "text" | "json" | "hex" | "image";

/** A value on its own, to read and to change: in the editor of its type, as text, bytes or a picture. */
export function CellDialog({ tab, row, column, many, onClose }: { tab: ResultTab; row: number; column: string; /** What is entered goes into all selected cells. */ many?: boolean; onClose: () => void }) {
    const dispatch = useAppDispatch(), value = valueAt(tab, row, column), input = selectInputs(tab).get(column), type = kindOf(input, value), blob = type == "bytes" ? blobOf(value) ?? [] : undefined;
    const open = (isEditable(tab) || tab.added.includes(row)) && !refusal(tab, row, column);
    const bytes = useMemo(() => blob ? Uint8Array.from(blob) : new TextEncoder().encode(cellText(value)), [value]); // eslint-disable-line react-hooks/exhaustive-deps -- made of the value
    const image = useMemo(() => imageOf(value, blob && bytes), [value, bytes]); // eslint-disable-line react-hooks/exhaustive-deps
    const before = value == null ? null : cellText(value), isDocument = type == "json" || type == "array", own = !isDocument && type != "text" && type != "other" && type != "number" && type != "bytes";
    const tabs = [...own ? [{ id: "value" as const, label: "Value" }] : [], ...isDocument ? [{ id: "json" as const, label: "JSON" }] : [], ...blob ? [] : [{ id: "text" as const, label: "Text" }], ...image ? [{ id: "image" as const, label: "Image" }] : [], ...value == null ? [] : [{ id: "hex" as const, label: "Hex" }]];
    const [look, setLook] = useState<Look | undefined>(image ? "image" : tabs[0]?.id), [text, setText] = useState(before), [error, setError] = useState<string>();
    const writes = open && !blob, count = many ? cellsOf(filledCells(tab)).length : 1, title = blob && value != null ? `${column} · ${fileOf(blob).label}, ${sizeOf(bytes.length)}` : column;
    const submit = () => {
        if (writes && text !== before) {
            const problem = problemOf(input?.kind ?? type, text); // a text may hold broken json, a json column not
            if (problem) { setError(problem); return; }
            dispatch(many ? fillCells(tab.id, text) : cellsEdited({ id: tab.id, edits: [{ row, column, value: text }] }));
        }
        onClose();
    };
    return (
        <Dialog wide title={title} submitLabel={!writes ? "Done" : count > 1 ? `Apply to ${count} cells` : "Apply"} onClose={onClose} onSubmit={submit}
            actions={linkOf(text) ? <Button icon="link-external" onClick={() => dispatch(toHost("openLink", linkOf(text)))}>Open link</Button> : blob && value != null && <Button icon="cloud-download" onClick={() => dispatch(toHost("saveCell", { name: column, value: { type: "Buffer", data: blob } }, tab.id))}>Download…</Button>}>
            <Tabs tabs={tabs} active={look!} onChange={setLook} />
            {error && <Notice kind="error">{error}</Notice>}
            {look == "hex" ? <pre className="hex">{dump(bytes)}</pre>
                : look == "image" ? <img className="cell-image" src={image!} alt={column} />
                    : look == "json" ? <div className="cell-json"><ValueInput autoFocus input={{ ...PLAIN, ...input, kind: "json", filled: undefined }} label={column} value={text} readOnly={!writes} onChange={next => { setText(next ?? (input?.nullable == false ? "" : null)); setError(undefined); }} /></div>
                        : look == "value" ? <ValueInput autoFocus input={{ ...PLAIN, ...input, kind: type }} label={column} value={text} readOnly={!writes} onChange={next => setText(next ?? null)} />
                            : look == "text" ? <textarea className="input cell-text" aria-label={column} readOnly={!writes} placeholder={value == null ? "NULL" : undefined} spellCheck={false} value={text ?? ""} onChange={event => { setText(event.target.value); setError(undefined); }} />
                                : <p className="muted">NULL</p>}
        </Dialog>
    );
}
const PLAIN: ColumnInput = { kind: "text", zoned: false, required: false, nullable: true, empty: "" };

function imageOf(value: unknown, bytes?: Uint8Array): string | null {
    const text = !bytes && typeof value == "string" ? value.trim() : "";
    if (text.startsWith("data:image/")) return text;
    if (/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) return `data:image/svg+xml,${encodeURIComponent(text)}`;
    const type = bytes && fileOf([...bytes.subarray(0, 4)]).image;
    if (!type) return null;
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(binary)}`;
}

/** Offset, bytes and characters. ponytail: the first 64 KB, the file export has the rest. */
function dump(bytes: Uint8Array): string {
    const lines = [], end = Math.min(bytes.length, 65536);
    for (let at = 0; at < end; at += 16) {
        const line = [...bytes.subarray(at, at + 16)];
        lines.push(`${at.toString(16).padStart(8, "0")}  ${line.map(byte => byte.toString(16).padStart(2, "0")).join(" ").padEnd(48)} ${line.map(byte => byte > 31 && byte < 127 ? String.fromCharCode(byte) : ".").join("")}`);
    }
    return lines.join("\n") + (end < bytes.length ? `\n… ${(bytes.length - end).toLocaleString()} more bytes` : "");
}

/** Filters by some of the values that a column has on this page. */
export function ValuesDialog({ tab, column, onClose }: { tab: ResultTab; column: string; onClose: () => void }) {
    const dispatch = useAppDispatch(), all = useMemo(() => distinctValues(tab.result!.rows, column), [tab.result, column]);
    const [chosen, setChosen] = useState<ReadonlySet<string | null>>(() => {
        try { const now = JSON.parse(tab.filters[column] || "[]"); return new Set(Array.isArray(now) ? now : []); } catch { return new Set(); }
    });
    const [search, setSearch] = useState("");
    const found = all.filter(({ value }) => (value ?? "NULL").toLowerCase().includes(search.toLowerCase())), shown = found.slice(0, 500);
    const set = (values: (string | null)[], on: boolean) => setChosen(new Set(on ? [...chosen, ...values] : [...chosen].filter(value => !values.includes(value))));
    const ticked = found.filter(({ value }) => chosen.has(value)).length;
    return (
        <Dialog title={`Filter by ${column}`} submitLabel="Filter" onClose={onClose} onSubmit={() => {
            dispatch(refine(tab.id, { filters: { ...tab.filters, [column]: chosen.size ? JSON.stringify([...chosen]) : "" } }));
            onClose();
        }}>
            <Input icon="search" type="search" placeholder="Find a value" value={search} onChange={setSearch} />
            <div className="value-list">
                <Checkbox label={<strong>All {found.length} values</strong>} checked={!!found.length && ticked == found.length} indeterminate={ticked > 0 && ticked < found.length} onChange={on => set(found.map(({ value }) => value), on)} />
                {shown.map(({ value, count }) => <Checkbox key={value ?? "\0"} checked={chosen.has(value)} onChange={on => set([value], on)} label={<><span className={value == null ? "muted" : ""}>{value == null ? "NULL" : value.slice(0, 80) || "(empty)"}</span> <small className="muted">{count}</small></>} />)}
                {found.length > shown.length && <p className="muted">Search to see the other {found.length - shown.length}.</p>}
            </div>
        </Dialog>
    );
}
