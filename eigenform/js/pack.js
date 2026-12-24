/**
 * pack.js: many forms in one .mon file, MonEngine's pack container (pack.monengine/v1): a zip that gives the same bytes
 * for the same files, with a stored `mimetype` first, then `pack.json` with the size and SHA-256 of every file.
 * A form is data with no code in it, and every turn of it has an end, so nothing in a stranger's pack can act on its reader. It can
 * still be slow: see "What a host owes a stranger's form" in SPEC.md.
 */
import { read, sha256, FormError } from "./eigenform.js";

const PLACE = /^forms\/([a-z0-9-]+)\.form\.json$/, MIME = "application/vnd.monengine.pack", enc = new TextEncoder(), dec = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, DAY = 33; // DAY is 1 January 1980: no pack says when it was made
/** What a reader takes from an unknown hand: files in a pack, bytes in one, and bytes in all. */
const FILES = 512, ONE = 4 * 2 ** 20, ALL = 16 * 2 ** 20;
const fail = (message, code = "shape") => { throw new FormError(code, message); };

const text = (b) => { try { return dec.decode(b); } catch { return fail("a text in the pack is damaged"); } };
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

async function zip(members, deflateRaw) {
  const parts = [], list = []; let at = 0;
  for (const [name, data] of members) {
    const stored = name === "mimetype", body = stored ? data : await deflateRaw(data), n = enc.encode(name);
    const head = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    head.setUint32(0, LOCAL, true); entry.setUint32(0, CENTRAL, true); entry.setUint16(4, 20, true); entry.setUint32(42, at, true);
    for (const [d, o] of [[head, 4], [entry, 6]]) {
      d.setUint16(o, 20, true); d.setUint16(o + 4, stored ? 0 : 8, true); d.setUint16(o + 8, DAY, true); d.setUint32(o + 10, crc32(data), true);
      d.setUint32(o + 14, body.length, true); d.setUint32(o + 18, data.length, true); d.setUint16(o + 22, n.length, true);
    }
    parts.push(new Uint8Array(head.buffer), n, body); list.push(new Uint8Array(entry.buffer), n);
    at += 30 + n.length + body.length;
  }
  const end = new DataView(new ArrayBuffer(22)), size = list.reduce((n, p) => n + p.length, 0);
  end.setUint32(0, END, true); end.setUint16(8, members.length, true); end.setUint16(10, members.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  return new Uint8Array(await new Blob([...parts, ...list, end]).arrayBuffer());
}

/** Unpacks to at most `size` bytes: a small file can hold an endless one. */
async function inflate(body, size) {
  const out = new Uint8Array(size), r = new Blob([body]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(); let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) return n === size ? out : fail("a file is not the size the pack says");
    if (n + value.length > size) { r.cancel().catch(() => {}); fail("a file is not the size the pack says"); }
    out.set(value, n); n += value.length;
  }
}

/** The files of a zip: Map of name -> { size, read() }. Nothing is unpacked before it is read. */
function unzip(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length), files = new Map(); let e = b.length - 22, all = 0;
  while (e >= 0 && e >= b.length - 22 - 0xffff && !(v.getUint32(e, true) === END && e + 22 + v.getUint16(e + 20, true) === b.length)) e--;
  if (e < 0 || v.getUint32(e, true) !== END) fail("this is not a .mon pack");
  const count = v.getUint16(e + 10, true); let o = v.getUint32(e + 16, true);
  if (count > FILES) fail(`a pack holds at most ${FILES} files`, "range");
  for (let i = 0; i < count; i++) {
    if (o + 46 > e || v.getUint32(o, true) !== CENTRAL || o + 46 + v.getUint16(o + 28, true) > e) fail("the pack is damaged");
    const method = v.getUint16(o + 10, true), crc = v.getUint32(o + 16, true), packed = v.getUint32(o + 20, true), size = v.getUint32(o + 24, true), at = v.getUint32(o + 42, true), name = text(b.subarray(o + 46, o + 46 + v.getUint16(o + 28, true)));
    if (files.has(name)) fail(`two files are called ${name}`);
    if (size > ONE || (all += size) > ALL) fail("the pack is too large", "range");
    files.set(name, { size, read: async () => {
      if (at + 30 > b.length || v.getUint32(at, true) !== LOCAL) fail(`${name} is damaged`);
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), body = b.subarray(from, from + packed);
      if (body.length !== packed || (method !== 0 && method !== 8)) fail(`${name} is damaged`);
      let data; try { data = method ? await inflate(body, size) : body; } catch (x) { if (x instanceof FormError) throw x; fail(`${name} is damaged`); }
      if (data.length !== size || crc32(data) !== crc) fail(`${name} is damaged`);
      return data;
    } });
    o += 46 + v.getUint16(o + 28, true) + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
  }
  if (o !== e) fail("the pack is damaged"); // files that the end does not count
  return files;
}

/** MonEngine writes JSON with apiVersion and kind first and the other keys sorted. */
const tidy = (v) => Array.isArray(v) ? v.map(tidy) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).filter((k) => v[k] !== undefined).sort((a, b) => (b === "apiVersion") - (a === "apiVersion") || (b === "kind") - (a === "kind") || (a < b ? -1 : 1)).map((k) => [k, tidy(v[k])])) : v;

/** forms: parsed JSON, or its text. Each is checked first. deflateRaw is the host's, such as node:zlib's deflateRawSync. */
export async function packForms(forms, { name = "eigenform-library", version = "0.1.0", description, deflateRaw }) {
  const files = new Map();
  for (const f of forms) {
    const form = read(f), path = `forms/${form.id}.form.json`;
    if (files.has(path)) fail(`two forms are called ${form.id}`, "name");
    files.set(path, enc.encode(typeof f === "string" ? f : JSON.stringify(form.src, null, 2) + "\n"));
  }
  const members = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  const manifest = { apiVersion: "pack.monengine/v1", kind: "Pack", name, version, type: "library", engine: ">=0.1.0", description, files: members.map(([path, b]) => ({ path, mediaType: "application/json", bytes: b.length, sha256: sha256(b) })) };
  const all = [["mimetype", enc.encode(MIME)], ["pack.json", enc.encode(JSON.stringify(tidy(manifest), null, 2) + "\n")], ...members];
  if (all.length > FILES || all.some(([, b]) => b.length > ONE) || all.reduce((n, [, b]) => n + b.length, 0) > ALL) fail("that is more than a pack holds", "range"); // a reader would refuse it
  const bytes = await zip(all, deflateRaw);
  return { bytes, manifest };
}

/** The forms in a pack, checked: Map of id -> form. Each has to have the size and the hash that the manifest gives for it. */
export async function unpackForms(bytes) {
  const files = unzip(bytes), forms = new Map(), listed = new Set(["mimetype", "pack.json"]);
  const textOf = async (name) => files.has(name) ? text(await files.get(name).read()) : fail(`the pack has no ${name}`);
  if ((await textOf("mimetype")).trim() !== MIME) fail("this is not a .mon pack");
  let manifest; try { manifest = JSON.parse(await textOf("pack.json")); } catch (x) { if (x instanceof FormError) throw x; fail("the manifest is not JSON"); }
  if (manifest?.apiVersion !== "pack.monengine/v1" || manifest.kind !== "Pack" || !Array.isArray(manifest.files)) fail("the manifest is not pack.monengine/v1");
  for (const f of manifest.files) {
    if (typeof f?.path !== "string" || listed.has(f.path) || !files.has(f.path)) fail("the manifest lists a file twice, or one that is not there");
    listed.add(f.path);
    const id = PLACE.exec(f.path)?.[1]; if (!id) continue;
    const data = await files.get(f.path).read();
    if (data.length !== f.bytes || sha256(data) !== f.sha256) fail(`${f.path} does not match the manifest`);
    const form = read(text(data));
    if (form.id !== id) fail(`${f.path} holds a form called ${form.id}`, "name");
    forms.set(id, form);
  }
  for (const name of files.keys()) if (!listed.has(name)) fail(`the pack holds ${name} but does not list it`);
  return forms;
}
