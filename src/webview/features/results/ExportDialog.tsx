import { useState } from "react";
import { toHost } from "../../app/host";
import { useAppDispatch } from "../../app/store";
import { Button, Checkbox, Dialog, FieldRow, Select } from "../../ui";
import { selectColumns, selectVisibleRows, tabChanged, type ResultTab } from "./slice";

const TYPES = [{ value: "csv", label: "CSV" }, { value: "xlsx", label: "Excel (.xlsx)" }, { value: "json", label: "JSON" }, { value: "sql", label: "SQL inserts" }, { value: "markdown", label: "Markdown" }, { value: "parquet", label: "Parquet" }];
const DELIMITERS = [{ value: ",", label: "Comma" }, { value: ";", label: "Semicolon" }, { value: "\t", label: "Tab" }];
const ENCODINGS = [{ value: "utf8", label: "UTF-8" }, { value: "utf8bom", label: "UTF-8 for Excel" }, { value: "gbk", label: "GBK" }];

export function ExportDialog({ tab, onClose }: { tab: ResultTab; onClose: () => void }) {
    const dispatch = useAppDispatch(), { readonly, rows } = tab.result!, saved = selectVisibleRows(tab).filter(row => row < rows.length);
    const [type, setType] = useState("csv"), [delimiter, setDelimiter] = useState(","), [encoding, setEncoding] = useState("utf8");
    const [scope, setScope] = useState(tab.selected.length ? "selected" : readonly ? "page" : "all"), [header, setHeader] = useState(true), [flipped, setFlipped] = useState(false), [shown, setShown] = useState(true);
    const isBinary = type == "xlsx" || type == "parquet";
    const scopes = [...readonly ? [] : [{ value: "all", label: "Every row of the query" }], { value: "page", label: `The ${saved.length} rows shown here` }, ...tab.selected.length ? [{ value: "selected", label: `The ${tab.selected.length} selected rows` }] : []];
    const send = (to: "file" | "editor" | "clipboard") => {
        dispatch(tabChanged({ id: tab.id, exporting: true }));
        dispatch(toHost("export", {
            type, to, delimiter, encoding, header, flipped, unlimited: scope == "all", columns: shown ? selectColumns(tab) : undefined,
            rows: scope == "selected" ? saved.filter(row => tab.selected.includes(row)) : saved,
        }, tab.id));
        onClose();
    };
    return (
        <Dialog title="Export" submitLabel="Save to a file…" onClose={onClose} onSubmit={() => send("file")} actions={!isBinary && <>
            <Button icon="copy" onClick={() => send("clipboard")}>Copy</Button>
            <Button icon="go-to-file" onClick={() => send("editor")}>Open in an editor</Button>
        </>}>
            <div className="fields two">
                <FieldRow label="Format">{id => <Select id={id} value={type} onChange={setType} options={TYPES} />}</FieldRow>
                <FieldRow label="Rows">{id => <Select id={id} value={scope} onChange={setScope} options={scopes} />}</FieldRow>
                {type == "csv" && <FieldRow label="Between the values">{id => <Select id={id} value={delimiter} onChange={setDelimiter} options={DELIMITERS} />}</FieldRow>}
                {!isBinary && <FieldRow label="Encoding of the file">{id => <Select id={id} value={encoding} onChange={setEncoding} options={ENCODINGS} />}</FieldRow>}
            </div>
            {isBinary && <p className="muted">This format is not text, so it can only be saved to a file.</p>}
            <Checkbox checked={shown} onChange={setShown} label="Only the columns shown, in this order" />
            {(type == "csv" || type == "xlsx") && <Checkbox checked={header} onChange={setHeader} label="Column names in the first line" />}
            {type != "sql" && type != "parquet" && <Checkbox checked={flipped} onChange={setFlipped} label="Rows as columns" />}
        </Dialog>
    );
}
