import { useMemo, useState } from "react";
import { SERVERS, type Category, type DatabaseType } from "@/shared/servers";
import { Input } from "../../ui";
import { serverIcon } from "./icons";

const CATEGORIES: Category[] = ["Relational", "NoSQL", "Embedded", "Analytics", "Messaging", "Files & servers"];

export function ServerPicker({ active, onPick }: { active: DatabaseType; onPick: (type: DatabaseType) => void }) {
    const [search, setSearch] = useState("");
    const groups = useMemo(() => {
        const needle = search.trim().toLowerCase();
        const found = SERVERS.filter(({ label, type, category }) => `${label} ${type} ${category}`.toLowerCase().includes(needle));
        return CATEGORIES.map(category => ({ category, servers: found.filter(server => server.category == category) })).filter(({ servers }) => servers.length);
    }, [search]);
    return (
        <aside className="servers" aria-label="Kind of server">
            <Input icon="search" type="search" placeholder={`Search ${SERVERS.length} servers`} aria-label="Search servers" value={search} onChange={setSearch}
                onKeyDown={event => { if (event.key == "Enter" && groups.length) onPick(groups[0].servers[0].type); }} />
            <div className="server-list" role="radiogroup" aria-label="Kind of server">
                {groups.map(({ category, servers }) => (
                    <section key={category}>
                        <h3>{category}</h3>
                        {servers.map(({ type, label }) => (
                            <button key={type} type="button" role="radio" aria-checked={type == active} onClick={() => onPick(type)}><img src={serverIcon(type)} alt="" />{label}</button>
                        ))}
                    </section>
                ))}
                {!groups.length && <p className="muted">No server matches.</p>}
            </div>
        </aside>
    );
}
