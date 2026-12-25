import { useEffect, useState } from "react";
import "./redis.css";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Checkbox, DataTable, Empty, IconButton, Input, type TableColumn } from "../../ui";

const TILES: [string, (info: Record<string, string>) => string | undefined][] = [
    ["Version", info => info.redis_version], ["Uptime", info => info.uptime_in_days && `${info.uptime_in_days} days`], ["Memory", info => info.used_memory_human],
    ["Peak memory", info => info.used_memory_peak_human], ["Clients", info => info.connected_clients], ["Commands", info => info.total_commands_processed && Number(info.total_commands_processed).toLocaleString()],
];
const DATABASES: TableColumn<Record<string, string>>[] = [["db", "Database"], ["keys", "Keys"], ["expires", "With expiry"], ["avg_ttl", "Average TTL (ms)"]]
    .map(([id, label]) => ({ id, label, value: row => id == "db" ? row[id] : Number(row[id]) }));
const ALL: TableColumn<[string, string]>[] = [{ id: "key", label: "Key", value: ([key]) => key }, { id: "value", label: "Value", value: ([, value]) => value }];

export default function RedisStatusPage() {
    const dispatch = useAppDispatch();
    const info = useAppSelector(state => state.redis.info);
    const [live, setLive] = useState(false);
    const [search, setSearch] = useState("");
    useEffect(() => {
        if (!live) return;
        const timer = setInterval(() => dispatch(toHost("route-redisStatus")), 2000);
        return () => clearInterval(timer);
    }, [dispatch, live]);
    const databases = Object.entries(info).filter(([key]) => /^db\d+$/.test(key)).map(([db, value]) => ({ db, ...Object.fromEntries(value.split(",").map(part => part.split("="))) as Record<string, string> }));
    return (
        <main className="page">
            <header>
                <h1>Redis status</h1><span className="spacer" />
                <Checkbox label="Refresh every 2 seconds" checked={live} onChange={setLive} />
                <IconButton icon="refresh" label="Refresh" onClick={() => dispatch(toHost("route-redisStatus"))} />
            </header>
            <dl className="tiles">{TILES.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value(info) ?? "–"}</dd></div>)}</dl>
            <h2>Databases</h2>
            <DataTable columns={DATABASES} rows={databases} rowKey={row => row.db} empty={<Empty icon="database" title="No keys in any database" />} />
            <header className="toolbar"><h2>Everything</h2><span className="spacer" /><span><Input icon="search" type="search" placeholder="Search" aria-label="Search" value={search} onChange={setSearch} /></span></header>
            <DataTable columns={ALL} rows={Object.entries(info).filter(entry => entry.join(" ").toLowerCase().includes(search.toLowerCase()))} rowKey={([key]) => key} empty={<Empty icon="search" title="Nothing found" />} />
        </main>
    );
}
