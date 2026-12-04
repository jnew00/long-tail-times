/** Python number formatting, counting and repr, where the builder's output depends on them. */
import { cmp, decimalValue, isDecimal, strip } from "./unicode.ts";

/** f"{n:,}" for an integer. */
export function commas(n: number): string {
  const s = String(Math.abs(n));
  return (n < 0 ? "-" : "") + s.replace(/\B(?=(\d{3})+$)/g, ",");
}

/** Round x to `digits` decimals as Python does: the exact binary value, ties to even.
 * Returns the decimal digits as a string (as f"{x:.{digits}f}" prints them). */
export function fixed(x: number, digits: number): string {
  if (!Number.isFinite(x)) throw new RangeError(`cannot format ${x}`);
  const neg = x < 0 || Object.is(x, -0);
  // Exact for |x| >= 2**-48; anything smaller is zero to 14 places, with no tie to break.
  const [whole, frac] = Math.abs(x).toFixed(100).split(".");
  const kept = whole + frac.slice(0, digits);
  const rest = frac.slice(digits);
  let up = rest[0] > "5" || (rest[0] === "5" && /[1-9]/.test(rest.slice(1)));
  if (rest[0] === "5" && !/[1-9]/.test(rest.slice(1))) up = Number(kept[kept.length - 1]) % 2 === 1;
  const n = BigInt(kept) + (up ? 1n : 0n);
  let s = n.toString().padStart(digits + 1, "0");
  s = digits ? `${s.slice(0, -digits)}.${s.slice(-digits)}` : s;
  return (neg ? "-" : "") + s;
}

/** round(x, digits) for a float. */
export const round = (x: number, digits: number) => Number(fixed(x, digits));

/** f"{x:.1%}" and the like. */
export const percent = (x: number, digits: number) => `${fixed(x * 100, digits)}%`;

/** int(s) for a str: optional sign and surrounding whitespace, digits in any script, underscores between digits. */
export function int(s: string): number {
  const t = strip(s);
  const m = /^([+-]?)(.+)$/su.exec(t);
  const body = m ? Array.from(m[2]) : [];
  let v = 0;
  let ok = body.length > 0 && body[0] !== "_" && body[body.length - 1] !== "_";
  for (let i = 0; ok && i < body.length; i++) {
    const c = body[i];
    if (c === "_") ok = body[i - 1] !== "_";
    else if (isDecimal(c)) v = v * 10 + decimalValue(c);
    else ok = false;
  }
  if (!ok) throw new ValueError(`invalid literal for int() with base 10: ${repr(s)}`);
  return m![1] === "-" ? -v : v;
}

export class ValueError extends Error {}

/** collections.Counter, insertion-ordered, with most_common's tie order (first seen first). */
export class Counter<K> {
  counts = new Map<K, number>();

  constructor(items: Iterable<K> = []) {
    for (const k of items) this.add(k);
  }

  add(k: K, n = 1) {
    this.counts.set(k, (this.counts.get(k) ?? 0) + n);
  }

  get(k: K): number {
    return this.counts.get(k) ?? 0;
  }

  delete(k: K) {
    this.counts.delete(k);
  }

  get size() {
    return this.counts.size;
  }

  total(): number {
    let t = 0;
    for (const n of this.counts.values()) t += n;
    return t;
  }

  mostCommon(n?: number): [K, number][] {
    const all = [...this.counts.entries()].sort((a, b) => b[1] - a[1]); // stable
    return n === undefined ? all : all.slice(0, Math.max(0, n));
  }
}

/** Sort key comparison: compares arrays of numbers and strings left to right, as tuples. */
export function cmpTuple(a: readonly (number | string)[], b: readonly (number | string)[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    const c = typeof x === "string" ? cmp(x, y as string) : (x as number) - (y as number);
    if (c) return c;
  }
  return a.length - b.length;
}

/** sorted(items, key=key): stable, by tuple key. */
export function sortedBy<T>(items: Iterable<T>, key: (t: T) => readonly (number | string)[]): T[] {
  return [...items].map((t) => [key(t), t] as const).sort((a, b) => cmpTuple(a[0], b[0])).map((x) => x[1]);
}

/** repr() of a JSON-like value. Strings follow Python's quoting; non-printable characters
 * other than ASCII controls are not escaped. */
export function repr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : pyFloat(v);
  if (typeof v === "string") {
    const q = v.includes("'") && !v.includes('"') ? '"' : "'";
    let out = q;
    for (const c of v) {
      const x = c.codePointAt(0)!;
      if (c === q || c === "\\") out += "\\" + c;
      else if (c === "\n") out += "\\n";
      else if (c === "\r") out += "\\r";
      else if (c === "\t") out += "\\t";
      else if (x < 0x20 || x === 0x7f) out += `\\x${x.toString(16).padStart(2, "0")}`;
      else out += c;
    }
    return out + q;
  }
  if (Array.isArray(v)) return `[${v.map(repr).join(", ")}]`;
  if (typeof v === "object") return `{${Object.entries(v).map(([k, x]) => `${repr(k)}: ${repr(x)}`).join(", ")}}`;
  return String(v);
}

function pyFloat(x: number): string {
  const s = String(x);
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-])(\d+)$/.exec(s);
  if (m) return `${m[1]}${m[2]}${m[3] ? "." + m[3] : ""}e${m[4]}${m[5].padStart(2, "0")}`;
  if (Math.abs(x) < 1e-4 && x !== 0) {
    const e = x.toExponential();
    return e.replace(/e([+-])(\d)$/, "e$10$2");
  }
  return s;
}

/** == between JSON-like values, as Python compares them (dicts ignore key order; True == 1). */
export function eq(a: unknown, b: unknown): boolean {
  const num = (x: unknown) => (typeof x === "boolean" ? Number(x) : x);
  a = num(a);
  b = num(b);
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
  if (isDict(a) && isDict(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && eq(a[k], b[k]));
  }
  return false;
}

export const isDict = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
