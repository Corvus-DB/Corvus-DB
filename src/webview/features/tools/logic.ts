/** The calculations behind the tools. */

export const bytesToBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
export const base64ToBytes = (text: string) => Uint8Array.from(atob(text.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));

export type Encoding = "base64" | "url" | "unicode";
export const encoders: Record<Encoding, { encode: (text: string) => string; decode: (text: string) => string }> = {
    base64: { encode: text => bytesToBase64(new TextEncoder().encode(text)), decode: text => new TextDecoder("utf-8", { fatal: true }).decode(base64ToBytes(text)) },
    url: { encode: encodeURIComponent, decode: text => decodeURIComponent(text.replace(/\+/g, " ")) },
    unicode: {
        encode: text => text.replace(/[^\x20-\x7e\n]/g, unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`), // per unit, so pairs come out as two
        decode: text => text.replace(/\\u\{([\da-f]{1,6})\}|\\u([\da-f]{4})/gi, (_, point, unit) => point ? String.fromCodePoint(parseInt(point, 16)) : String.fromCharCode(parseInt(unit, 16))),
    },
};

/** Number.toFixed without the zeros at the end. */
const short = (value: number) => String(Number(value.toFixed(2)));
export function byteSizes(bytes: number): { decimal: string; binary: string } {
    const format = (base: number, units: string[]) => {
        const step = bytes ? Math.min(units.length - 1, Math.floor(Math.log(Math.abs(bytes)) / Math.log(base) + 1e-9)) : 0;
        return `${short(bytes / base ** step)} ${units[step]}`;
    };
    return { decimal: format(1000, ["B", "kB", "MB", "GB", "TB", "PB", "EB"]), binary: format(1024, ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"]) };
}

export const CHARACTERS = { lower: "abcdefghijkmnopqrstuvwxyz", upper: "ABCDEFGHJKLMNPQRSTUVWXYZ", digits: "23456789", symbols: "!#$%&*+-=?@^_" };
export type CharacterSet = keyof typeof CHARACTERS;
/** ponytail: % favours some characters by 1 in 60 million, nothing a password notices */
const random = (count: number, below: number) => Array.from(crypto.getRandomValues(new Uint32Array(count)), value => value % below);

/** Has at least one character of every set, if it is long enough. */
export function password(length: number, sets: readonly CharacterSet[]): string {
    if (!sets.length || length < 1) return "";
    const pool = sets.map(set => CHARACTERS[set]).join("");
    for (;;) {
        const text = random(length, pool.length).map(index => pool[index]).join("");
        if (length < sets.length || sets.every(set => [...text].some(char => CHARACTERS[set].includes(char)))) return text;
    }
}

const FIRST = "amber brave calm clever cosmic eager fuzzy gentle golden happy jolly lucky mellow nimble quiet rapid silver sunny swift witty".split(" ");
const SECOND = "badger comet falcon fox heron koala lynx maple otter panda pixel raven river robin sparrow tiger tulip whale willow wolf".split(" ");
export const userName = () => { const [a, b, number] = random(3, 9000); return `${FIRST[a % FIRST.length]}_${SECOND[b % SECOND.length]}${number % 900 + 100}`; };

export type TimeUnit = "auto" | "s" | "ms";
/** A number of seconds or milliseconds, or a date. One without a zone is local, unless `utc`. */
export function parseTime(input: string, unit: TimeUnit, utc: boolean): Date | null {
    const text = input.trim();
    if (!text) return null;
    const zoned = /(z|[+-]\d\d:?\d\d|gmt|utc)$/i.test(text), dateOnly = /^\d{4}-\d\d?-\d\d?$/.test(text);
    const time = /^-?\d+(\.\d+)?$/.test(text) ? Number(text) * (unit == "ms" || unit == "auto" && Math.abs(Number(text)) >= 1e11 ? 1 : 1000)
        : Date.parse(zoned ? text : (dateOnly ? `${text} 00:00` : text.replace(/(\d)T(\d)/, "$1 $2")) + (utc ? " UTC" : ""));
    const date = new Date(time);
    return isNaN(date.getTime()) ? null : date;
}
const two = (value: number) => String(value).padStart(2, "0");
export const localTime = (date: Date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;

export type Rgb = [number, number, number];
export type Hsl = [number, number, number];
/** `#abc`, `#aabbcc`, `rgb(…)` or `hsl(…)`. */
export function parseColor(input: string): Rgb | null {
    const text = input.trim().toLowerCase(), hex = /^#?([\da-f]{3}|[\da-f]{6})$/.exec(text)?.[1];
    if (hex) return (hex.length == 3 ? [...hex].map(digit => digit + digit) : hex.match(/../g)!).map(pair => parseInt(pair, 16)) as Rgb;
    const numbers = /^(rgb|hsl)a?\(\s*(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%?[\s,]+([\d.]+)%?/.exec(text);
    if (!numbers) return null;
    const [a, b, c] = numbers.slice(2).map(Number);
    if (numbers[1] == "hsl") return b <= 100 && c <= 100 ? hslToRgb([a, b, c]) : null;
    return [a, b, c].every(part => part >= 0 && part <= 255) ? [a, b, c].map(Math.round) as Rgb : null;
}
export const toHex = (color: Rgb) => `#${color.map(part => part.toString(16).padStart(2, "0")).join("")}`;
export function rgbToHsl(color: Rgb): Hsl {
    const [r, g, b] = color.map(part => part / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), range = max - min, light = (max + min) / 2;
    const hue = !range ? 0 : max == r ? ((g - b) / range + 6) % 6 : max == g ? (b - r) / range + 2 : (r - g) / range + 4;
    return [hue * 60, range ? range / (1 - Math.abs(2 * light - 1)) * 100 : 0, light * 100].map(Math.round) as Hsl;
}
export function hslToRgb([hue, saturation, lightness]: Hsl): Rgb {
    const l = lightness / 100, a = saturation / 100 * Math.min(l, 1 - l);
    const part = (n: number) => { const k = (n + (hue % 360 + 360) % 360 / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    return [part(0), part(8), part(4)];
}
/** From nearly white to nearly black: the color mixed with either. */
export const shades = (color: Rgb): Rgb[] => [.9, .75, .5, .25, 0, -.2, -.4, -.6, -.8].map(by => color.map(part => Math.round(by > 0 ? part + (255 - part) * by : part * (1 + by))) as Rgb);

export interface Box { x: number; y: number; w: number; h: number }
const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));
/** Moves and shrinks a box until it is inside the image, in whole pixels and with the given ratio of width to height. */
export function fitBox({ x, y, w, h }: Box, ratio: number | null, width: number, height: number): Box {
    w = between(Math.round(w), 1, width);
    h = between(Math.round(ratio ? w / ratio : h), 1, height);
    if (ratio) w = between(Math.round(h * ratio), 1, width);
    return { x: between(Math.round(x), 0, width - w), y: between(Math.round(y), 0, height - h), w, h };
}

export type ShapeKind = "rect" | "ellipse" | "line" | "text";
/** For a line, w and h lead to its end and may be negative. A text is as high as h. */
export interface Shape extends Box { id: number; kind: ShapeKind; fill: string; stroke: string; strokeWidth: number; text: string }

/** The element of a shape, with React's names for the attributes. */
export function elementOf({ kind, x, y, w, h, fill, stroke, strokeWidth, text }: Shape): { tag: string; attributes: Record<string, string | number>; text?: string } {
    const line = { stroke, strokeWidth }, paint = { fill, ...strokeWidth ? line : {} };
    switch (kind) {
        case "rect": return { tag: "rect", attributes: { x, y, width: w, height: h, ...paint } };
        case "ellipse": return { tag: "ellipse", attributes: { cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2, ...paint } };
        case "line": return { tag: "line", attributes: { x1: x, y1: y, x2: x + w, y2: y + h, stroke, strokeWidth: strokeWidth || 1 } };
        case "text": return { tag: "text", attributes: { x, y: y + h * .8, fontSize: h, fontFamily: "sans-serif", fill }, text };
    }
}
const escape = (value: unknown) => String(value).replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`);
export function toSvg(shapes: readonly Shape[], width: number, height: number): string {
    const lines = shapes.map(shape => {
        const { tag, attributes, text } = elementOf(shape);
        const written = Object.entries(attributes).map(([name, value]) => ` ${name.replace(/[A-Z]/g, char => "-" + char.toLowerCase())}="${escape(value)}"`).join("");
        return `  <${tag}${written}${text == null ? "/>" : `>${escape(text)}</${tag}>`}`;
    });
    return [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`, ...lines, "</svg>"].join("\n");
}

/** Shown as an image, so that scripts inside cannot run. */
export const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** `corvusDB.result.rowHeight` as "Row height". */
export const labelOf = (key: string) => {
    const words = key.split(".").at(-1)!.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").split(" ").map(word => /^[A-Z]{2,}$/.test(word) ? word : word.toLowerCase()).join(" ");
    return (words[0].toUpperCase() + words.slice(1)).replace(/\bsql\b/gi, "SQL").replace("code len", "code lens");
};
