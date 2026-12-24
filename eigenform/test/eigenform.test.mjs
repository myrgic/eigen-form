import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { read, run, start, sha256, canonical, sin, cos, exp, FormError } from "../js/eigenform.js";
import { packForms, unpackForms } from "../js/pack.js";
import { work, ids, formText } from "./vectors.mjs";

const here = new URL("..", import.meta.url), form = (id) => read(formText(id));
const tiny = (more) => ({ apiVersion: "eigenform/v1", kind: "Form", id: "tiny", title: "Tiny", state: { n: 0 }, turn: { n: ["+", "n", 1] }, room: 5, ...more });
const code = (f) => { try { f(); return null; } catch (e) { assert.ok(e instanceof FormError, e.stack); return e.code; } };

test("the shared vectors still hold", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(work())), JSON.parse(fs.readFileSync(new URL("vectors.json", here), "utf8")));
});

test("the laws of form", () => {
  const f = (e, a, b) => run(read(tiny({ in: { a: { type: "boolean", default: a }, b: { type: "boolean", default: b } }, state: { v: false }, turn: { v: e } }))).state.v;
  for (const a of [true, false]) for (const b of [true, false]) {
    assert.equal(f(["mark", ["mark", "a"]], a, b), a, "crossing twice leaves nothing");
    assert.equal(f(["mark", "a", "a"], a, b), f(["mark", "a"], a, b), "calling twice is calling once");
    assert.equal(f(["and", "a", "b"], a, b), a && b);
    assert.equal(f(["or", "a", "b"], a, b), a || b);
  }
});

test("a turn settles, goes round, or runs out of room", () => {
  const go = (turn, more) => { const r = run(read(tiny({ turn: { n: turn }, room: 50, ...more }))); return [r.end, r.turns, r.period, r.state.n]; };
  assert.deepEqual(go(["min", 5, ["+", "n", 1]]), ["settled", 6, 0, 5]);
  assert.deepEqual(go(["mod", ["+", "n", 1], 7]), ["cycle", 7, 7, 0]);
  assert.deepEqual(go(["+", "n", 1]), ["room", 50, 0, 50]);
});

test("being told something starts the looking again", () => {
  const m = start(form("latch"));
  assert.equal(m.step().end, "settled");
  m.set("wake", true);
  assert.equal(m.step().end, null);
  while (m.step().end !== "settled");
  assert.equal(m.state.awake, true);
  assert.throws(() => m.set("nothing", 1), { code: "name" });
  assert.throws(() => m.set("wake", 1), { code: "type" });
});

test("a no holds, whatever comes after it", () => {
  assert.equal(run(form("ask"), { in: [[0, { no: true, yes: true }], [4, { yes: true }]] }).out.may, false);
  assert.equal(run(form("ask"), { in: [[0, { yes: true }], [4, { no: true }]] }).out.answer, "yes");
});

test("an inner boundary never holds more than the one around it", () => {
  for (let taken = -1; taken < 6; taken++) {
    const { held } = run(form("eigenfield"), { params: { depth: 5 }, in: [[0, { taken }]] }).state;
    for (let d = 1; d < held.length; d++) held[d].forEach((h, i) => assert.ok(!h || held[d - 1][i]));
    if (taken >= 0) assert.ok(held.every((h) => !h[taken]));
  }
});

test("what is wrong with a form is said before it runs", () => {
  assert.equal(code(() => read(tiny())), null);
  for (const [more, want] of [
    [{ kind: "Zone" }, "shape"], [{ extra: 1 }, "shape"], [{ id: "Bad Id" }, "shape"], [{ room: 0 }, "shape"], [{ turn: { m: 1 } }, "name"], [{ turn: { n: "ghost" } }, "name"],
    [{ turn: { n: ["eval", 1] } }, "name"], [{ turn: { n: "constructor" } }, "name"], [{ turn: { n: ["__proto__"] } }, "name"], [{ params: { n: { type: "number", min: 0, max: 1, default: 0 } } }, "name"],
    [{ params: { p: { type: "number", min: 0, max: 1, default: 2 } } }, "range"], [{ view: { box: [0, 0, 1, 1], marks: [{ mark: "circle", at: ["list", 0, 0], r: 1, fill: "red" }] } }, "shape"],
    [{ view: { box: [0, 0, 1, 1], marks: [{ mark: "script" }] } }, "shape"], [{ with: [["a", "b"], ["b", 1]] }, "name"], [{ state: { n: "n" } }, "name"],
  ]) assert.equal(code(() => read(tiny(more))), want, JSON.stringify(more));
});

test("nothing takes more work than it is given", () => {
  let e = 1; for (let i = 0; i < 4; i++) e = ["fold", "a" + i, "b" + i, ["range", 1000], 0, e];
  assert.equal(code(() => run(read(tiny({ turn: { n: e } })))), "work");
});

test("the text of a form cannot become markup", () => {
  const s = run(read(tiny({ title: '"><script>', view: { box: [0, 0, 9, 9], marks: [{ mark: "text", at: ["list", 1, 1], text: ["str", "<img onerror=x>"] }] } }))).svg();
  assert.ok(!/<script|<img/.test(s));
});

test("numbers are right as well as the same", () => {
  for (let x = -60; x < 60; x += 0.173) {
    assert.ok(Math.abs(sin(x) - Math.sin(x)) < 4e-16 && Math.abs(cos(x) - Math.cos(x)) < 4e-16);
    assert.ok(Math.abs(exp(x) / Math.exp(x) - 1) < 1e-15);
  }
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000]) { const b = Buffer.alloc(n, 97); assert.equal(sha256(b), createHash("sha256").update(b).digest("hex")); }
});

test("a run's ledger is a chain that breaks where it is changed", () => {
  const r = run(form("latch"), { in: [[0, { wake: true }]] });
  const bad = (l) => { let prev = r.genesis; return l.findIndex(({ hash, ...b }, i) => { const ok = b.seq === i && b.prev[0] === prev && sha256(new TextEncoder().encode(canonical(b))) === hash; prev = hash; return !ok; }); };
  assert.equal(bad(r.ledger), -1);
  assert.equal(r.ledger.at(-1).hash, r.head);
  assert.deepEqual(r.ledger.slice(0, 3).map((b) => [b.from, b.type]), [["system", "start"], ["in", "act"], ["form", "tick"]]);
  assert.equal(bad(r.ledger.map((b, i) => i === 2 ? { ...b, payload: {} } : b)), 2);
});

test("a pack holds the library, gives the same bytes twice, and refuses a changed one", async () => {
  const deflateRaw = (b) => zlib.deflateRawSync(b), all = ids().map(formText);
  const { bytes, manifest } = await packForms(all, { deflateRaw }), again = await packForms(all, { deflateRaw });
  assert.deepEqual(bytes, again.bytes);
  assert.equal(manifest.type, "library");
  assert.deepEqual([...(await unpackForms(bytes)).keys()], ids());
  assert.equal((await unpackForms(bytes)).get("koch").digest, form("koch").digest);
  const cut = bytes.slice(); cut[Math.floor(cut.length / 3)] ^= 1;
  await assert.rejects(unpackForms(cut));
  await assert.rejects(packForms([all[0], all[0]], { deflateRaw }), { code: "name" });
});

test("Go reads the same pack, runs a form from it and comes to the same head", { skip: spawnSync("go", ["version"]).status !== 0 && "there is no Go here" }, async () => {
  const { bytes } = await packForms(ids().map(formText), { deflateRaw: (b) => zlib.deflateRawSync(b) });
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "eigenform-")), file = path.join(at, "library.mon");
  try {
    fs.writeFileSync(file, bytes);
    const go = JSON.parse(execFileSync("go", ["run", "./cmd/eigenform", "run", `torus-knot@${file}`, "p=3", "q=5"], { cwd: here, encoding: "utf8" }));
    assert.equal(go.head, run(form("torus-knot"), { params: { p: 3, q: 5 } }).head);
  } finally { fs.rmSync(at, { recursive: true }); }
});

test("a form that was read is a copy, and only a real one is taken as read", () => {
  const src = tiny(), f = read(src);
  src.turn.n = "ghost";
  assert.equal(run(f).turns, 5);
  assert.equal(read(f), f);
  assert.deepEqual(Object.keys(form("latch").inputs), ["wake", "sleep"], "names stay in the order the form gives them");
  assert.equal(code(() => read({ ...tiny(), digest: "x" })), "shape");
});

test("a pack is held to its manifest", async () => {
  const deflateRaw = (b) => zlib.deflateRawSync(b), { bytes } = await packForms([formText("koch")], { deflateRaw });
  const end = bytes.length - 22, fewer = bytes.slice(); fewer[end + 8]--; fewer[end + 10]--;
  await assert.rejects(unpackForms(fewer), { code: "shape" }, "a file that the end does not count");
  const small = (i) => ({ ...tiny(), id: `f${i}` }), many = (n) => packForms(Array.from({ length: n }, (_, i) => small(i)), { deflateRaw });
  assert.equal((await unpackForms((await many(510)).bytes)).size, 510); await assert.rejects(many(511), { code: "range" });
  for (let i = 0; i < bytes.length; i += 7) { const cut = bytes.slice(); cut[i] ^= 0xff; await unpackForms(cut).catch((e) => assert.ok(e instanceof FormError, `${i}: ${e.stack}`)); }
  for (const b of [new Uint8Array(0), new Uint8Array(30), bytes.slice(1), bytes.slice(0, -1)]) await assert.rejects(unpackForms(b), { code: "shape" });
});

test("a prereg param is fixed, and -0 is 0 wherever a form comes from", () => {
  const f = read(tiny({ params: { p: { type: "number", min: 0, max: 9, prereg: 3 } } })), go = (p) => code(() => start(f, { params: { p } }));
  assert.deepEqual([go(3), go(undefined), go(4), go("x")], [null, null, "range", "type"]);
  const zero = (z) => ({ ...tiny(), state: { n: 0, f: ["grid", "x", "y", 1, 1, z] } });
  assert.equal(run(read(zero(-0))).head, run(read(JSON.stringify(zero(0)))).head);
});

test("a run holds its state and nothing else from one turn to the next", () => {
  const term = (i) => ["if", ["=", "n", i], ["let", `v${i}`, ["range", 100], ["len", `v${i}`]], 0];
  const m = start(read(tiny({ with: [["w", ["range", 50]]], turn: { n: ["+", "n", 1, ["*", 0, ["+", ["len", "w"], term(0), term(1)]]] } })));
  m.step(); m.step();
  assert.ok([...m.slot, ...m.known].every((v) => v === null));
});
