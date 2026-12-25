import { lazy, Suspense, useState, type ComponentType } from "react";
import "./tools.css";
import { Icon, Progress } from "../../ui";

const text = (name: keyof typeof import("./TextTools")) => lazy(async () => ({ default: (await import("./TextTools"))[name] }));
const image = (name: keyof typeof import("./ImageTools")) => lazy(async () => ({ default: (await import("./ImageTools"))[name] }));
const svg = (name: keyof typeof import("./SvgTools")) => lazy(async () => ({ default: (await import("./SvgTools"))[name] }));

interface Entry { id: string; label: string; icon: string; Tool: ComponentType }
const GROUPS: { title: string; tools: Entry[] }[] = [
    {
        title: "Extension", tools: [
            { id: "settings", label: "Settings", icon: "settings-gear", Tool: lazy(() => import("./SettingsTool")) },
            { id: "connections", label: "Connections", icon: "database", Tool: lazy(() => import("./ConnectionsTool")) },
        ],
    },
    {
        title: "Developer", tools: [
            { id: "hash", label: "Hash", icon: "key", Tool: text("Hash") },
            { id: "encode", label: "Encode and decode", icon: "code", Tool: text("Encode") },
            { id: "random", label: "Random values", icon: "refresh", Tool: text("Random") },
            { id: "time", label: "Timestamp", icon: "watch", Tool: text("Time") },
            { id: "size", label: "Byte size", icon: "symbol-ruler", Tool: text("Size") },
            { id: "color", label: "Colors", icon: "symbol-color", Tool: text("Color") },
            { id: "qr", label: "QR code", icon: "extensions", Tool: lazy(() => import("./QrTool")) },
        ],
    },
    {
        title: "Images", tools: [
            { id: "crop", label: "Crop and rotate", icon: "screen-full", Tool: image("Crop") },
            { id: "resize", label: "Resize", icon: "move", Tool: image("Resize") },
            { id: "convert", label: "Image as text", icon: "file-code", Tool: image("Convert") },
            { id: "compress", label: "Compress", icon: "file-zip", Tool: image("Compress") },
            { id: "svg", label: "SVG editor", icon: "edit", Tool: svg("Editor") },
            { id: "draw", label: "SVG designer", icon: "symbol-misc", Tool: svg("Designer") },
        ],
    },
];

export default function ToolsPage() {
    const [active, setActive] = useState("settings");
    const [visited, setVisited] = useState(["settings"]);
    const open = (id: string) => { setActive(id); if (!visited.includes(id)) setVisited([...visited, id]); };
    return (
        <main className="tools">
            <nav aria-label="Settings and tools">
                {GROUPS.map(({ title, tools }) => (
                    <section key={title}>
                        <h2>{title}</h2>
                        {tools.map(({ id, label, icon }) => <button key={id} type="button" aria-current={id == active ? "page" : undefined} onClick={() => open(id)}><Icon name={icon} />{label}</button>)}
                    </section>
                ))}
            </nav>
            {/* The ones that were opened stay, so that nothing is lost by looking at another */}
            {GROUPS.flatMap(({ tools }) => tools).filter(({ id }) => visited.includes(id)).map(({ id, Tool }) => (
                <div key={id} className="tool" data-tool={id} hidden={id != active}><Suspense fallback={<Progress />}><Tool /></Suspense></div>
            ))}
        </main>
    );
}
