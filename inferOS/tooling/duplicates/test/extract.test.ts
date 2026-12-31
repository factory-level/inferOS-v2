import assert from "node:assert/strict";
import { test } from "vitest";
import { extractFunctions, syntaxError } from "../src/extract.ts";

const only = (source: string, file = "a.ts") => {
  const functions = extractFunctions(file, source);
  const [first, ...others] = functions;
  assert.ok(first && others.length === 0, functions.map((fn) => fn.symbol).join(", "));
  return first;
};

const CLAMP = `function clamp(value: number, low: number, high: number) {
  if (low > high) throw new RangeError("low is above high");
  return Math.min(Math.max(value, low), high);
}`;

test("renaming, comments and formatting leave the fingerprint unchanged", () => {
  const renamed = `
    // Keeps a number in range.
    function limit(n: number, min: number, max: number) {
      if (min > max) throw new RangeError("low is above high");
      /* both ends are inclusive */
      return Math.min(Math.max(n, min), max);
    }`;
  assert.equal(only(renamed).fingerprint, only(CLAMP).fingerprint);
});

test("renaming a method leaves the fingerprint unchanged, whatever its modifiers contain", () => {
  const method = (name: string) =>
    only(`class A { async ${name}(x: number) { this.count += 1; return Math.min(Math.max(x, this.low), this.high); } }`);
  // "a" also occurs inside "async", which must stay intact.
  assert.equal(method("a").fingerprint, method("limit").fingerprint);
  assert.match(method("a").text, /^async /);
});

test("destructured and shorthand names keep the property names they stand for", () => {
  const { text } = only("function f({ width }: Box) { return build({ width, area: width * width, half: width / 2, third: width / 3 }); }");
  assert.match(text, /\{ width: v0 \}/);
  assert.match(text, /width: v0, area: v0 \* v0/);
});

test("changing an operator or a called function changes the fingerprint", () => {
  assert.notEqual(only(CLAMP.replace("Math.max", "Math.hypot")).fingerprint, only(CLAMP).fingerprint);
});

test("names functions by what encloses them and gives their lines", () => {
  const body = "{ if (x < 0) return -x; return Math.min(Math.max(x, 0), 1) + x; }";
  const functions = extractFunctions(
    "a.ts",
    `class Cart {
  total(x: number) ${body}
  get size() { const x = this.items.length; return Math.min(Math.max(x, 0), 1) + x * x; }
}
const helpers = { ratio: (x: number) => Math.min(Math.max(x, 0), 1) + x * x - 2 * x };
export default function (x: number) ${body}
function outer(x: number) {
  function inner(x: number) ${body}
  return inner(x) + inner(x + 1);
}`,
  );
  assert.deepEqual(
    functions.map((fn) => `${fn.symbol}:${fn.line}`),
    ["Cart.total:2", "Cart.get size:3", "helpers.ratio:5", "default:6", "outer:7", "outer.inner:8"],
  );
});

test("numbers functions that share a name", () => {
  const symbols = extractFunctions("a.ts", `{ ${CLAMP} } { ${CLAMP} }`).map((fn) => fn.symbol);
  assert.deepEqual(symbols, ["clamp", "clamp~2"]);
});

test("skips overload signatures, trivial bodies and unnamed callbacks", () => {
  const source = `
    function read(x: string): string;
    function name() { return this.name; }
    function clamp(value: number, low: number, high: number) { return Math.min(Math.max(value, low), high); }
    items.map((item) => Math.min(Math.max(item, 0), 1) + item * item - 2 * item);`;
  assert.deepEqual(extractFunctions("a.ts", source), []);
});

test("reads JSX only in .tsx files", () => {
  const source = "function Badge({ label }: Props) { return <span className=\"badge\" title={label}>{label.trim().toUpperCase().slice(0, 3)}</span>; }";
  assert.match(only(source, "a.tsx").text, /<span className="badge"/);
});

test("reports syntax errors", () => {
  assert.equal(syntaxError("a.ts", CLAMP), undefined);
  assert.ok(syntaxError("a.ts", "function broken( {"));
});
