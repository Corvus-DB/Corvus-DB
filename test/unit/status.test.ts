import { test } from "node:test";
import * as assert from "node:assert/strict";
import { sampleOf } from "@/shared/status";

test("what a chart shows of two polls", () => {
    const charts = [{ title: "", unit: "", series: [{ id: "open", label: "" }] }, { title: "", unit: "", rate: true, series: [{ id: "sent", label: "" }, { id: "missing", label: "" }] }];
    const at = (now: number, open: number, sent: number) => ({ at: now, values: { open, sent } });
    assert.deepEqual(sampleOf(at(0, 1, 100), at(2000, 3, 500), charts).values, { open: 3, sent: 200 });
    assert.equal(sampleOf(at(0, 1, 100), at(1000, 3, 5), charts).values.sent, 0, "the server was restarted");
});
