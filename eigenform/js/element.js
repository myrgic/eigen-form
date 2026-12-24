/**
 * element.js: <eigen-form>, a form on a page.
 *
 *   <script type="module" src="element.js"></script>
 *   <eigen-form src="forms/torus-knot.form.json" p="2" q="5"></eigen-form>
 *   <eigen-form><script type="application/json">{ "apiVersion": "eigenform/v1", "kind": "Form", ... }</script></eigen-form>
 *
 * Attributes: src, rate (turns a second), paused, and any param of the form by its name, unless HTML uses that name (style, title...)
 * or another param has it in other capitals.
 * From script: el.form = json; el.set("wake", true); el.param("p", 5); el.machine.
 * Events: "turn" (detail: { turns, out }) after each turn that is drawn, "settled", "cycle", "room" and "fault".
 *
 * A form that has settled takes no more turns until it is told something, so a page at rest costs nothing. The same
 * holds for one that has used its room; being told something new gives it that room again. It also
 * waits while it is off screen. Where a person asks for less motion, only its ending is drawn.
 * A form written inside is replaced by its drawing, so a copy of the element (cloneNode) needs its form set again.
 * Colours come from the --su-* variables around it. An SVG drawn on a server can stand inside until the form is ready.
 */
import { read, start } from "./eigenform.js";

/** These say something else about an element already, so a param with such a name is only set with param(). */
const TAKEN = ["src", "rate", "paused", "style", "class", "id", "title", "lang", "dir", "hidden", "slot", "part", "role", "is", "tabindex"];
/** A block unless the page says otherwise: :where() gives way to any rule of the page's own. */
const sheets = new WeakMap(); // each document needs one of its own
function dress(root) {
  const doc = root?.ownerDocument || root;
  if (!root?.adoptedStyleSheets || !doc.defaultView) return;
  if (!sheets.has(doc)) { const s = new doc.defaultView.CSSStyleSheet(); s.replaceSync(":where(eigen-form:not([hidden])) { display: block; }"); sheets.set(doc, s); }
  if (!root.adoptedStyleSheets.includes(sheets.get(doc))) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheets.get(doc)];
}
const Base = globalThis.HTMLElement || class {};
export class EigenForm extends Base {
  #form = null; #machine = null; #telling = false; #undrawn = false; #frame = 0; #last = 0; #owed = 0; #seen = true; #watch = null; #params = {}; #early = {}; #stale = false; #loading = null; #waiting = null;

  static observedAttributes = ["paused", "src"];
  attributeChangedCallback(name) {
    if (name === "src") { this.#stale = this.hasAttribute("src"); this.#loading = null; if (this.#watch && this.#stale) this.#load(); }
    else if (this.hasAttribute("paused")) { cancelAnimationFrame(this.#frame); this.#frame = 0; this.#last = 0; if (this.#undrawn) this.#go(); } else this.#go();
  }
  connectedCallback() {
    dress(this.getRootNode?.());
    this.#watch = new IntersectionObserver((l) => { this.#seen = l.at(-1).isIntersecting; this.#go(); });
    this.#watch.observe(this);
    if (Object.hasOwn(this, "form")) { const early = this.form; delete this.form; this.#try(() => { this.form = early; }); } // set before this script was here
    if (this.#stale) this.#load();
    else if (this.#form) this.#go();
    else if (globalThis.document?.readyState !== "loading") this.#inline();
    else document.addEventListener("DOMContentLoaded", () => { if (!this.#form && !this.#loading) this.#inline(); }, { once: true });
  }
  #inline() { const s = this.querySelector('script[type="application/json"]'); if (s) this.#try(() => this.#begin(read(s.textContent), this.#params)); }
  disconnectedCallback() { this.#watch?.disconnect(); this.#watch = null; cancelAnimationFrame(this.#frame); this.#frame = 0; }

  get form() { return this.#form; }
  /** Takes a form that was read, its JSON, or its text. One that is not right is refused, and the one before goes on. */
  set form(source) { this.#begin(read(source), this.#form ? {} : this.#params); this.#stale = false; this.#loading = null; }
  get machine() { return this.#machine; }

  async #load() {
    const src = this.getAttribute("src"), mine = this.#loading = {}; // whatever is asked for later wins, however slow this one is
    this.#stale = false; this.#waiting = null;
    try {
      const r = await fetch(src); if (!r.ok) throw new Error(`${src}: ${r.status}`);
      const text = await r.text(); if (this.#loading === mine) this.#begin(read(text), this.#form ? {} : this.#params);
    } catch (e) { if (this.#loading === mine) this.#fault(e); }
  }
  /** Sets a form up at turn 0, and only then lets go of the one before. Params come from here, then from the attributes. */
  #begin(form, given) {
    if (!this.#form) this.#waiting = form; // if a param is wrong, the right one can still come
    const params = {};
    for (const [k, d] of Object.entries(form.params)) {
      const a = TAKEN.includes(k.toLowerCase()) ? null : this.getAttribute(k);
      if (Object.hasOwn(given, k)) params[k] = given[k];
      else if (a !== null) params[k] = d.type === "boolean" ? a !== "false" : d.type === "select" ? a : Number(a);
    }
    const m = start(form, { params }), early = Object.entries(this.#early);
    this.#early = {};
    for (const [k, v] of early) this.#try(() => m.set(k, v));
    m.out(); const first = m.svg();
    this.#form = form; this.#params = given; this.#machine = m; this.#owed = 0; this.#last = 0;
    if (this.#telling) { this.#undrawn = true; this.#go(); return; } // a listener asked for this: the next frame goes on, or two could call each other for ever
    const fine = !this.#still() || this.#try(() => this.#finish(500));
    try { this.#draw(); } catch (e) { this.innerHTML = first; this.#fault(e); return; } // only an ending can fail here: turn 0 was drawn above
    if (fine) this.#go();
  }
  /** Starts again from turn 0. */
  restart() { if (this.#form) this.#begin(this.#form, this.#params); }
  /** Changes a param and starts again. Before the form is there, it is kept for it. */
  param(name, value) { const given = { ...this.#params, [name]: value }; const form = this.#form || this.#waiting; if (form) this.#begin(form, given); else this.#params = given; }
  /** Tells the form something: a number, true or false, or a pulse. Before the form is there, it is kept for it. */
  set(name, value = true) {
    if (!this.#machine) { this.#early[name] = value; return; }
    this.#machine.set(name, value); this.#go();
  }

  #still() { return !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches; }
  /** Whether there is anything left to wait for: a form that goes round has shown all it has. */
  #ended() { const m = this.#machine; return this.#resting() || (!!m.end && !m.news()); }
  /** Takes turns towards the ending without drawing them, for at most so many milliseconds. #go() sees to the rest. */
  #finish(most) {
    const m = this.#machine, until = performance.now() + most;
    while (m === this.#machine && !this.hasAttribute("paused") && !this.#ended() && performance.now() < until) this.#step();
  }
  #step() {
    const m = this.#machine, end = m.end, since = m.since;
    m.done = false; m.step();
    // The ledger is for runs that are kept. A page can stay open for days, so here only its newest blocks are held.
    if (m.ledger.length > 4096) m.ledger.splice(0, 2048);
    if (m.end) { if (m.end !== end || m.since !== since) this.#tell(m.end); }
    else if (m.turns - m.since >= m.room) { m.done = true; this.#tell("room"); }
  }
  #resting() { const m = this.#machine; return !m || ((m.done || m.end === "settled") && !m.news()); }
  #go() {
    if (this.#frame || !this.isConnected) return;
    if (!this.#undrawn && (!this.#seen || this.hasAttribute("paused") || (this.#still() ? this.#ended() : this.#resting()))) return;
    this.#frame = requestAnimationFrame((t) => this.#tick(t));
  }
  #tick(t) {
    this.#frame = 0;
    if (this.hasAttribute("paused")) { this.#try(() => this.#draw()); return; }
    if (this.#still()) return this.#try(() => { this.#finish(24); if (this.#undrawn || this.#ended()) this.#draw(); this.#go(); });
    const asked = Number(this.getAttribute("rate")), rate = asked > 0 ? asked : this.#form.rate, dt = this.#last ? Math.min(0.1, (t - this.#last) / 1000) : 1 / rate;
    this.#last = t; this.#owed += dt * rate;
    this.#try(() => {
      const by = performance.now() + 24; let moved = false; // slow forms take fewer turns, and the page stays quick
      while (this.#owed >= 1 && !this.#resting()) { this.#owed -= 1; this.#step(); moved = true; if (this.#resting()) break; if (performance.now() > by) { this.#owed = 0; break; } }
      if (moved || this.#undrawn) this.#draw();
      if (this.#resting()) { this.#last = 0; this.#owed = 0; }
      this.#go();
    });
  }
  #draw() {
    const m = this.#machine; this.#undrawn = false;
    const svg = m.svg(), out = m.out(); this.innerHTML = svg;
    this.#tell("turn", { turns: m.turns, end: m.end, period: m.period, out });
  }
  #tell(type, detail = { turns: this.#machine.turns, period: this.#machine.period }) {
    const before = this.#telling; this.#telling = true;
    try { this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true })); } finally { this.#telling = before; }
  }
  #fault(e) { this.#tell("fault", e); console.error(`<eigen-form>: ${e.message}`); }
  #try(f) { try { f(); return true; } catch (e) { this.#fault(e); return false; } }
}
if (globalThis.customElements && !customElements.get("eigen-form")) customElements.define("eigen-form", EigenForm);
