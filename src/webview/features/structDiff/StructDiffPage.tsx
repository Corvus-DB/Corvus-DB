import { useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, DataTable, Empty, FieldRow, Icon, Progress, Select, useConfirm, type TableColumn } from "../../ui";
import { compare, sideChanged, sync, type Difference } from "./slice";

const ICONS = { add: "diff-added", remove: "diff-removed", change: "diff-modified" };
const COLUMNS: TableColumn<Difference>[] = [
    { id: "type", label: "Change", width: "110px", value: row => row.type, render: row => <><Icon name={ICONS[row.type]} /> {row.type}</> },
    { id: "sql", label: "Statement", value: row => row.sql, render: row => <code style={{ whiteSpace: "pre-wrap" }}>{row.sql}</code> },
];

export default function StructDiffPage() {
    const dispatch = useAppDispatch();
    const { connections, sides, differences, busy } = useAppSelector(state => state.structDiff);
    const [selected, setSelected] = useState<Set<string | number>>(new Set());
    const [ask, question] = useConfirm();
    useEffect(() => setSelected(new Set()), [differences]);
    if (!connections) return <Progress />;
    return (
        <main className="page">
            <header><div><h1>Compare structure</h1><p>Finds what has to change in one database to match another.</p></div></header>
            <div className="fields">
                <SidePicker side="from" title="Change this database" />
                <SidePicker side="to" title="To match this one" />
            </div>
            <div className="toolbar">
                <Button kind="primary" icon="git-compare" busy={busy == "compare"} disabled={!!busy || !sides.from.database || !sides.to.database} onClick={() => dispatch(compare())}>Compare</Button>
                {!!differences?.length && <Button icon="sync" busy={busy == "sync"} disabled={!!busy || !selected.size} onClick={() => ask({
                    title: "Apply changes", text: `Run ${selected.size} statements on ${sides.from.database}? Dropped tables and columns lose their data.`, submitLabel: "Apply",
                    onConfirm: () => dispatch(sync(differences.filter((_, index) => selected.has(index)))),
                })}>Apply {selected.size || ""} selected</Button>}
            </div>
            {differences && <DataTable columns={COLUMNS} rows={differences} rowKey={(_, index) => index} selection={{ selected, onChange: setSelected }} empty={<Empty icon="check-all" title="Both have the same structure" />} />}
            {question}
        </main>
    );
}

function SidePicker({ side, title }: { side: "from" | "to"; title: string }) {
    const dispatch = useAppDispatch();
    const { connections, databases, sides } = useAppSelector(state => state.structDiff);
    const { connection, database } = sides[side];
    return (
        <section className="field">
            <h2>{title}</h2>
            <FieldRow label="Connection">{id => <Select id={id} value={connection} placeholder="Choose a connection" options={connections!.map(({ uid, label }) => ({ value: uid, label }))}
                onChange={value => dispatch(sideChanged({ side, value: { connection: value, database: "" } }))} />}</FieldRow>
            <FieldRow label="Database">{id => <Select id={id} value={database} disabled={!connection} placeholder="Choose a database" options={(databases[connection] ?? []).map(({ label }) => ({ value: label, label }))}
                onChange={value => dispatch(sideChanged({ side, value: { connection, database: value } }))} />}</FieldRow>
        </section>
    );
}
