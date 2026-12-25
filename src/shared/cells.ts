import { DatabaseType, serverOf } from "./servers";
import { bytesOf, type Column } from "./sql";

/** What a value of a column is, and so how it is shown and asked for. Pure, so the pages, the extension and the tests share it. */

export type Kind = "text" | "number" | "bool" | "choice" | "choices" | "date" | "time" | "datetime" | "json" | "array" | "bytes" | "uuid" | "other";

export interface ColumnDetails extends Column { comment?: string; nullable?: string; defaultValue?: unknown; extra?: string; /** PostgreSQL: the values of an enum, quoted. */ choices?: string | null }

export interface ColumnInput {
    kind: Kind;
    /** The only values there are. For `bool`: what stands for yes and for no. */
    choices?: string[];
    /** Has a time zone. */
    zoned: boolean;
    required: boolean; nullable: boolean;
    /** Filled by the server: when nothing is given, or always. */
    filled?: "empty" | "always";
    /** What an empty field means. */
    empty: string;
    /** How a value looks like, for types that are not obvious. */
    example?: string;
}

const EXAMPLES: [RegExp, string][] = [
    [/^interval/, "1 day 02:30:00"], [/^inet$/, "192.168.1.10"], [/^cidr$/, "192.168.1.0/24"], [/^macaddr$/, "08:00:2b:01:02:03"],
    [/^(int|num)\w*range$/, "[1,10)"], [/^daterange$/, "[2026-01-01,2026-02-01)"], [/^ts\w*range$/, "[2026-01-01 08:00,2026-01-01 09:00)"],
    [/^point$/, "(1.5,2)"], [/^(box|lseg)$/, "(1,1),(0,0)"], [/^circle$/, "<(0,0),2>"], [/^(polygon|path)$/, "((0,0),(1,1),(1,0))"],
];
const SHAPE = /^(geometry|geomcollection|(multi)?(point|linestring|polygon)|geometrycollection)$/;
const BINARY = /^((tiny|medium|long)?blob|(var)?binary(?!_)|bytea|(long )?raw|image|bytes|rowversion)/;
const quotedIn = (list: string) => list.match(/'(?:[^']|'')*'/g)?.map(value => value.slice(1, -1).replaceAll("''", "'"));

export function inputOf(column: ColumnDetails, dbType: string): ColumnInput {
    const { type, simpleType, nullable, defaultValue, extra } = column, { family } = serverOf(dbType);
    let full = String(type || simpleType || "");
    for (let inner; (inner = /^(?:Nullable|LowCardinality)\((.*)\)$/i.exec(full)); ) full = inner[1];
    const name = full.toLowerCase(), more = String(extra ?? "");
    const isGenerated = /generated/i.test(more) && !/default_generated|by default/i.test(more), counts = /auto_increment|identity/i.test(more) || /^nextval\(/i.test(String(defaultValue ?? "")), hasDefault = defaultValue != null && !/^null(::|$)/i.test(String(defaultValue));
    const version = name == "rowversion" || family == "mssql" && name == "timestamp"; // a counter of the server, not a time
    const filled = isGenerated || version ? "always" : counts || hasDefault ? "empty" : undefined;
    const values = /^(?:enum\d*|set)\((.*)\)$/is.exec(full)?.[1] ?? column.choices;

    const [kind, choices] = ((): [Kind, string[]?] => {
        if (/\[\]$/.test(name) || simpleType == "ARRAY" || name == "array") return ["array"];
        if (/^(array|map|struct|tuple|list|row|nested)\b/.test(name)) return ["other"]; // their servers have ways of their own to write these
        if (values) return [/^set\(/.test(name) ? "choices" : "choice", quotedIn(values)];
        if (/^bool(ean)?$/.test(name)) return ["bool", family == "sqlite" || family == "mysql" ? ["1", "0"] : ["true", "false"]];
        if (/^tinyint\(1\)$/.test(name) || family == "mssql" && name == "bit" || family == "mysql" && name == "bit(1)") return ["bool", ["1", "0"]];
        if (version || BINARY.test(name)) return ["bytes"];
        if (/^(jsonb?|variant|object)\b/.test(name)) return ["json"];
        if (/^(uuid|uniqueidentifier)$/.test(name)) return ["uuid"];
        if (/^date(32)?$/.test(name)) return ["date"];
        if (/^time(tz)?(\(\d\))?( with(out)? time zone)?$/.test(name)) return ["time"];
        if (/^(datetime|smalldatetime|timestamp)/.test(name)) return ["datetime"];
        if (/char|text|clob|string|xml/.test(name)) return ["text"];
        if (/int(?!erval)|decimal|numeric|float|double|real|money|number|serial/.test(name) && !/range|point/.test(name) || /^bit/.test(name) && family == "mysql") return ["number"];
        return ["other"];
    })();
    return {
        kind, choices, filled, zoned: /with (local )?time zone|offset|tz\b|_ltz/.test(name), nullable: nullable != "NO",
        required: nullable == "NO" && !filled && dbType != DatabaseType.CLICKHOUSE, // that has a default for every type
        empty: isGenerated || version ? "computed by the server" : counts ? "filled by the server" : hasDefault ? `default ${defaultValue}` : nullable == "NO" ? "" : "NULL when empty",
        example: family == "mysql" && SHAPE.test(name) ? "POINT(1.5 2)" : kind == "bytes" ? "0x48656c6c6f" : kind == "uuid" ? "123e4567-e89b-12d3-a456-426614174000" : EXAMPLES.find(([types]) => types.test(name))?.[1],
    };
}

/** The value may tell more than its column: a text can hold json, and a column of a join has no type at all. */
export function kindOf(input: ColumnInput | undefined, value: unknown): Kind {
    const kind = input?.kind ?? "other";
    if (typeof value == "boolean") return "bool";
    if (bytesOf(value)) return kind == "bool" || kind == "number" ? kind : "bytes";
    if (kind == "bytes") return value == null || isHex(value) ? kind : "text"; // sqlite keeps texts in them too
    if (kind == "bool") return yesOrNo(value) === undefined ? "number" : kind;
    if (kind == "array" && typeof value == "string" && !/^\s*(\[|$)/.test(value)) return "text"; // of a type the driver does not know: as the server writes it
    if (kind != "text" && kind != "other") return kind;
    return typeof value == "object" && value ? "json" : typeof value == "string" && /^\s*[[{]/.test(value) && isJson(value) ? "json" : kind;
}

/** Null when there is none, undefined when it is something else, such as a 5 in a tinyint(1). */
export function yesOrNo(value: unknown): boolean | null | undefined {
    if (value == null) return null;
    const bytes = bytesOf(value), text = bytes ? bytes.length == 1 ? String(bytes[0]) : "" : String(value).toLowerCase();
    return /^(1|true|t)$/.test(text) ? true : /^(0|false|f)$/.test(text) ? false : undefined;
}

/** The value for yes or no. What it was before when that means the same. */
export const boolAs = (input: ColumnInput | undefined, on: boolean, before: unknown): unknown => yesOrNo(before) === on ? before : (input?.choices ?? ["true", "false"])[on ? 0 : 1];

// ---- dates and times

const PARTS = { date: /^(\d{4}-\d\d-\d\d)()([^]*)$/, time: /^()()(\d\d:\d\d(?::\d\d)?)([^]*)$/, datetime: /^(\d{4}-\d\d-\d\d)([ T])(\d\d:\d\d(?::\d\d)?)([^]*)$/ };
type Moment = keyof typeof PARTS;
export const isMoment = (kind: Kind): kind is Moment => kind in PARTS;

/** What a date picker can hold, and the `rest` that it cannot: fractions of a second and the time zone. Null when it is no such value, like 0000-00-00 or infinity. */
export function pickable(kind: Moment, text: string): { main: string; rest: string } | null {
    const found = PARTS[kind].exec(text);
    if (!found || /^0000|-00/.test(found[1])) return null;
    return kind == "date" ? { main: found[1], rest: found[3] } : { main: kind == "time" ? found[3] : `${found[1]}T${found[3]}`, rest: found[4] };
}

/** The value after `picked` was chosen. What the picker cannot hold stays. */
export function withPicked(kind: Moment, before: string, picked: string): string {
    const rest = pickable(kind, before)?.rest ?? "", separator = /^\d{4}-\d\d-\d\dT/.test(before) ? "T" : " ";
    return (kind == "date" ? picked : (/\d\d:\d\d:\d\d$/.test(picked) ? picked : `${picked}:00`).replace("T", separator)) + rest;
}

const two = (value: number) => String(value).padStart(2, "0");
export function nowAs(kind: Moment, zoned: boolean, at = new Date()): string {
    const date = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`, minutes = -at.getTimezoneOffset(), off = Math.abs(minutes);
    const time = `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}${zoned ? `${minutes < 0 ? "-" : "+"}${two(Math.floor(off / 60))}:${two(off % 60)}` : ""}`;
    return kind == "date" ? date : kind == "time" ? time : `${date} ${time}`;
}

// ---- json

const TOKEN = /"(?:[^"\\]|\\.)*"|[[\]{}:,]|[^\s[\]{}:,"]+/g;
export function isJson(text: string): boolean { try { JSON.parse(text); return true; } catch { return false; } }

/** Works on the text, so that long numbers keep every digit. Throws when it is no json. */
export function formatJson(text: string): string {
    JSON.parse(text);
    const tokens = text.match(TOKEN)!, line = (depth: number) => `\n${"  ".repeat(depth)}`;
    let out = "", depth = 0;
    tokens.forEach((token, i) => {
        if (token == "{" || token == "[") out += /^[\]}]$/.test(tokens[i + 1]) ? token : token + line(++depth);
        else if (token == "}" || token == "]") out += /^[[{]$/.test(tokens[i - 1]) ? token : line(--depth) + token;
        else out += token == "," ? token + line(depth) : token == ":" ? ": " : token;
    });
    return out;
}
export const compactJson = (text: string) => { JSON.parse(text); return text.match(TOKEN)!.join(""); };

/** What an edited json is saved as: the way it was written before, and untouched when only its looks changed. */
export function keepStyle(before: string, text: string): string {
    if (!isJson(text)) return text;
    const compact = compactJson(text);
    if (isJson(before) && compactJson(before) == compact) return before;
    return before.includes("\n") ? text : compact;
}

const UUID = /^\{?[0-9a-f]{8}(-?[0-9a-f]{4}){3}-?[0-9a-f]{12}\}?$/i;
/** Why the server would not take a text. */
export function problemOf(kind: Kind, text: string | null | undefined): string | undefined {
    if (text == null || text === "") return undefined;
    if (kind == "uuid") return UUID.test(text) ? undefined : "This is not a UUID";
    if (kind != "json" && kind != "array" || kind == "array" && /^\s*\{/.test(text)) return undefined; // the server's own way to write an array
    try { const value = JSON.parse(text); return kind == "array" && !Array.isArray(value) ? "This has to be a list, such as [1, 2]" : undefined; } catch (error) { return (error as Error).message; }
}

// ---- bytes

const FILES: [string, string, string, string?][] = [["89504e47", "PNG", "png", "image/png"], ["ffd8ff", "JPEG", "jpg", "image/jpeg"], ["47494638", "GIF", "gif", "image/gif"], ["52494646", "WebP", "webp", "image/webp"],
    ["424d", "BMP", "bmp", "image/bmp"], ["00000100", "Icon", "ico", "image/x-icon"], ["25504446", "PDF", "pdf"], ["504b0304", "ZIP", "zip"], ["1f8b", "GZIP", "gz"]];

export function fileOf(bytes: readonly number[]): { label: string; extension: string; image?: string } {
    const start = bytes.slice(0, 4).map(byte => two16(byte)).join(""), [, label, extension, image] = FILES.find(([signature]) => start.startsWith(signature)) ?? ["", "Binary", "bin"];
    return { label, extension, image };
}
const two16 = (byte: number) => byte.toString(16).padStart(2, "0");

export const sizeOf = (bytes: number) => bytes < 1024 ? `${bytes} ${bytes == 1 ? "byte" : "bytes"}` : bytes < 1048576 ? `${+(bytes / 1024).toFixed(1)} KB` : `${+(bytes / 1048576).toFixed(1)} MB`;

const SHORT = 32;
/** Some drivers give bytes as this text. */
const isHex = (value: unknown): value is string => typeof value == "string" && /^0x/i.test(value) && value.length % 2 == 0 && !/[^0-9a-f]/i.test(value.slice(2));
/** The bytes of a value of a `bytes` column. */
export const blobOf = (value: unknown): number[] | undefined => bytesOf(value) ?? (isHex(value) ? value.slice(2).match(/../g)?.map(pair => parseInt(pair, 16)) ?? [] : undefined);

/** "PNG · 24 KB". Undefined for short ones, such as a key: those are clearer as hex. */
export function describeBytes(value: unknown, kind?: Kind): string | undefined {
    const bytes = bytesOf(value), size = bytes ? bytes.length : kind == "bytes" && isHex(value) ? value.length / 2 - 1 : 0;
    return size > SHORT ? `${fileOf(bytes ?? blobOf((value as string).slice(0, 10))!).label} · ${sizeOf(size)}` : undefined;
}
