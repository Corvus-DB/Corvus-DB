import { useState } from "react";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, Checkbox, DataTable, Dialog, Empty, Notice, type TableColumn } from "../../ui";
import { Choice, Tool } from "./shared";
import { planClosed, type ImportPlan, type SavedConnection } from "./slice";

const COLUMNS: TableColumn<SavedConnection>[] = [
    { id: "name", label: "Name", value: row => row.name }, { id: "type", label: "Server", value: row => row.type },
    { id: "host", label: "Host", value: row => row.host }, { id: "workspace", label: "Saved for", value: row => row.workspace ? "This workspace" : "Every workspace" },
];

export default function ConnectionsTool() {
    const dispatch = useAppDispatch();
    const { connections, plan } = useAppSelector(state => state.tools);
    const [left, setLeft] = useState<ReadonlySet<string | number>>(new Set()); // the ones not to export
    const [queries, setQueries] = useState(true);
    const chosen = connections.filter(({ id }) => !left.has(id)).map(({ id }) => id);
    return (
        <Tool title="Connections" hint="Take your connections to another computer, or keep a copy of them.">
            <section className="card">
                <header><h2>Export</h2></header>
                <DataTable columns={COLUMNS} rows={connections} rowKey={row => row.id} empty={<Empty icon="database" title="No connections yet" />}
                    selection={{ selected: new Set(chosen), onChange: selected => setLeft(new Set(connections.map(({ id }) => id).filter(id => !selected.has(id)))) }} />
                <Notice kind="info">The passwords are in the file as plain text. Keep it somewhere safe.</Notice>
                <div className="row">
                    <Checkbox label="With their query files" checked={queries} onChange={setQueries} /><span className="spacer" />
                    <Button kind="primary" icon="export" disabled={!chosen.length} onClick={() => dispatch(toHost("export", { ids: chosen, queries }))}>Export {chosen.length || ""}…</Button>
                </div>
            </section>
            <section className="card">
                <header><h2>Import</h2></header>
                <div className="row">
                    <p className="muted">You see what would change before anything is saved.</p><span className="spacer" />
                    <Button onClick={() => dispatch(toHost("editConfig"))} icon="json">Edit config file</Button>
                    <Button kind="primary" icon="cloud-download" onClick={() => dispatch(toHost("chooseImport"))}>Import…</Button>
                </div>
            </section>
            {plan && <ImportDialog plan={plan} />}
        </Tool>
    );
}

const list = (names: string[]) => names.length > 8 ? `${names.slice(0, 8).join(", ")} and ${names.length - 8} more` : names.join(", ");

function ImportDialog({ plan: { file, added, replaced, removed, queries } }: { plan: ImportPlan }) {
    const dispatch = useAppDispatch();
    const [mode, setMode] = useState<"merge" | "overwrite">("merge");
    const [withQueries, setWithQueries] = useState(true);
    const overwrite = mode == "overwrite";
    const line = (count: string[], what: string) => count.length > 0 && <li><strong>{count.length}</strong> {what}: {list(count)}</li>;
    return (
        <Dialog title={`Import ${file}`} submitLabel={overwrite ? "Overwrite" : "Import"} danger={overwrite} onClose={() => dispatch(planClosed())} onSubmit={() => dispatch(toHost("import", { overwrite, queries: withQueries }))}>
            <Choice label="How" value={mode} onChange={setMode} options={[{ value: "merge", label: "Add to my connections" }, { value: "overwrite", label: "Replace them all" }]} />
            <ul className="plan">{line(added, "added")}{line(replaced, "replaced by the one in the file")}{overwrite && line(removed, "deleted")}</ul>
            {!added.length && !replaced.length && !overwrite && <p>There is no connection in this file.</p>}
            {queries > 0 && <Checkbox checked={withQueries} onChange={setWithQueries} label={`${queries} query ${queries == 1 ? "file" : "files"}${overwrite ? ", over the ones with the same name" : ", except where one has the same name"}`} />}
            {overwrite && removed.length > 0 && <Notice kind="error">The deleted connections cannot be brought back. Export them first if you may need them.</Notice>}
        </Dialog>
    );
}
