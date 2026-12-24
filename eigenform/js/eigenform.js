/**
 * eigenform.js: read a form, run it, draw it. No dependencies; runs in a browser, in Node, and anywhere else with ES modules.
 *
 * A form is data (see ../SPEC.md). It has a state and a turn. The turn goes back into itself until it changes nothing
 * ("settled"), comes round to where it was ("cycle"), or has used the room it was given ("room"). There is no other
 * way for anything here to go on in time, and no form can read a clock, reach a network or call its host.
 *
 *   const form = read(json)                                 // checks it; throws FormError
 *   const r = run(form, { params, in: [[3, { wake: true }]] })   // { end, turns, period, state, out, head, ledger, work }
 *   const m = start(form, { params }); m.set("wake", true); m.step(); m.svg()      // the same, one turn at a time
 *
 * The same form gives the same bytes in every implementation: the state after each turn, the ledger's head and the SVG.
 * So no Math.sin, Math.exp or Math.pow here: the language leaves their last digits to the engine.
 */

export class FormError extends Error {
  constructor(code, message) { super(message); this.name = "FormError"; this.code = code; }
}
const fail = (code, message) => { throw new FormError(code, message); };

/** What a turn, a key or a drawing may cost, counted in evaluated nodes. No single value may weigh more than this either. */
export const WORK = 5_000_000;
/** How deep a value or an expression may nest, the most turns a form may ask for, and the longest canonical text of a form in bytes. */
export const DEEP = 256, ROOM = 100_000, LONG = 2 ** 20;

// ---- numbers that are the same everywhere ----

const S = [-1.66666666666666324348e-01, 8.33333333332248946124e-03, -1.98412698298579493134e-04, 2.75573137070700676789e-06, -2.50507602534068634195e-08, 1.58969099521155010221e-10];
const C = [4.16666666666666019037e-02, -1.38888888888741095749e-03, 2.48015872894767294178e-05, -2.75573143513906633035e-07, 2.08757232129817482790e-09, -1.13596475577881948265e-11];
const TWO_OVER_PI = 6.36619772367581382433e-01, P1 = 1.57079632673412561417e+00, P2 = 6.07710050630396597660e-11, P3 = 2.02226624879595063154e-21;
const horner = (c, z) => { let s = c[c.length - 1]; for (let i = c.length - 2; i >= 0; i--) s = s * z + c[i]; return s; };

function circular(x, shift) {
  if (!(x >= -1e6 && x <= 1e6)) fail("number", "sin and cos take -1000000 to 1000000");
  const k = Math.floor(x * TWO_OVER_PI + 0.5), r = ((x - k * P1) - k * P2) - k * P3, z = r * r, q = (((k + shift) % 4) + 4) % 4;
  const v = q % 2 ? (1 - z * 0.5) + (z * z) * horner(C, z) : r + (r * z) * horner(S, z);
  return q > 1 ? -v : v;
}
export const sin = (x) => circular(x, 0), cos = (x) => circular(x, 1);

const LN2_HI = 6.93147180369123816490e-01, LN2_LO = 1.90821492927058770002e-10, ONE_OVER_LN2 = 1.44269504088896338700e+00;
/** 2 to the k, for k from -1010 to 1010: all of them exact. */
const TWO = new Float64Array(2021); TWO[1010] = 1; for (let k = 1; k <= 1010; k++) { TWO[1010 + k] = TWO[1009 + k] * 2; TWO[1010 - k] = TWO[1011 - k] * 0.5; }
export function exp(x) {
  if (x < -700) return 0;
  if (!(x <= 700)) fail("number", "exp takes 700 at most");
  const k = Math.floor(x * ONE_OVER_LN2 + 0.5), r = (x - k * LN2_HI) - k * LN2_LO;
  let s = 1;
  for (let i = 14; i > 0; i--) s = 1 + (r * s) / i;
  return s * TWO[1010 + k];
}

/** A number from 0 up to 1 that depends on whole numbers alone. The same ones always give the same chance. */
export function chance(whole) {
  let h = 0x9e3779b9;
  for (const w of whole) {
    h = Math.imul(h ^ (w >>> 0), 0x85ebca6b); h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  }
  let t = (h + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// ---- values ----

/** A layer of a medium: w x h numbers, kept as 32-bit floats, row by row. */
export class Field {
  constructor(w, h, data = new Float32Array(w * h)) { this.w = w; this.h = h; this.data = data; }
  at(x, y) { return x >= 0 && x < this.w && y >= 0 && y < this.h ? this.data[y * this.w + x] : 0; }
}
export const typeOf = (v) => typeof v === "number" || typeof v === "boolean" || typeof v === "string" ? typeof v : Array.isArray(v) ? "list" : v instanceof Field ? "field" : "nothing";

const need = (v, type, op) => { if (typeOf(v) !== type) fail("type", `${op} needs a ${type}, not a ${typeOf(v)}`); return v; };
const num = (v, op) => { if (typeof v !== "number") need(v, "number", op); return v; };
const finite = (v, op) => { if (v - v !== 0) fail("number", `${op} left the numbers`); return v; };
const whole = (v, op) => { if (!(Number.isInteger(num(v, op)) && Math.abs(v) <= 2 ** 53)) fail("number", `${op} needs a whole number`); return v; };
const size = (v, op) => { if (whole(v, op) < 0) fail("range", `${op} needs 0 or more`); return v; };
const index = (l, i, op) => { if (whole(i, op) < 0 || i >= l.length) fail("range", `${op}: there is no item ${i}`); return i; };
const side = (v, op) => { if (whole(v, op) < 1 || v > 1024) fail("range", `${op} takes sides of 1 to 1024`); return v; };

// ---- the words of the language: [fewest, most, function, what it is for]. m.spend(n) pays for work beyond the node itself. ----

const many = Infinity;
const over = (op, f) => (a) => { let r = num(a[0], op); for (let i = 1; i < a.length; i++) r = finite(f(r, num(a[i], op)), op); return r; };
const order = (op, f) => (a) => f(num(a[0], op), num(a[1], op));
const PLAIN = {
  "+": [2, many, over("+", (x, y) => x + y)],
  "-": [1, 2, (a) => a.length === 1 ? 0 - num(a[0], "-") : finite(num(a[0], "-") - num(a[1], "-"), "-")],
  "*": [2, many, over("*", (x, y) => x * y)],
  "/": [2, 2, over("/", (x, y) => x / y)],
  mod: [2, 2, over("mod", (x, y) => { const q = Math.floor(x / y); return x - q * y; })],
  min: [2, many, over("min", (x, y) => y < x ? y : x)],
  max: [2, many, over("max", (x, y) => y > x ? y : x)],
  abs: [1, 1, (a) => num(a[0], "abs") < 0 ? 0 - a[0] : a[0]],
  floor: [1, 1, (a) => Math.floor(num(a[0], "floor"))],
  round: [2, 2, (a) => { let p = 1; const d = whole(a[1], "round"); if (d < 0 || d > 12) fail("range", "round keeps 0 to 12 places"); for (let i = 0; i < d; i++) p *= 10; return finite(Math.floor(finite(num(a[0], "round") * p, "round") + 0.5) / p, "round"); }],
  sqrt: [1, 1, (a) => { if (num(a[0], "sqrt") < 0) fail("number", "sqrt needs 0 or more"); return Math.sqrt(a[0]); }],
  sin: [1, 1, (a) => sin(num(a[0], "sin"))],
  cos: [1, 1, (a) => cos(num(a[0], "cos"))],
  exp: [1, 1, (a) => exp(num(a[0], "exp"))],
  chance: [1, many, (a) => { for (const v of a) whole(v, "chance"); return chance(a); }],
  "<": [2, 2, order("<", (x, y) => x < y)], "<=": [2, 2, order("<=", (x, y) => x <= y)],
  ">": [2, 2, order(">", (x, y) => x > y)], ">=": [2, 2, order(">=", (x, y) => x >= y)],
  "=": [2, 2, ([x, y], m) => { const t = typeOf(x); if (t !== typeOf(y) || t === "list" || t === "field") fail("type", `= cannot compare a ${t} with a ${typeOf(y)}`); if (t === "string") m.spend(x.length); return x === y; }],
  // Laws of Form: a mark says that nothing inside it is marked. An empty one is marked.
  mark: [0, many, (a) => { let any = false; for (const v of a) if (need(v, "boolean", "mark")) any = true; return !any; }],
  list: [0, many, (a) => a],
  len: [1, 1, (a) => need(a[0], "list", "len").length],
  at: [2, 2, ([l, i]) => l[index(need(l, "list", "at"), i, "at")]],
  set: [3, 3, ([l, i, v], m) => { index(need(l, "list", "set"), i, "set"); m.spend(l.length); const c = l.slice(); c[i] = v; return c; }],
  range: [1, 1, ([n], m) => { m.spend(size(n, "range")); return Array.from({ length: n }, (_, i) => i); }],
  flat: [1, 1, ([l], m) => { let n = 0; m.spend(need(l, "list", "flat").length); for (const p of l) n += need(p, "list", "flat").length; m.spend(n); return l.flat(1); }],
  join: [1, many, (a, m) => { const t = a.map((v) => typeof v === "number" ? canonical(v) : need(v, "string", "join")); m.spend(t.reduce((n, s) => n + s.length, 0)); return t.join(""); }],
  get: [3, 3, ([f, x, y]) => need(f, "field", "get").at(Math.floor(num(x, "get")), Math.floor(num(y, "get")))],
  size: [1, 1, ([f]) => { need(f, "field", "size"); return [f.w, f.h]; }],
  total: [1, 1, ([f], m) => { m.spend(need(f, "field", "total").data.length); let s = 0; for (const v of f.data) s += v; return s; }],
  // One tick of a layer by itself: the mean of the 3 x 3 around it (nothing beyond the edge, always over 9), times what is kept.
  relax: [2, 2, ([f, keep], m) => {
    const { w, h, data } = need(f, "field", "relax"); num(keep, "relax"); m.spend(data.length);
    const o = new Field(w, h), n = o.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let v = y ? y - 1 : 0, b = y < h - 1 ? y + 1 : y; v <= b; v++) for (let u = x ? x - 1 : 0, r = x < w - 1 ? x + 1 : x; u <= r; u++) s += data[v * w + u];
      n[y * w + x] = (s / 9) * keep;
      if (n[y * w + x] - n[y * w + x] !== 0) fail("number", "relax left the numbers");
    }
    return o;
  }],
  // Traces left in a layer, one after another, each held at most. A place outside it takes none.
  deposit: [4, 4, ([f, places, amount, most], m) => {
    need(f, "field", "deposit"); need(places, "list", "deposit"); num(amount, "deposit"); num(most, "deposit"); m.spend(f.data.length + places.length);
    const o = new Field(f.w, f.h, f.data.slice());
    for (const p of places) {
      if (need(p, "list", "deposit").length < 2) fail("range", "deposit needs places of [x, y]");
      const x = Math.floor(num(p[0], "deposit")), y = Math.floor(num(p[1], "deposit"));
      if (x < 0 || x >= f.w || y < 0 || y >= f.h) continue;
      const i = y * f.w + x, v = o.data[i] + amount; o.data[i] = v < most ? v : most;
      if (o.data[i] - o.data[i] !== 0) fail("number", "deposit left the numbers");
    }
    return o;
  }],
};
/** These bind a name or choose what to evaluate, so they are not functions of values. and, or, not are written in marks. */
const SPECIAL = ["str", "if", "let", "map", "fold", "grid", "and", "or", "not"];
export const WORDS = [...Object.keys(PLAIN), ...SPECIAL];

const NAME = /^[a-z][A-Za-z0-9]{0,31}$/;

/** How deep an expression goes, counting on through the working names it uses, so that nothing here can run out of stack. */
function depth(e, known, at = 0) {
  let most = at + (typeof e === "string" ? known[e] || 0 : 0);
  if (most > DEEP) fail("range", `an expression nests more than ${DEEP} deep`);
  if (Array.isArray(e)) for (let i = 1; i < e.length; i++) most = Math.max(most, depth(e[i], known, at + 1));
  return most;
}

/** Turns an expression into a function of the machine. names: name -> (m) => value. Every node pays 1 when it is evaluated. */
function compile(e, names, slots) {
  const node = (f) => (m) => { if (--m.left < 0) fail("work", "one turn takes too much work"); return f(m); };
  const sub = (x, more) => compile(x, more || names, slots);
  if (typeof e === "number") { const v = e + 0; return node(() => v); } // -0 is written 0, so it is 0
  if (typeof e === "boolean") return node(() => e);
  if (typeof e === "string") return e in names ? node(names[e]) : fail("name", `nothing here is called "${e}"`);
  if (!Array.isArray(e) || typeof e[0] !== "string") return fail("shape", "an expression is a number, true, false, a name, or a list that starts with a word");
  const [op, ...a] = e, count = (lo, hi) => { if (a.length < lo || a.length > hi) fail("arity", `${op} takes ${lo === hi ? lo : hi === many ? lo + " or more" : lo + " to " + hi}, not ${a.length}`); };
  const bind = (...new_) => {
    const inner = Object.create(names), at = new_.map((n) => {
      if (typeof n !== "string" || !NAME.test(n)) fail("shape", `${op} needs a name like "x"`);
      if (n in inner) fail("name", `"${n}" is already the name of something here`);
      const i = slots.n++; inner[n] = (m) => m.slot[i]; return i;
    });
    return [inner, ...at];
  };
  if (Object.hasOwn(PLAIN, op)) {
    const [lo, hi, f] = PLAIN[op]; count(lo, hi);
    const c = a.map((x) => sub(x));
    if (c.length === 1) { const [x] = c; return node((m) => f([x(m)], m)); }
    if (c.length === 2) { const [x, y] = c; return node((m) => { const p = x(m); return f([p, y(m)], m); }); }
    return node((m) => { const v = new Array(c.length); for (let i = 0; i < c.length; i++) v[i] = c[i](m); return f(v, m); });
  }
  switch (op) {
    case "str": { count(1, 1); if (typeof a[0] !== "string") fail("shape", "str holds a text"); return node(() => a[0]); }
    case "not": count(1, 1); return sub(["mark", ...a]);
    case "or": count(1, many); return sub(["mark", ["mark", ...a]]);
    case "and": count(1, many); return sub(["mark", ...a.map((x) => ["mark", x])]);
    case "if": { count(3, 3); const [c, y, n] = a.map((x) => sub(x)); return node((m) => need(c(m), "boolean", "if") ? y(m) : n(m)); }
    case "let": { count(3, 3); const v = sub(a[1]), [inner, i] = bind(a[0]), body = sub(a[2], inner); return node((m) => { m.slot[i] = v(m); return body(m); }); }
    case "map": { count(3, 3); const l = sub(a[1]), [inner, i] = bind(a[0]), body = sub(a[2], inner);
      return node((m) => { const v = need(l(m), "list", "map"), o = new Array(v.length); for (let k = 0; k < v.length; k++) { m.slot[i] = v[k]; o[k] = body(m); } return o; }); }
    case "fold": { count(5, 5); const l = sub(a[2]), first = sub(a[3]), [inner, i, j] = bind(a[0], a[1]), body = sub(a[4], inner);
      return node((m) => { const v = need(l(m), "list", "fold"); let r = first(m); for (let k = 0; k < v.length; k++) { m.slot[i] = r; m.slot[j] = v[k]; r = body(m); } return r; }); }
    case "grid": { count(5, 5); const w = sub(a[2]), h = sub(a[3]), [inner, i, j] = bind(a[0], a[1]), body = sub(a[4], inner);
      return node((m) => { const W = side(w(m), "grid"), H = side(h(m), "grid"), o = new Field(W, H);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { m.slot[i] = x; m.slot[j] = y; const n = y * W + x; o.data[n] = num(body(m), "grid"); if (o.data[n] - o.data[n] !== 0) fail("number", "grid left the numbers"); }
        return o; }); }
  }
  return fail("name", `there is no word "${op}"`);
}

// ---- a form ----

const KEYS = ["apiVersion", "kind", "id", "title", "idea", "family", "params", "in", "state", "with", "turn", "same", "room", "rate", "out", "view"];
const MARKS = { path: ["points"], circle: ["at", "r"], box: ["at", "size"], text: ["at", "text"], field: ["field", "high"] };
const MAY = { path: ["close"], circle: [], box: ["corner"], text: ["size", "anchor"], field: ["low"] };
const DEF = { min: "number", max: "number", step: "number", scale: "string", unit: "string", label: "string", group: "string", options: "list", type: "string", default: "any", prereg: "any" };
const STYLE = ["fill", "stroke", "width", "tone"];
/** Colours are named, never given: a theme says what they are. The value is what shows where no theme is set. */
export const COLOURS = { ink: "#131826", mute: "#566078", line: "#cbd2e1", card: "#ffffff", floor: "#e7ebf4", "on-floor": "#5b6785", "mute-floor": "#8791a8", accent: "#0a6fab", "accent-bg": "#d9ecf8", "on-accent": "#ffffff", item: "#6d4fd6", mark: "#d1512e", ok: "#176b47", warn: "#855300", bad: "#b52832", s1: "#1870a1", s2: "#d1512e", s3: "#651c88", s4: "#772c18", s5: "#297d2d", s6: "#a860af" };
const plain = (v) => v && typeof v === "object" && !Array.isArray(v);
const entries = (o) => Object.keys(o).sort().map((k) => [k, o[k]]);

function checkValue(def, v, what) {
  if (def.type === "number" || def.type === "angle") {
    if (typeof v !== "number" || v - v !== 0) fail("type", `${what} is a number`);
    if ((def.min !== undefined && v < def.min) || (def.max !== undefined && v > def.max)) fail("range", `${what} goes from ${def.min} to ${def.max}`);
    return v + 0;
  } else if (def.type === "boolean" || def.type === "pulse") { if (typeof v !== "boolean") fail("type", `${what} is true or false`); }
  else if (!def.options.includes(v)) fail("range", `${what} is one of ${def.options.join(", ")}`);
  return v;
}

/** A param or an in, as eigen-form's defineParams has them. */
function define(d, what, types) {
  if (!plain(d) || !types.includes(d.type)) fail("shape", `${what} is one of ${types.join(", ")}`);
  for (const k of Object.keys(d)) if (!Object.hasOwn(DEF, k) || (DEF[k] !== "any" && typeOf(d[k]) !== DEF[k])) fail("shape", `${what} cannot have that ${k}`);
  if (what.startsWith("in ") && (d.options !== undefined || d.prereg !== undefined)) fail("shape", `${what} has no options and is never fixed`);
  if (d.scale !== undefined && !["linear", "log", "log-complement"].includes(d.scale)) fail("shape", `${what} has no such scale`);
  if (d.type === "select" && !(d.options?.length && d.options.every((o) => typeof o === "string"))) fail("shape", `${what} needs options`);
}

const checked = new WeakSet();
/** Checks a form and makes it ready to run. Takes the parsed JSON, or its text. A form that was read already comes back as it is. */
export function read(source) {
  if (checked.has(source)) return source;
  let src = source;
  if (typeof source === "string") try { src = JSON.parse(source); } catch (e) { fail("shape", `this is not JSON: ${e.message}`); }
  if (!plain(src) || src.apiVersion !== "eigenform/v1" || src.kind !== "Form") fail("shape", 'a form says "apiVersion": "eigenform/v1", "kind": "Form"');
  const bytes = utf8(canonical(src));
  if (bytes.length > LONG) fail("range", `a form takes at most ${LONG} bytes`);
  if (src === source) src = structuredClone(src); // a copy, so nobody can change it under a running form; its names keep their order
  for (const k of Object.keys(src)) if (!KEYS.includes(k)) fail("shape", `a form has no "${k}"`);
  if (typeof src.id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(src.id)) fail("shape", "a form needs an id like slime-mold");
  if (typeof src.title !== "string" || !src.title) fail("shape", "a form needs a title");
  for (const k of ["idea", "family"]) if (src[k] !== undefined && typeof src[k] !== "string") fail("shape", `${k} is a text`);
  if (!plain(src.state) || !plain(src.turn)) fail("shape", "a form needs a state and a turn");
  if (!Number.isInteger(src.room) || src.room < 1) fail("shape", "a form needs room: how many turns it may take");
  if (src.room > ROOM) fail("range", `a form may take at most ${ROOM} turns`);
  if (src.rate !== undefined && !(typeof src.rate === "number" && src.rate > 0)) fail("shape", "rate is turns a second");
  const names = Object.create(null), slots = { n: 0 }, known = Object.create(null);
  const add = (n, get) => { if (!NAME.test(n)) fail("shape", `"${n}" is not a name; use letters and digits, a small letter first`); if (n in names) fail("name", `two things are called "${n}"`); names[n] = get; };
  const make = (e, scope) => { depth(e, known); return compile(e, scope, slots); }, params = src.params ?? {}, inputs = src.in ?? {}, outs = src.out ?? {}, withs = src.with ?? [];
  if (!plain(params) || !plain(inputs) || !plain(outs)) fail("shape", "params, in and out hold names");
  if (!Array.isArray(withs)) fail("shape", "with holds [name, expression] pairs");
  for (const [k, d] of entries(params)) {
    define(d, `param ${k}`, ["number", "angle", "boolean", "select"]);
    if ((d.type === "number" || d.type === "angle") && !(typeof d.min === "number" && typeof d.max === "number")) fail("shape", `param ${k} needs min and max`);
    checkValue(d, d.prereg ?? d.default, `param ${k}`);
    add(k, (m) => m.params[k]);
  }
  const start_ = Object.assign(Object.create(null), names);
  for (const [k, d] of entries(inputs)) {
    define(d, `in ${k}`, ["number", "boolean", "pulse"]);
    checkValue(d, restOf(d), `in ${k}`);
    add(k, (m) => m.in[k]);
  }
  const init = entries(src.state).map(([k, e]) => [k, make(e, start_)]);
  for (const [k] of init) add(k, (m) => m.state[k]);
  withs.forEach((w, i) => {
    if (!Array.isArray(w) || w.length !== 2 || typeof w[0] !== "string") fail("shape", "with holds [name, expression] pairs");
    const deep = depth(w[1], known) + 1, c = compile(w[1], names, slots);
    add(w[0], (m) => { if (!m.has[i]) { m.known[i] = c(m); m.has[i] = true; } return m.known[i]; });
    known[w[0]] = deep;
  });
  const c = (e) => make(e, names);
  const turn = entries(src.turn).map(([k, e]) => { if (!Object.hasOwn(src.state, k)) fail("name", `the turn changes "${k}", which is not in the state`); return [k, c(e)]; });
  const out = entries(outs).map(([k, o]) => {
    if (!NAME.test(k) || !plain(o) || o.value === undefined || (o.type !== undefined && typeof o.type !== "string") || Object.keys(o).some((p) => p !== "type" && p !== "value")) fail("shape", `out ${k} needs a name, a type and a value`);
    return [k, c(o.value)]; });
  const same = src.same === undefined ? null : c(src.same);
  let view = null;
  if (src.view !== undefined) {
    if (!plain(src.view) || Object.keys(src.view).some((k) => k !== "box" && k !== "marks")) fail("shape", "a view has a box and marks");
    const { box, marks } = src.view;
    if (!Array.isArray(box) || box.length !== 4 || !box.every((v) => typeof v === "number") || !Array.isArray(marks)) fail("shape", "a view has a box [x, y, width, height] and marks");
    view = { box, marks: marks.map((k) => {
      if (!plain(k) || typeof k.mark !== "string" || !Object.hasOwn(MARKS, k.mark)) fail("shape", `a mark is one of ${Object.keys(MARKS).join(", ")}`);
      for (const p of MARKS[k.mark]) if (k[p] === undefined) fail("shape", `${k.mark} needs ${p}`);
      for (const p of Object.keys(k)) if (!["mark", "each", "when", ...(k.mark === "field" ? ["fill"] : STYLE), ...MARKS[k.mark], ...MAY[k.mark]].includes(p)) fail("shape", `${k.mark} has no ${p}`);
      for (const p of ["fill", "stroke"]) if (k[p] !== undefined && !(typeof k[p] === "string" && Object.hasOwn(COLOURS, k[p]))) fail("shape", `there is no colour ${k[p]}`);
      if (k.close !== undefined && typeof k.close !== "boolean") fail("shape", "close is true or false");
      if (k.anchor !== undefined && !["start", "middle", "end"].includes(k.anchor)) fail("shape", "anchor is start, middle or end");
      let mine = names, i = -1, list = null;
      if (k.each !== undefined) {
        if (!Array.isArray(k.each) || k.each.length !== 2 || typeof k.each[0] !== "string" || !NAME.test(k.each[0])) fail("shape", "each is [name, list]");
        if (k.each[0] in names) fail("name", `"${k.each[0]}" is already the name of something here`);
        list = c(k.each[1]); i = slots.n++; const at = i; mine = Object.create(names); mine[k.each[0]] = (m) => m.slot[at];
      }
      const f = {};
      for (const p of ["when", "points", "at", "r", "size", "corner", "text", "field", "low", "high", "width", "tone"]) if (k[p] !== undefined) f[p] = make(k[p], mine);
      return { src: k, list, i, f };
    }) };
  }
  const form = { src, id: src.id, title: src.title, params, inputs, init, turn, same, out, view, room: src.room, rate: src.rate || 30, slots: slots.n, digest: sha256(bytes) };
  checked.add(form);
  return form;
}
const restOf = (d) => d.default ?? (d.type === "number" ? 0 : false);

// ---- running ----

/** A form in time. step() takes one turn and says { end, turns, period }: end is "settled", "cycle" or null. */
export function start(form, { params = {}, room } = {}) {
  if (room === undefined) room = form.room;
  if (!Number.isSafeInteger(room) || room < 1) fail("range", "room is a whole number, 1 or more");
  let seq = 0;
  const m = {
    form, room, params: {}, in: {}, state: {}, slot: new Array(form.slots), known: [], has: [], left: 0,
    turns: 0, since: 0, end: null, period: 0, work: 0, ledger: [], head: "",
    spend(n) { if ((m.left -= n) < 0) fail("work", "one turn takes too much work"); },
  };
  for (const k of Object.keys(params)) if (!Object.hasOwn(form.params, k)) fail("name", `there is no param ${k}`);
  for (const [k, d] of entries(form.params)) {
    m.params[k] = checkValue(d, Object.hasOwn(params, k) && params[k] !== undefined ? params[k] : d.prereg ?? d.default, `param ${k}`);
    if (d.prereg !== undefined && m.params[k] !== d.prereg) fail("range", `param ${k} is fixed at ${d.prereg}`);
  }
  for (const [k, d] of entries(form.inputs)) m.in[k] = checkValue(d, restOf(d), `in ${k}`);
  const fresh = () => { m.left = WORK; m.has.fill(false); m.known.fill(null); m.slot.fill(null); }; // nothing is held from one turn to the next but the state
  const keyOf = () => { fresh(); return digest(form.same ? form.same(m) : m.state); }; // a value also has a weight of its own, see weigh()
  // Blocks have the shape of CogOS's CogBlock, so a reader of those can check a run made here.
  const append = (from, type, payload) => {
    const b = { v: 1, seq: seq++, ts: m.turns, from, type, payload, prev: [m.head] };
    m.head = sha256(utf8(canonical(b))); m.ledger.push({ ...b, hash: m.head });
  };
  m.genesis = m.head = sha256(utf8(canonical({ form: form.digest, params: m.params })));
  fresh(); const first = {}; for (const [k, f] of form.init) first[k] = f(m); m.state = first;
  let key = keyOf(), past = new Map([[key, 0]]);
  append("system", "start", { form: form.digest, id: form.id, params: m.params, state: digest(m.state) });

  const told = {};
  /** Tells the form something from outside. It is seen from the next turn on; a pulse, by that turn only. */
  m.set = (name, value) => { if (!Object.hasOwn(form.inputs, name)) fail("name", `there is no in ${name}`); told[name] = checkValue(form.inputs[name], value, `in ${name}`); };
  /** What a turn went round with is only comparable while what it is told stays the same. */
  const hear = () => {
    const news = {};
    for (const [k, d] of entries(form.inputs)) { const v = Object.hasOwn(told, k) ? told[k] : d.type === "pulse" ? false : m.in[k]; delete told[k]; if (v !== m.in[k]) news[k] = m.in[k] = v; }
    if (!Object.keys(news).length) return;
    append("in", "act", news); past = new Map([[key, m.turns]]); m.since = m.turns; m.end = null; m.period = 0;
  };
  m.pending = () => Object.keys(told).length > 0 || entries(form.inputs).some(([k, d]) => d.type === "pulse" && m.in[k]);
  m.step = () => {
    hear(); fresh();
    const before = m.state, next = { ...before };
    for (const [k, f] of form.turn) next[k] = f(m);
    m.work += WORK - m.left; m.turns++; m.state = next;
    const k = keyOf();
    if (k === key) { m.state = before; m.end = "settled"; m.period = 0; }
    else if (m.end !== "cycle") { if (past.has(k)) { m.end = "cycle"; m.period = m.turns - past.get(k); past.clear(); } else { m.end = null; past.set(k, m.turns); } }
    key = k;
    append("form", "tick", { state: form.same ? digest(m.state) : k }); // what settled is the same state, so its hash is too
    return { end: m.end, turns: m.turns, period: m.period };
  };
  /** Whether the next turn would hear anything that is not so already. */
  m.news = () => entries(form.inputs).some(([k, d]) => (Object.hasOwn(told, k) ? told[k] : d.type === "pulse" ? false : m.in[k]) !== m.in[k]);
  m.finish = (end) => { append("system", "end", { end, turns: m.turns, period: m.period }); };
  m.out = () => { fresh(); const o = Object.fromEntries(form.out.map(([k, f]) => [k, f(m)])); weigh(o); return o; };
  m.scene = () => { fresh(); return scene(form, m); };
  m.svg = (opts) => svg(form, m.scene(), opts);
  return m;
}

/** Runs a form to its end. in: [[turn, { name: value }], ...] tells it things before that turn is taken, counted from 0. */
export function run(form, { params, room, in: told = [] } = {}) {
  const m = start(form, { params, room }), later = [...told].sort((a, b) => a[0] - b[0]);
  let end = null;
  while (!end) {
    if (m.turns >= m.room) { end = "room"; break; }
    while (later.length && later[0][0] <= m.turns) for (const [k, v] of entries(later.shift()[1])) m.set(k, v);
    m.step();
    if (m.end && !later.length && !m.pending()) end = m.end;
  }
  m.finish(end);
  const out = m.out(), drawing = m.svg();
  return { end, turns: m.turns, period: m.period, state: m.state, out, head: m.head, genesis: m.genesis, ledger: m.ledger, work: m.work, svg: () => drawing };
}

// ---- drawing ----

const pair = (v, what) => { if (need(v, "list", what).length < 2) fail("range", `${what} needs [x, y]`); return [num(v[0], what), num(v[1], what)]; };
/** What a form looks like now, as a flat list of marks with every number worked out. Any renderer can draw this. */
export function scene(form, m) {
  const o = [];
  if (!form.view) return o;
  for (const { src, list, i, f } of form.view.marks) for (const v of list ? need(list(m), "list", "each") : [null]) {
    m.spend(10); // a mark that draws nothing still has to be kept
    if (list) m.slot[i] = v;
    if (f.when && !need(f.when(m), "boolean", "when")) continue;
    const k = { mark: src.mark };
    if (src.mark === "path") { const l = need(f.points(m), "list", "points"); m.spend(l.length); k.points = l.map((p) => pair(p, "points")); k.close = src.close === true; }
    else if (src.mark === "field") { k.field = need(f.field(m), "field", "field"); m.spend(k.field.data.length); k.low = f.low ? num(f.low(m), "low") : 0; k.high = num(f.high(m), "high"); }
    else k.at = pair(f.at(m), "at");
    if (f.r) k.r = num(f.r(m), "r");
    if (f.size) k.size = src.mark === "box" ? pair(f.size(m), "size") : num(f.size(m), "size");
    if (f.corner) k.corner = num(f.corner(m), "corner");
    if (f.text) { const t = f.text(m); k.text = typeof t === "number" ? canonical(t) : need(t, "string", "text"); m.spend(k.text.length); k.anchor = src.anchor || "middle"; }
    for (const p of ["fill", "stroke"]) if (src[p]) k[p] = src[p];
    if (f.width) k.width = num(f.width(m), "width");
    if (f.tone) k.tone = num(f.tone(m), "tone");
    o.push(k);
  }
  return o;
}

const n2 = (v) => { const r = Math.floor(finite(v * 100, "drawing") + 0.5) / 100; return canonical(r === 0 ? 0 : r); };
/** Text as XML can hold it: a control character has no way to be there. */
const xml = (s) => s.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "\ufffd").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colour = (c) => `var(--su-${c},${COLOURS[c]})`;
const LEVELS = 12;
export function svg(form, marks, { label = form.title } = {}) {
  const box = form.view ? form.view.box : [0, 0, 1, 1], o = []; let left = WORK;
  const write = (s) => { if ((left -= s.length) < 0) fail("work", "a drawing is too large"); return s; };
  const put = (s) => o.push(write(s));
  for (const k of marks) {
    const look = `fill="${k.fill ? colour(k.fill) : "none"}"${k.stroke ? ` stroke="${colour(k.stroke)}" stroke-width="${n2(k.width ?? 1)}" stroke-linecap="round" stroke-linejoin="round"` : ""}${k.tone === undefined ? "" : ` opacity="${n2(k.tone)}"`}`;
    if (k.mark === "path") { if (k.points.length) { const d = k.points.map((p) => write(n2(p[0]) + " " + n2(p[1]))).join("L"); o.push(`<path d="M${d}`, write(`${k.close ? "Z" : ""}" ${look}/>`)); } }
    else if (k.mark === "circle") put(`<circle cx="${n2(k.at[0])}" cy="${n2(k.at[1])}" r="${n2(k.r)}" ${look}/>`);
    else if (k.mark === "box") put(`<rect x="${n2(k.at[0])}" y="${n2(k.at[1])}" width="${n2(k.size[0])}" height="${n2(k.size[1])}"${k.corner === undefined ? "" : ` rx="${n2(k.corner)}"`} ${look}/>`);
    else if (k.mark === "text") put(`<text x="${n2(k.at[0])}" y="${n2(k.at[1])}" font-size="${n2(k.size ?? 6)}" text-anchor="${k.anchor}" ${look}>${xml(k.text)}</text>`);
    else { // A field in 12 steps, one path for each, made of runs along the rows. It fills the view's box.
      const { w, h, data } = k.field, sx = box[2] / w, sy = box[3] / h, runs = Array.from({ length: LEVELS + 1 }, () => []);
      const level = (v) => { const t = Math.floor(((v - k.low) / (k.high - k.low)) * LEVELS + 0.5); return t >= LEVELS ? LEVELS : t > 0 ? t : 0; };
      for (let y = 0; y < h; y++) for (let x = 0; x < w;) {
        const l = level(data[y * w + x]); let e = x + 1; while (e < w && level(data[y * w + e]) === l) e++;
        if (l) runs[l].push(write(`M${n2(box[0] + x * sx)} ${n2(box[1] + y * sy)}H${n2(box[0] + e * sx)}V${n2(box[1] + (y + 1) * sy)}H${n2(box[0] + x * sx)}Z`));
        x = e;
      }
      runs.forEach((r, l) => { if (r.length) o.push(`<path d="${r.join("")}`, write(`" fill="${colour(k.fill || "on-floor")}" opacity="${n2(l / LEVELS)}"/>`)); });
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.map(n2).join(" ")}" role="img" aria-label="${xml(label)}">${o.join("")}</svg>`;
}

// ---- one text and one name for each value ----

const by = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/**
 * Holds a value to WORK items and DEEP levels before anything walks through it. Lists can share their parts, so a value
 * that was cheap to make can be endless to write out: every part is counted as often as it is seen. A number weighs 8,
 * for its digits; a text its characters; a field 100, for its hash, and its places; anything else 1.
 */
function weigh(v) {
  let left = WORK;
  const pay = (n) => { if ((left -= n) < 0) fail("work", "a value is too large"); };
  const text = (s) => { pay(s.length); if (/\p{Surrogate}/u.test(s)) fail("shape", "a text holds half a character"); };
  const go = (v, at) => {
    pay(typeof v === "number" ? 8 : 1);
    if (typeof v === "number") { if (v - v !== 0) fail("number", "not a number that JSON can hold"); }
    else if (typeof v === "string") text(v);
    else if (v instanceof Field) pay(100 + v.data.length); // it is hashed each time
    else if (Array.isArray(v) || plain(v)) {
      if (at >= DEEP) fail("range", `a value nests more than ${DEEP} deep`);
      if (Array.isArray(v)) for (const x of v) go(x, at + 1);
      else for (const k of Object.keys(v).sort(by)) { text(k); go(v[k], at + 1); }
    } else if (typeof v !== "boolean") fail("shape", "not a value that a form can hold");
  };
  go(v, 0);
}
/** Canonical JSON: keys sorted, no space, numbers as JavaScript writes them (RFC 8785). A field stands as its size and the hash of its bytes. */
export function canonical(v) { weigh(v); return write(v); }
function write(v) {
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(write).join(",")}]`;
  if (v instanceof Field) return `{"field":[${v.w},${v.h},"${sha256(bytesOf(v))}"]}`;
  return `{${Object.keys(v).sort(by).map((k) => JSON.stringify(k) + ":" + write(v[k])).join(",")}}`;
}
const digest = (v) => sha256(utf8(canonical(v)));
const enc = new TextEncoder(), utf8 = (s) => enc.encode(s);
function bytesOf(f) { const o = new Uint8Array(f.data.length * 4), d = new DataView(o.buffer); for (let i = 0; i < f.data.length; i++) d.setFloat32(i * 4, f.data[i] + 0, true); return o; } // -0 is 0 here too

const K = new Uint32Array(64), H0 = new Uint32Array(8);
{ // The first 32 bits of the fractional parts of the cube and square roots of the first 64 primes, worked out in whole numbers.
  const root = (n, p) => { let lo = 0n, hi = 1n << 40n; const x = BigInt(n) << BigInt(32 * p); while (hi - lo > 1n) { const mid = (lo + hi) >> 1n; if (mid ** BigInt(p) <= x) lo = mid; else hi = mid; } return Number(lo & 0xffffffffn); };
  for (let n = 2, i = 0; i < 64; n++) { let prime = true; for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false; if (prime) { K[i] = root(n, 3); if (i < 8) H0[i] = root(n, 2); i++; } }
}
/** SHA-256 as lowercase hex. The browser's own is only there as a promise, and a turn does not wait. */
export function sha256(bytes) {
  const n = bytes.length, end = ((n + 8) >> 6) * 64 + 64, b = new Uint8Array(end), v = new DataView(b.buffer), h = H0.slice(), w = new Uint32Array(64);
  b.set(bytes); b[n] = 128; v.setUint32(end - 8, Math.floor(n / 536870912)); v.setUint32(end - 4, (n << 3) >>> 0);
  for (let o = 0; o < end; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const x = w[i - 15], y = w[i - 2]; w[i] = w[i - 16] + w[i - 7] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)); }
    let [A, B, C_, D, E, F, G, H] = h;
    for (let i = 0; i < 64; i++) {
      const t = (H + (((E >>> 6) | (E << 26)) ^ ((E >>> 11) | (E << 21)) ^ ((E >>> 25) | (E << 7))) + ((E & F) ^ (~E & G)) + K[i] + w[i]) | 0;
      const u = ((((A >>> 2) | (A << 30)) ^ ((A >>> 13) | (A << 19)) ^ ((A >>> 22) | (A << 10))) + ((A & B) ^ (A & C_) ^ (B & C_))) | 0;
      H = G; G = F; F = E; E = (D + t) | 0; D = C_; C_ = B; B = A; A = (t + u) | 0;
    }
    h[0] += A; h[1] += B; h[2] += C_; h[3] += D; h[4] += E; h[5] += F; h[6] += G; h[7] += H;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, "0")).join("");
}

/** Evaluates one expression by itself, for the shared cases in vectors.json. */
export function evaluate(e) {
  weigh(e); depth(e, Object.create(null));
  const slots = { n: 0 }, f = compile(e, Object.create(null), slots), m = { slot: [], has: [], known: [], left: WORK, spend(n) { if ((m.left -= n) < 0) fail("work", "too much work"); } };
  const value = f(m); return { value, work: WORK - m.left };
}
