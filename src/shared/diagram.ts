/** The tables of a schema as boxes, and where they go. Pure, so the tests can look at it. */

export interface DiagramColumn { name: string; type: string; key?: boolean; /** Points to another table. */ link?: boolean }
export interface DiagramTable { name: string; columns: DiagramColumn[]; /** From another schema: only what is pointed to is known. */ foreign?: boolean }
export interface DiagramRelation { from: string; columns: string[]; to: string; toColumns: string[] }
export interface Diagram { place: string; tables: DiagramTable[]; relations: DiagramRelation[] }

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export type Places = Record<string, Point>;

export const HEAD = 30, LINE = 20;
/** Room for the lines, and between the boxes of a column. */
const ACROSS = 90, DOWN = 28, APART = 70;

/** Which columns are shown. */
export const shownColumns = ({ columns }: DiagramTable, keysOnly: boolean) => keysOnly ? columns.filter(({ key, link }) => key || link) : columns;

export function sizeOf(table: DiagramTable, keysOnly: boolean): Size {
    const shown = shownColumns(table, keysOnly), letters = Math.max(table.name.length * 1.12 + 1, ...shown.map(({ name, type }) => name.length + type.length + 7));
    return { width: Math.round(Math.max(130, Math.min(340, letters * 7.1 + 20))), height: HEAD + shown.length * LINE + (shown.length ? 6 : 0) };
}

/** Tables that have to do with each other stay together, and what is pointed to is on the left of what points to it. */
export function layout(sizes: Record<string, Size>, relations: readonly DiagramRelation[]): Places {
    const names = Object.keys(sizes), links = relations.filter(({ from, to }) => from != to && sizes[from] && sizes[to]);
    const parents = new Map(names.map(name => [name, new Set<string>()])), children = new Map(names.map(name => [name, new Set<string>()]));
    for (const { from, to } of links) { parents.get(from)!.add(to); children.get(to)!.add(from); }

    const groups: Places[] = [], seen = new Set<string>();
    for (const start of names) {
        if (seen.has(start)) continue;
        const group = [start];
        seen.add(start);
        for (const name of group) for (const other of [...parents.get(name)!, ...children.get(name)!]) if (!seen.has(other)) { seen.add(other); group.push(other); }
        groups.push(arrange(group, sizes, parents, children));
    }
    return pack(groups, sizes);
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function arrange(group: string[], sizes: Record<string, Size>, parents: Map<string, Set<string>>, children: Map<string, Set<string>>): Places {
    // how many steps a table is from one that points to nothing. A circle is cut where it closes
    const level = new Map<string, number>(), open = new Set<string>();
    const levelOf = (name: string): number => {
        if (level.has(name)) return level.get(name)!;
        open.add(name);
        const above = [...parents.get(name)!].filter(other => !open.has(other)).map(levelOf);
        open.delete(name);
        const found = above.length ? Math.max(...above) + 1 : 0;
        level.set(name, found);
        return found;
    };
    group.forEach(levelOf);
    // the lines get shorter when each goes as far as what points to it lets it
    for (const name of group.toSorted((a, b) => level.get(b)! - level.get(a)!)) {
        const after = [...children.get(name)!].map(other => level.get(other)!).filter(other => other > level.get(name)!);
        if (after.length) level.set(name, Math.min(...after) - 1);
    }

    const layers: string[][] = [];
    for (const name of group) (layers[level.get(name)!] ??= []).push(name);
    const filled = layers.filter(Boolean), middle: Record<string, number> = {}; // of each box, from top to bottom
    const stack = (layer: string[]) => {
        let y = -(layer.reduce((sum, name) => sum + sizes[name].height + DOWN, 0) - DOWN) / 2;
        for (const name of layer) { middle[name] = y + sizes[name].height / 2; y += sizes[name].height + DOWN; }
    };
    filled.forEach(stack);
    // each goes to the height of what it is linked to, there and back a few times
    for (let round = 0; round < 6; round++) {
        for (const layer of round % 2 ? filled.toReversed() : filled) {
            const near = new Map(layer.map(name => { const all = [...parents.get(name)!, ...children.get(name)!].map(other => middle[other]); return [name, all.length ? mean(all) : middle[name]]; }));
            layer.sort((a, b) => near.get(a)! - near.get(b)!);
            stack(layer);
        }
    }

    // a very long column is folded
    const area = group.reduce((sum, name) => sum + (sizes[name].width + ACROSS) * (sizes[name].height + DOWN), 0), tallest = Math.max(700, Math.sqrt(area) * 1.1);
    const places: Places = {};
    let x = 0;
    for (const layer of filled) {
        const columns: string[][] = [[]];
        let height = 0;
        for (const name of layer) {
            if (height && height + sizes[name].height > tallest) { columns.push([]); height = 0; }
            columns.at(-1)!.push(name);
            height += sizes[name].height + DOWN;
        }
        for (const column of columns) {
            stack(column);
            for (const name of column) places[name] = { x, y: middle[name] - sizes[name].height / 2 };
            x += Math.max(...column.map(name => sizes[name].width)) + (column == columns.at(-1) ? ACROSS : ACROSS / 2);
        }
    }
    return places;
}

export function boundsOf(places: Places, sizes: Record<string, Size>): Point & Size {
    const all = Object.entries(places).filter(([name]) => sizes[name]);
    if (!all.length) return { x: 0, y: 0, width: 1, height: 1 };
    const x = Math.min(...all.map(([, place]) => place.x)), y = Math.min(...all.map(([, place]) => place.y));
    return { x, y, width: Math.max(...all.map(([name, place]) => place.x + sizes[name].width)) - x, height: Math.max(...all.map(([name, place]) => place.y + sizes[name].height)) - y };
}

/** Puts the groups next to each other in rows, the big ones first. Tables without links get rows of their own. */
function pack(groups: Places[], sizes: Record<string, Size>): Places {
    const boxes = groups.map(places => ({ places, box: boundsOf(places, sizes) })).sort((a, b) => Number(Object.keys(b.places).length > 1) - Number(Object.keys(a.places).length > 1) || b.box.height - a.box.height || b.box.width - a.box.width);
    const wide = Math.max(...boxes.map(({ box }) => box.width), Math.sqrt(boxes.reduce((sum, { box }) => sum + (box.width + APART) * (box.height + APART), 0)) * 1.4);
    const all: Places = {};
    let x = 0, y = 0, row = 0, linked = true;
    for (const { places, box } of boxes) {
        const group = Object.keys(places).length > 1, gap = group ? APART : DOWN;
        if (x && (x + box.width > wide || linked && !group)) { x = 0; y += row + (linked ? APART : gap); row = 0; }
        linked = group;
        for (const [name, place] of Object.entries(places)) all[name] = { x: Math.round(x + place.x - box.x), y: Math.round(y + place.y - box.y) };
        x += box.width + gap;
        row = Math.max(row, box.height);
    }
    return all;
}

/** The line of a foreign key, from its column to the one it points to. */
export function lineOf(from: Point & Size, to: Point & Size, row: number, toRow: number): string {
    const y1 = from.y + rowAt(row), y2 = to.y + rowAt(toRow);
    if (from.x > to.x + to.width) return curve(from.x, y1, -1, to.x + to.width, y2, 1);
    if (to.x > from.x + from.width) return curve(from.x + from.width, y1, 1, to.x, y2, -1);
    return curve(from.x + from.width, y1, 1, to.x + to.width, y2, 1); // above each other, or to itself
}
const rowAt = (row: number) => row < 0 ? HEAD / 2 : HEAD + row * LINE + LINE / 2 + 2;
function curve(x1: number, y1: number, side: number, x2: number, y2: number, toSide: number): string {
    const reach = side == toSide ? 46 : Math.max(36, Math.min(140, Math.abs(x2 - x1) / 2));
    return `M${x1} ${y1}h${side * 10}C${x1 + side * (10 + reach)} ${y1} ${x2 + toSide * (10 + reach)} ${y2} ${x2 + toSide * 10} ${y2}H${x2}`;
}
