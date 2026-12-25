import { useEffect, useMemo, useState } from "react";
import "./status.css";
import { serverOf } from "@/shared/servers";
import type { Ending, Listing, StatusView } from "@/shared/status";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { DataTable, Empty, IconButton, Input, Notice, Progress, Tabs } from "../../ui";
import { LineChart } from "./LineChart";

const LABELS: Record<StatusView, string> = { dashBoard: "Dashboard", processList: "Processes", variableList: "Variables", statusList: "Status" };

export default function StatusPage() {
    const dispatch = useAppDispatch();
    const status = useAppSelector(state => state.status), { server, error } = status;
    const [picked, setPicked] = useState<StatusView | null>(null);
    const [search, setSearch] = useState("");
    const view = picked ?? server?.views[0];

    useEffect(() => { if (view) dispatch(toHost(view)); }, [dispatch, view]);
    useEffect(() => {
        if (view != "dashBoard" || error) return; // what failed is not asked for every second
        const timer = setInterval(() => { if (!document.hidden) dispatch(toHost(view)); }, 1000);
        return () => clearInterval(timer);
    }, [dispatch, view, error]);

    if (!server || !view) return <Progress />;
    return (
        <main className="page">
            <header>
                <div><h1>{serverOf(server.dbType).label}</h1><p>{server.host}</p></div>
                <span className="spacer" />
                {view != "dashBoard" && <span><Input icon="search" type="search" placeholder="Search" aria-label="Search" value={search} onChange={setSearch} /></span>}
                {(view != "dashBoard" || error) && <IconButton icon="refresh" label="Refresh" onClick={() => dispatch(toHost(view))} />}
            </header>
            <Tabs<StatusView> active={view} onChange={setPicked} tabs={server.views.map(id => ({ id, label: LABELS[id] }))} />
            {error && <Notice kind="error">{error}</Notice>}
            {view == "dashBoard" ? <Dashboard /> : <ListingTable listing={status[view]} search={search} failed={!!error}
                ends={view == "processList" ? server.ends : []} onEnd={(id, what) => dispatch(toHost("end", { id, what }))} />}
        </main>
    );
}

function Dashboard() {
    const samples = useAppSelector(state => state.status.samples), charts = useAppSelector(state => state.status.server!.charts);
    // servers that are only related do not count everything
    const known = charts.map(chart => ({ ...chart, series: samples.length ? chart.series.filter(({ id }) => id in samples.at(-1)!.values) : chart.series })).filter(({ series }) => series.length);
    return <div className="charts">{known.map(chart => <LineChart key={chart.title} {...chart} samples={samples} length={120} />)}</div>;
}

type Row = Record<string, unknown>;
interface ListingProps { listing: Listing | null; search: string; failed: boolean; ends: Ending[]; onEnd: (id: unknown, what: Ending) => void }

function ListingTable({ listing, search, failed, ends, onEnd }: ListingProps) {
    const columns = [
        ...(listing?.fields ?? []).map(({ name }) => ({ id: name, label: name, value: (row: Row) => row[name] as string })),
        ...ends.length ? [{
            id: "end", label: "", render: (row: Row) => (
                <span className="actions">
                    {ends.includes("query") && <IconButton icon="debug-stop" label={`Stop the query of session ${row.Id}`} onClick={() => onEnd(row.Id, "query")} />}
                    {ends.includes("session") && <IconButton danger icon="close" label={`End session ${row.Id}`} onClick={() => onEnd(row.Id, "session")} />}
                </span>
            ),
        }] : [],
    ];
    const rows = useMemo(() => (listing?.rows ?? []).filter(row => Object.values(row).some(value => String(value ?? "").toLowerCase().includes(search.toLowerCase()))), [listing, search]);
    if (!listing) return failed ? null : <Progress />;
    return <DataTable columns={columns} rows={rows} rowKey={(_, index) => index} empty={<Empty icon="search" title="Nothing found" />} />;
}
