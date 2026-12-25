import { test } from "node:test";
import * as assert from "node:assert/strict";
import { boundsOf, layout, lineOf, sizeOf, type DiagramRelation, type DiagramTable, type Size } from "@/shared/diagram";

const table = (name: string, columns = 3): DiagramTable => ({ name, columns: Array.from({ length: columns }, (_, i) => ({ name: `column_${i}`, type: "int", key: !i || undefined })) });
const to = (from: string, target: string): DiagramRelation => ({ from, columns: ["column_1"], to: target, toColumns: ["column_0"] });
const sized = (tables: DiagramTable[]) => Object.fromEntries(tables.map(one => [one.name, sizeOf(one, false)]));
function overlaps(places: Record<string, { x: number; y: number }>, sizes: Record<string, Size>) {
    const all = Object.entries(places);
    return all.flatMap(([a, p], i) => all.slice(i + 1).filter(([b, q]) => p.x < q.x + sizes[b].width && q.x < p.x + sizes[a].width && p.y < q.y + sizes[b].height && q.y < p.y + sizes[a].height).map(([b]) => `${a} ${b}`));
}

test("boxes do not overlap, and what is pointed to is on the left", () => {
    const sizes = sized(["user", "order", "line", "item", "log", "a", "b"].map(name => table(name))), places = layout(sizes, [to("order", "user"), to("line", "order"), to("line", "item"), to("user", "user"), to("a", "b"), to("b", "a")]);
    assert.deepEqual(overlaps(places, sizes), []);
    assert.equal(Object.keys(places).length, 7);
    assert.ok(places.user.x < places.order.x && places.order.x < places.line.x && places.item.x < places.line.x);
    assert.equal(places.item.x, places.order.x, "next to what points to it");
});

test("a big schema is laid out at once, in a shape that fits a screen", () => {
    const tables = Array.from({ length: 600 }, (_, i) => table(`table_${i}`, 3 + i % 20)), sizes = sized(tables), start = performance.now();
    const places = layout(sizes, tables.slice(1, 400).flatMap(({ name }, i) => [to(name, `table_${i % 7}`), to(name, `table_${Math.floor(i / 3)}`)])), took = performance.now() - start;
    assert.ok(took < 1000, `${took} ms`);
    assert.deepEqual(overlaps(places, sizes), []);
    const { width, height } = boundsOf(places, sizes);
    assert.ok(width / height < 6 && height / width < 3, `${width} x ${height}`);
    const alone = layout(sized([table("a"), table("b"), table("c")]), [to("a", "b")]);
    assert.ok(alone.c.y > alone.a.y);
});

test("lines leave at the side of the other table", () => {
    const box = (x: number) => ({ x, y: 0, width: 100, height: 90 });
    assert.match(lineOf(box(300), box(0), 0, 0), /^M300 42h-10C.*H100$/);
    assert.match(lineOf(box(0), box(300), 0, -1), /^M100 42h10C.*H300$/);
    assert.match(lineOf(box(0), box(0), 1, 0), /^M100 62h10C.*H100$/);
});
