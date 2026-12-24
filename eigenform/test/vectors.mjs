// The shared cases that every implementation must match. `node test/vectors.mjs --write` works them out again.
import fs from "node:fs";
import { read, run, evaluate, sha256, canonical, FormError } from "../js/eigenform.js";

const here = new URL("..", import.meta.url), enc = new TextEncoder();
export const formText = (id) => fs.readFileSync(new URL(`forms/${id}.form.json`, here), "utf8");
export const ids = () => fs.readdirSync(new URL("forms/", here)).filter((f) => f.endsWith(".form.json")).map((f) => f.slice(0, -10)).sort();

const RUNS = [
  ["heartbeat"], ["latch"], ["latch", {}, 0, [[0, { wake: true }]]], ["latch", {}, 0, [[0, { wake: true }], [6, { sleep: true }], [9, { wake: true }]]],
  ["ask"], ["ask", {}, 0, [[3, { yes: true }]]], ["ask", {}, 0, [[3, { yes: true, no: true }], [6, { yes: true }]]],
  ["eigenfield"], ["eigenfield", { depth: 5 }, 0, [[8, { taken: 0 }], [16, { taken: -1 }]]],
  ["fixed-point"], ["fixed-point", { from: 1.5 }],
  ["logistic", { growth: 2.8 }], ["logistic", { growth: 3.2 }], ["logistic"], ["logistic", { growth: 3.55 }], ["logistic", { growth: 3.9 }],
  ["koch"], ["koch", { depth: 0 }],
  ["torus-knot"], ["torus-knot", { p: 3, q: 7, laps: 61 }],
  ["spring"], ["spring", { stiffness: 400, damping: 8 }, 0, [[30, { target: 0.2 }], [47, { target: 0.9 }]]],
  ["envelope", {}, 0, [[0, { hit: true }], [25, { hit: true, level: 0.4 }], [60, { level: 0 }]]],
  ["trace"], ["trace", { keep: 0.9 }, 0, [[10, { drop: true, x: 0.99, y: 0.01 }]]],
  ["life"], ["life", { seed: 5 }], ["life", { seed: 42 }],
  ["reaction", {}, 200], ["slime-mold", {}, 60], ["slime-mold", { agents: 300, seed: 11 }, 120, [[50, { scatter: true }]]],
];
const N = ["let", "l", ["list", 3, 1, 2]];
const CASES = [
  ["+", 0.1, 0.2], ["-", 0, 0], ["-", 0], ["/", 1, 3], ["*", 1e-200, 1e-200], ["/", 1, 0], ["*", 1e200, 1e200], ["mod", -1, 24], ["mod", 5.5, -2], ["mod", 1, 0],
  ["round", 2.5, 0], ["round", -2.5, 0], ["round", 1.005, 2], ["round", 1, 13], ["floor", -0.5], ["sqrt", 2], ["sqrt", -1],
  ["sin", 1], ["sin", 1000000], ["sin", 1000001], ["cos", -12345.678], ["cos", 1.5707963267948966], ["sin", 0], ["exp", 1], ["exp", -20.5], ["exp", 700], ["exp", 701], ["exp", -701],
  ["map", "i", ["range", 40], ["sin", ["*", "i", 0.7]]], ["map", "i", ["range", 40], ["cos", ["*", "i", -1.3]]], ["map", "i", ["range", 40], ["exp", ["-", ["*", "i", 1.7], 30]]],
  // Many at once, to catch arithmetic that rounds once where it should round twice.
  ["map", "i", ["range", 4000], ["sin", ["*", "i", 0.37]]], ["map", "i", ["range", 4000], ["cos", ["*", "i", 0.37]]], ["map", "i", ["range", 4000], ["exp", ["-", ["*", "i", 0.01], 20]]],
  ["chance", 0], ["chance", 1, 2, 3], ["chance", 3, 2, 1], ["chance", -1], ["chance", 9007199254740991], ["chance", 0.5],
  ["list", 1e21, 1e-7, 123456789012345680000, 0.000001, 5e-324, 1.7976931348623157e308, -0.5, 100],
  ["mark"], ["mark", ["mark"]], ["mark", ["mark"], ["mark"]], ["mark", 1], ["and", true, false], ["or", true, false], ["not", false], ["and", true, true, true],
  ["if", ["<", 1, 2], ["str", "a\"\\\n\u0001é"], 0], ["if", 1, 2, 3], ["=", ["str", "a"], ["str", "a"]], ["=", 1, true], ["=", ["list"], ["list"]],
  [...N, ["at", "l", 0]], [...N, ["at", "l", 3]], [...N, ["at", "l", 0.5]], [...N, ["set", "l", 1, true]], [...N, ["fold", "a", "b", "l", 10, ["-", "a", "b"]]], [...N, ["let", "l", 1, "l"]],
  ["flat", ["list", ["list", 1, 2], ["list"], ["list", ["list", 3]]]], ["join", ["str", "x = "], 0.5, ["str", ""]], ["range", -1], ["range", 6000000], ["map", "i", ["range", 3000000], "i"],
  ["grid", "x", "y", 3, 2, ["+", ["*", "x", 0.1], "y"]], ["grid", "x", "y", 0, 2, 0], ["grid", "x", "y", 2, 2, 1e300], ["grid", "x", "y", 2, 2, true],
  ["let", "f", ["grid", "x", "y", 5, 5, ["chance", "x", "y"]], ["list", ["total", "f"], ["total", ["relax", "f", 0.99]], ["get", "f", 1.9, 4], ["get", "f", -1, 0], ["get", "f", 5, 0], ["size", "f"], ["relax", "f", 0.5]]],
  ["deposit", ["grid", "x", "y", 3, 3, 0], ["list", ["list", 1.5, 1.2], ["list", 1, 1], ["list", 9, 9]], 0.7, 1], ["deposit", ["grid", "x", "y", 3, 3, 0], ["list", ["list", 1]], 1, 1],
  "x", ["what", 1], ["sin"], ["sin", 1, 2], ["let", "X", 1, 2], [], [1], ["str", 1], null,
];
// Whole forms as text, most of them wrong or hostile: what a reader must refuse, where, and with which code.
const nest = (n, inner = 0) => { for (let i = 0; i < n; i++) inner = ["abs", inner]; return inner; };
const tiny = (more) => ({ apiVersion: "eigenform/v1", kind: "Form", id: "tiny", title: "Tiny", state: { n: 0 }, turn: { n: ["min", 5, ["+", "n", 1]] }, room: 50, ...more });
const draw = (...marks) => ({ view: { box: [0, 0, 9, 9], marks } }), at = ["list", 1, 1], num = { type: "number", min: 0, max: 9, default: 1 };
const twice = (n, first, both) => ["fold", "a", "b", ["range", n], first, both];
const FORMS = [
  tiny(), tiny({ room: 100000 }), tiny({ room: 100001 }), tiny({ room: 1e20 }), tiny({ room: 1.5 }), tiny({ rate: 0 }), tiny({ idea: ["x"] }), tiny({ title: "é 😀 \u2028" }),
  // Cheap to make, endless to write out.
  tiny({ turn: { n: twice(40, 0, ["list", "a", "a"]) } }), tiny({ turn: { n: twice(40, ["str", "x"], ["join", "a", "a"]) } }), tiny({ turn: { n: twice(300, 0, ["list", "a"]) } }), tiny({ turn: { n: twice(255, 0, ["list", "a"]) } }), tiny({ turn: { n: twice(254, 0, ["list", "a"]) } }),
  tiny({ state: { n: 0, f: ["grid", "x", "y", 1024, 1024, 0] }, turn: { n: ["map", "i", ["range", 40], "f"] } }), tiny({ out: { big: { value: twice(40, 0, ["list", "a", "a"]) } } }),
  tiny({ with: [["t", twice(20, ["str", "x"], ["join", "a", "a"])]], turn: { n: ["map", "i", ["range", 99], ["=", "t", "t"]] } }), tiny({ with: [["t", twice(20, ["str", "x"], ["join", "a", "a"])]], ...draw({ mark: "text", each: ["i", ["range", 99]], at, text: "t" }) }),
  tiny({ with: [["l", ["map", "i", ["range", 99999], at]]], ...draw({ mark: "path", each: ["i", ["range", 99]], points: "l" }) }), tiny({ with: [["f", ["grid", "x", "y", 999, 999, 0]]], ...draw({ mark: "field", each: ["i", ["range", 9]], field: "f", high: 1 }) }),
  tiny({ turn: { n: nest(252) } }), tiny({ turn: { n: nest(300) } }), tiny({ with: Array.from({ length: 300 }, (_, i) => ["w" + i, i ? "w" + (i - 1) : 0]) }), tiny({ with: Array.from({ length: 9 }, (_, i) => ["w" + i, nest(40, i ? "w" + (i - 1) : 0)]) }),
  // The same shape in every reader.
  tiny({ with: {} }), tiny({ with: 0 }), tiny({ view: null }), tiny({ view: { box: [0, 0, 1, 1], marks: [], more: 1 } }), tiny({ params: false }), tiny({ in: 0 }), tiny({ out: "" }), tiny({ params: null }), tiny({ same: null }),
  tiny({ out: { v: { value: 1, more: 1 } } }), tiny({ out: { "Bad name!": { value: 1 } } }), tiny({ out: { v: { type: 1, value: 1 } } }), tiny({ out: { v: { type: "number", value: "n" } } }),
  tiny({ params: { p: num } }), tiny({ params: { p: { ...num, prereg: 3 } } }), tiny({ params: { p: { ...num, prereg: null } } }), tiny({ params: { p: { ...num, more: 1 } } }), tiny({ params: { p: { ...num, scale: "cubic" } } }), tiny({ params: { p: { type: "number", default: 1 } } }), tiny({ params: { p: { type: "select", options: [], default: "a" } } }), tiny({ params: { p: { type: "select", options: ["a"], default: "b" } } }),
  tiny({ in: { p: { type: "number", min: "5" } } }), tiny({ in: { p: { type: "number", max: null, default: 1 } } }), tiny({ in: { p: { type: "number", min: 5 } } }), tiny({ in: { p: { type: "text" } } }),
  tiny(draw({ mark: ["circle"], at, r: 1 })), tiny(draw({ mark: "circle", at, r: 1, fill: ["ink"] })), tiny(draw({ mark: "circle", at, r: 1, fill: "constructor" })), tiny(draw({ mark: "path", points: ["list"], close: 1 })), tiny(draw({ mark: "text", at, text: 1, anchor: "left" })),
  tiny(draw({ mark: "circle", at, r: ["/", 1, 0] })), tiny(draw({ mark: "path", points: ["list", 1], width: ["/", 1, 0] })), tiny(draw({ mark: "circle", at, r: 1e307 }, { mark: "circle", at: 1, r: 1 })), tiny(draw({ mark: "circle", at, r: 2, fill: "ink" })),
  tiny(draw({ mark: "path", points: ["list"], stroke: "ink", width: 1e307 })), tiny(draw({ mark: "path", points: ["list"], tone: 1e307 })), tiny(draw({ mark: "path", points: ["list"], width: 1e307 })), tiny({ view: { box: [1e307, 0, 1, 1], marks: [{ mark: "circle", at: 1, r: 1 }] } }),
  ...["stroke", "width", "tone"].map((k) => tiny(draw({ mark: "field", field: ["grid", "x", "y", 2, 2, 1], high: 1, [k]: k === "stroke" ? "ink" : 1 }))),
  // Long drawings and long numbers.
  tiny(draw({ mark: "field", each: ["i", ["range", 5]], field: ["grid", "x", "y", 700, 700, ["mod", ["+", "x", "y"], 2]], high: 1 })), tiny({ view: { box: [1e299, 1e299, 1e299, 1e299], marks: [{ mark: "field", field: ["grid", "x", "y", 200, 200, ["chance", "x", "y"]], high: 1 }] } }),
  tiny({ with: [["l", ["map", "i", ["range", 2000], ["/", "i", 7]]]], turn: { n: ["map", "i", ["range", 2400], "l"] } }), tiny(draw({ mark: "path", points: ["map", "i", ["range", 99999], ["list", 1e299, -1e299]] })),
  tiny({ with: [["l", ["map", "i", ["range", 1000000], ["list"]]]], turn: { n: ["fold", "a", "i", ["range", 500000], 0, ["len", ["flat", "l"]]] } }),
  ...["constructor", "toString", "valueOf", "hasOwnProperty"].map((k) => tiny({ params: { [k]: num }, in: { isPrototypeOf: { type: "number", default: 2 } }, state: { n: 0, propertyIsEnumerable: k }, turn: { n: ["+", k, "isPrototypeOf", "propertyIsEnumerable"] } })),
  tiny({ state: { n: 0, f: ["grid", "x", "y", 1, 1, 1], l: ["list"] }, turn: { l: ["map", "i", ["range", 2400000], "f"] } }), tiny({ state: { n: 0, f: ["grid", "x", "y", 1, 1, 1], l: ["list"] }, turn: { l: ["map", "i", ["range", 40], "f"] } }),
  tiny(draw({ mark: "path", each: ["i", ["range", 1000000]], points: ["list"] })), tiny(draw({ mark: "text", at, text: ["str", "a\u0001\u001f\t\ufffe<"] })), tiny({ title: "\u0002", state: { n: ["let", "n", 1, "n"] } }), tiny({ in: { a: { type: "number" } }, turn: { n: ["let", "a", 1, "a"] } }),
  tiny({ state: { n: 0, s: ["let", "t", twice(19, ["str", "x"], ["join", "a", "a"]), ["join", "t", "t"]] }, turn: { s: ["join", ...Array(9000).fill("s")] } }), tiny({ turn: { n: ["join", ["str", "a"], true] } }),
  tiny({ in: { a: { type: "number", prereg: 0 } } }), tiny({ in: { a: { type: "number", options: [] } } }), tiny({ in: { a: { type: "number", label: "A", group: "g", step: 1, unit: "s", scale: "linear" } } }),
  // There is no -0.
  tiny({ state: { n: 0, c: 0, f: ["grid", "x", "y", 1, 1, 0] }, turn: { n: ["*", -1, "n"], c: ["mod", ["+", "c", 1], 3], f: ["grid", "x", "y", 1, 1, "n"] } }), tiny({ state: { n: 0, f: ["grid", "x", "y", 1, 1, 0] }, turn: { f: ["grid", "x", "y", 1, 1, ["-", 0]], n: ["*", -1, "n"] } }), tiny({ state: { n: 0, f: ["grid", "x", "y", 1, 1, ["*", -1, 0]] } }),
  tiny({ state: { n: 0, f: ["grid", "x", "y", 1, 1, 0] } }), tiny({ params: { p: { ...num, prereg: 0 } }, turn: { n: ["str", "x"] } }),
].map((f) => JSON.stringify(f)).concat([
  JSON.stringify(tiny()).replace('"Tiny"', '"\\ud800"'), JSON.stringify(tiny()).replace('"Tiny"', '"\\ud83d\\ude00 \\\\ud800"'), JSON.stringify(tiny()).replace('"n",1', '"n",1e999'), "{", "[]", "1", "\ufeff" + JSON.stringify(tiny()), JSON.stringify(tiny({ state: { n: 0, f: ["grid", "x", "y", 1, 1, 7] } })).replace("7]", "-0]"), JSON.stringify(tiny({ params: { p: num }, state: { n: 0, f: ["grid", "x", "y", 1, 1, "p"] } })).replace('"default":1', '"default":-0'),
]);
export function work() {
  return {
    note: "Made by test/vectors.mjs. Every implementation must give the same values, error codes, work, heads and drawings.",
    cases: CASES.map((e) => { try { const r = evaluate(e); return { e, value: sha256(enc.encode(canonical(r.value))), work: r.work, ...(typeof r.value === "object" ? {} : { is: r.value }) }; } catch (x) { if (!x.code) throw x; return { e, error: x.code }; } }),
    forms: FORMS.map((text) => { try { const r = run(read(text)); return { text, end: r.end, head: r.head, svg: sha256(enc.encode(r.svg())) }; } catch (x) { if (!(x instanceof FormError)) throw x; return { text, error: x.code }; } }),
    runs: RUNS.map(([form, params = {}, room = 0, told = []]) => {
      const r = run(read(formText(form)), { params, room: room || undefined, in: told });
      return { form, params, room, in: told, end: r.end, turns: r.turns, period: r.period, work: r.work, head: r.head, out: sha256(enc.encode(canonical(r.out))), svg: sha256(enc.encode(r.svg())) };
    }),
  };
}
if (process.argv.includes("--write")) {
  const v = work(), rows = (l) => "[\n" + l.map((x) => "  " + JSON.stringify(x)).join(",\n") + "\n]";
  fs.writeFileSync(new URL("vectors.json", here), `{"note": ${JSON.stringify(v.note)},\n"cases": ${rows(v.cases)},\n"forms": ${rows(v.forms)},\n"runs": ${rows(v.runs)}}\n`);
}
