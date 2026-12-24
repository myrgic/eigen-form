// <eigen-form> on a page that is only pretended: time, loading and the screen are moved by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { formText } from "./vectors.mjs";

const frames = [], loads = {}; let now = 0, still = false;
class Page extends EventTarget {
  attributes = {}; style = {}; innerHTML = ""; isConnected = false; script = null;
  getAttribute(k) { return this.attributes[k.toLowerCase()] ?? null; }
  hasAttribute(k) { return this.getAttribute(k) !== null; }
  #change(k) { if (this.constructor.observedAttributes.includes(k)) this.attributeChangedCallback(k); }
  setAttribute(k, v) { this.attributes[k] = String(v); this.#change(k); }
  removeAttribute(k) { delete this.attributes[k]; this.#change(k); }
  querySelector() { return this.script && { textContent: this.script }; }
}
Object.assign(globalThis, {
  HTMLElement: Page, customElements: { get() {}, define() {} }, matchMedia: () => ({ matches: still }),
  IntersectionObserver: class { constructor(f) { this.f = f; } observe(el) { el.seen = (isIntersecting) => this.f([{ isIntersecting }]); } disconnect() {} },
  requestAnimationFrame: (f) => frames.push(f), cancelAnimationFrame: (id) => { frames[id - 1] = null; },
  fetch: (src) => new Promise((done) => { loads[src] = (text) => done({ ok: text !== null, status: 404, text: async () => text }); }),
});
const { EigenForm } = await import("../js/element.js");
const { read, start, run } = await import("../js/eigenform.js");

const tick = (n = 1) => { for (let i = 0; i < n; i++) { now += 100; for (const f of frames.splice(0)) f?.(now); } };
const settle = () => new Promise((r) => setTimeout(r, 5));
const put = (attributes = {}, script = null) => {
  const el = new EigenForm(), log = el.log = []; el.script = script;
  for (const t of ["settled", "cycle", "room", "fault"]) el.addEventListener(t, () => log.push(t));
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  el.isConnected = true; el.connectedCallback(); return el;
};
const count = (more) => JSON.stringify({ apiVersion: "eigenform/v1", kind: "Form", id: "count", title: "Count", state: { n: 0 }, turn: { n: ["+", "n", 1] }, room: 20, ...more });

test("it settles, says so once, rests, and goes on when it is told something", () => {
  const el = put({}, formText("latch")); tick(50);
  assert.deepEqual(el.log, ["settled"]);
  assert.equal(frames.length, 0, "a page at rest asks for no frames");
  el.set("wake"); tick(50);
  assert.equal(el.machine.state.awake, true);
  assert.deepEqual(el.log, ["settled", "settled"]);
  assert.match(el.innerHTML, /awake/);
});

test("the ledger's head stays right however long the page is open", () => {
  const el = put({ rate: 5000 }, formText("heartbeat")); while (el.machine.turns < 5000) tick();
  const m = start(read(formText("heartbeat"))); while (m.turns < el.machine.turns) m.step();
  assert.equal(el.machine.head, m.head);
  assert.ok(el.machine.ledger.length <= 4096);
  assert.equal(el.machine.ledger.at(-1).seq, m.ledger.at(-1).seq);
  assert.deepEqual(el.log, ["cycle"]);
  el.disconnectedCallback();
});

test("it stops where its room ends, and has that room again when it hears something new", () => {
  const el = put({}, count({ in: { more: { type: "number", default: 0 } } })); tick(50);
  assert.deepEqual([el.machine.turns, el.log, frames.length], [20, ["room"], 0]);
  el.set("more", 1); tick(50);
  assert.deepEqual([el.machine.turns, el.log], [40, ["room", "room"]]);
});

test("what is loaded last is shown, and what was said early is kept", async () => {
  const el = put({ src: "a" });
  el.param("stiffness", 300); el.set("target", 0.25);
  el.setAttribute("src", "b"); loads.b(formText("spring")); await settle(); loads.a(formText("koch")); await settle();
  assert.equal(el.form.id, "spring");
  assert.equal(el.machine.params.stiffness, 300);
  tick(200); assert.ok(Math.abs(el.machine.state.x - 0.25) < 0.01);
  el.setAttribute("src", "c"); el.form = count(); loads.c(formText("koch")); await settle();
  assert.equal(el.form.id, "count", "a form that was set wins over one still on its way");
  const late = new EigenForm(); late.isConnected = true; late.connectedCallback(); late.setAttribute("src", "d"); loads.d(formText("koch")); await settle();
  assert.equal(late.form.id, "koch", "src can come after the element");
  el.disconnectedCallback(); late.disconnectedCallback();
});

test("a form that cannot start leaves the one before running", () => {
  const el = put({}, count());
  assert.throws(() => { el.form = count({ state: { n: ["/", 1, 0] } }); }, { code: "number" });
  assert.throws(() => { el.form = { ...JSON.parse(count()), digest: "x" }; }, { code: "shape" });
  tick(3); assert.equal(el.form, el.machine.form); assert.ok(el.machine.turns > 0);
  el.disconnectedCallback();
  assert.deepEqual(put({}, "{").log, ["fault"]);
});

test("it waits while it is paused, out of sight or taken off the page", () => {
  const el = put({}, formText("heartbeat")), at = () => el.machine.turns; tick(5);
  for (const [stop, go] of [[() => el.setAttribute("paused", ""), () => el.removeAttribute("paused")], [() => el.seen(false), () => el.seen(true)], [() => { el.isConnected = false; el.disconnectedCallback(); }, () => { el.isConnected = true; el.connectedCallback(); }]]) {
    stop(); tick(2); const t = at(); tick(10); assert.equal(at(), t); go(); tick(5); assert.ok(at() > t);
  }
  el.disconnectedCallback();
});

test("where less motion is asked for, only the ending is drawn", () => {
  still = true; frames.length = 0;
  try {
    const el = put({}, formText("koch")); assert.equal(frames.length, 0);
    assert.equal(el.innerHTML, run(read(formText("koch"))).svg());
    const long = put({}, count({ room: 100000 })); let shown = 0; long.addEventListener("turn", () => shown++); // longer than one go
    while (frames.length) tick();
    assert.deepEqual([long.machine.turns, long.log, shown], [100000, ["room"], 1]);
    const held = put({ paused: "" }, formText("koch")); assert.equal(held.machine.turns, 0);
    held.removeAttribute("paused"); tick(); assert.equal(held.machine.end, "settled");
  } finally { still = false; }
});

test("a word that a form does not know is a fault, and not the end of the element", () => {
  const el = new EigenForm(), log = []; el.addEventListener("fault", () => log.push("fault")); el.isConnected = true; el.connectedCallback();
  el.set("ghost", 1); el.param("stiffness", 300); el.form = formText("spring");
  assert.deepEqual([el.form.id, el.machine.params.stiffness, log], ["spring", 300, ["fault"]]);
  el.form = formText("koch"); assert.deepEqual([el.form.id, log.length], ["koch", 1]);
  el.disconnectedCallback();
});

test("a param with the name of an attribute that HTML uses comes from param() alone", () => {
  const more = { params: { style: { type: "select", options: ["a", "b"], default: "a" }, rate: { type: "number", min: 0, max: 1, default: 1 } } };
  const el = put({ style: "display:block", rate: 60 }, count(more));
  assert.deepEqual([el.log, el.machine.params], [[], { rate: 1, style: "a" }]);
  el.param("style", "b"); assert.equal(el.machine.params.style, "b"); el.disconnectedCallback();
});

test("being told what is so already does not buy more room", () => {
  const el = put({}, count({ in: { a: { type: "number", default: 0 } } })); tick(50);
  for (let i = 0; i < 5; i++) { el.set("a", 0); tick(5); }
  assert.deepEqual([el.machine.turns, el.log], [20, ["room"]]);
  el.set("a", 1); tick(50); assert.equal(el.machine.turns, 40);
});

test("a form that was given before the element was ready is shown, and a rate below 0 is no rate", () => {
  const el = new EigenForm(); Object.defineProperty(el, "form", { value: formText("koch"), configurable: true, writable: true });
  el.setAttribute("rate", "-5"); el.isConnected = true; el.connectedCallback(); tick(50);
  assert.deepEqual([el.form.id, el.machine.end], ["koch", "settled"]);
});

test("a page that did not load leaves the form before it, with its params", async () => {
  const el = put({}, formText("spring")); el.param("stiffness", 300);
  el.setAttribute("src", "gone"); loads.gone(null); await settle();
  assert.deepEqual(el.log, ["fault"]); el.restart(); assert.equal(el.machine.params.stiffness, 300);
  el.disconnectedCallback();
});

test("a turn that fails is a fault, with or without motion", () => {
  const bad = count({ turn: { n: ["/", 1, ["-", 1, "n"]] }, in: { a: { type: "pulse" } } });
  for (still of [false, true]) { frames.length = 0; const el = put({}, bad); tick(9); assert.deepEqual(el.log, ["fault"]); assert.match(el.innerHTML, /^<svg/); assert.doesNotThrow(() => el.set("a")); el.disconnectedCallback(); }
  still = false;
});

test("a drawing or an out that fails is a fault too, and the form can be started again from there", () => {
  const late = ["/", 1, ["-", 5, "n"]], turn = { n: ["min", 5, ["+", "n", 1]] };
  for (const bad of [count({ turn, view: { box: [0, 0, 1, 1], marks: [{ mark: "circle", at: ["list", 0, 0], r: late }] } }), count({ turn, out: { a: { value: late } } })]) for (still of [false, true]) {
    frames.length = 0; const el = put({}, formText("koch")); tick(3); el.log.length = 0;
    for (const again of [() => { el.form = bad; }, () => el.restart()]) {
      el.log.length = 0; again();
      tick(9); assert.equal(el.log.filter((x) => x === "fault").length, 1); assert.equal(el.form.id, "count"); assert.match(el.innerHTML, /aria-label="Count"/);
    }
    let times = 0; el.addEventListener("fault", () => { times++; el.restart(); }); el.restart(); tick(200);
    assert.ok(times > 3 && times <= 201, `${times}`); el.disconnectedCallback();
  }
  still = false;
});

test("a form put in place by a fault listener is drawn, also while paused", async () => {
  for (still of [false, true]) {
    frames.length = 0; const el = put({ src: "gone", paused: "" }); el.addEventListener("fault", () => { el.form = formText("koch"); });
    loads.gone(null); await settle(); tick(3);
    assert.match(el.innerHTML, /^<svg/); assert.equal(el.machine.turns, 0); assert.ok(!frames.some(Boolean)); el.disconnectedCallback();
  }
  still = false;
});

test("a param that was wrong can be put right, and a load can be called off", async () => {
  const el = put({ src: "knot" }); el.param("p", 9999); loads.knot(formText("torus-knot")); await settle();
  assert.deepEqual([el.form, el.log], [null, ["fault"]]);
  el.param("p", 3); assert.deepEqual([el.form.id, el.machine.params.p], ["torus-knot", 3]);
  el.setAttribute("src", "off"); el.removeAttribute("src"); loads.off(formText("koch")); await settle();
  assert.equal(el.form.id, "torus-knot"); el.disconnectedCallback();
});

test("forms that feed each other, or themselves, come to the same end with and without motion", () => {
  const one = (most) => count({ in: { x: { type: "number", default: 0 } }, turn: { n: ["min", most, ["+", "x", 1]] }, out: { x: { value: "n" } } });
  for (still of [false, true]) {
    frames.length = 0;
    const a = put({}, one(400)), b = put({}, one(400)), c = put({}, one(300));
    a.addEventListener("turn", (e) => b.set("x", e.detail.out.x)); b.addEventListener("turn", (e) => a.set("x", e.detail.out.x)); c.addEventListener("turn", (e) => c.set("x", e.detail.out.x));
    a.set("x", 5); c.set("x", 1);
    for (let i = 0; i < 2000 && frames.some(Boolean); i++) tick();
    assert.deepEqual([a, b, c].map((el) => el.machine.state.n), [400, 400, 300]);
    assert.ok(!frames.some(Boolean), "and then they rest");
    assert.ok([a, b, c].every((el) => !el.log.includes("fault")));
    const d = put({}, count({ params: { p: { type: "number", min: 0, max: 900, default: 0 } }, turn: { n: "p" }, out: { p: { value: "p" } } }));
    d.addEventListener("turn", (e) => { if (e.detail.out.p < 900) d.param("p", e.detail.out.p + 1); });
    d.restart(); for (let i = 0; i < 3000 && frames.some(Boolean); i++) tick();
    assert.equal(d.machine.state.n, 900); assert.match(d.innerHTML, /^<svg/);
  }
  still = false;
});

test("a form that is started again whenever it settles goes on for ever, a frame at a time", () => {
  for (still of [false, true]) {
    frames.length = 0; const el = put({}, formText("koch")); let times = 0;
    el.addEventListener("settled", () => { times++; el.restart(); }); el.restart(); tick(200);
    assert.ok(times > 3 && times <= 201, `${times}`); assert.ok(!el.log.includes("fault")); el.disconnectedCallback();
  }
  still = false;
});
