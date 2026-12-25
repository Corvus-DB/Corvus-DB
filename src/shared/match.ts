/**
 * Names by a list such as `app*, !*_test`: one of them has to match, and none with a `!`. A `*` stands for anything.
 * `loose` is for searching: a word without a star may be anywhere in the name.
 */
export function matcher(list: string | null | undefined, loose = false): (name: string) => boolean {
    const terms = (list ?? "").split(",").map(term => term.trim()).filter(term => /[^!]/.test(term)).map(term => {
        const not = term.startsWith("!"), text = (not ? term.slice(1) : term).trim(), wide = loose && !text.includes("*");
        const pattern = text.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^]*");
        return { not, test: new RegExp(wide ? pattern : `^${pattern}$`, "i") };
    });
    const wanted = terms.filter(({ not }) => !not), refused = terms.filter(({ not }) => not);
    return name => (!wanted.length || wanted.some(({ test }) => test.test(name))) && !refused.some(({ test }) => test.test(name));
}
