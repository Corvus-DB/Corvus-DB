/** A web address, in a plain text or between the quotes of json, where slashes and others may be escaped. */
export const LINK = /https?:\\?\/\\?\/(?:\\\/|\\u[0-9a-f]{4}|[^\s"\\<>])+/gi;

/** The links in a text, without the punctuation after them. `to` is where they end in it, `url` is what they lead to. */
export function linksIn(text: string): { from: number; to: number; url: string }[] {
    return [...text.matchAll(LINK)].flatMap(({ 0: raw, index: from }) => {
        while (/[.,;:!?'\]}]$/.test(raw) || raw.endsWith(")") && !raw.includes("(")) raw = raw.slice(0, -1);
        const url = raw.replace(/\\u([0-9a-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16))).replaceAll("\\/", "/");
        return linkOf(url) ? [{ from, to: from + raw.length, url }] : [];
    });
}

/** The address, when a value is a link and nothing else. */
export function linkOf(value: unknown): string | undefined {
    const text = typeof value == "string" ? value.trim() : "";
    return /^https?:\/\/[^\s"<>]+$/i.test(text) && URL.canParse(text) ? text : undefined;
}
