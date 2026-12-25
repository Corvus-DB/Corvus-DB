import { test } from "node:test";
import * as assert from "node:assert/strict";
import { demultiplex, Demultiplexer, words } from "@/service/connect/dockerConnection";

test("the output of a container, cut anywhere", () => {
    const piece = (stream: number, text: string) => { const body = Buffer.from(text), head = Buffer.alloc(8); head[0] = stream; head.writeUInt32BE(body.length, 4); return Buffer.concat([head, body]); };
    const all = Buffer.concat([piece(1, "hellö "), piece(2, "oops\n"), piece(1, ""), piece(1, "wörld")]);
    assert.equal(demultiplex(all), "hellö oops\nwörld");
    for (const size of [1, 3, 7, 1000]) {
        const decoder = new Demultiplexer(); let text = "";
        for (let at = 0; at < all.length; at += size) text += decoder.write(all.subarray(at, at + size));
        assert.equal(text, "hellö oops\nwörld", `in pieces of ${size}`);
    }
    assert.deepEqual(words(`A=1 B="x y" 'it is' C='q "r"'`), ["A=1", "B=x y", "it is", `C=q "r"`]);
});
