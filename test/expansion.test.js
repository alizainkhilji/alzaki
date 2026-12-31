// v0.9.0 expansion tests: bigger standard library, real-life examples,
// VS Code extension files and the browser playground bundle.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, runVM } from "../src/index.js";

const out = (source, options = {}) => {
  const lines = [];
  run(source, { ...options, output: v => lines.push(String(v)) });
  return lines;
};

test("Expansion: string library", () => {
  assert.deepEqual(out(`
    print(repeat("ab", 3));
    print(padStart("7", 3, "0"));
    print(padEnd("Ali", 6) + "|");
    print(substring("Alzaki", 2, 5));
    print(unwrap(charAt("Alzaki", 0)));
    print(isNone(charAt("Alzaki", 99)));
    print(indexOf("Alzaki", "zaki"));
    print(capitalize("aLIZAKI"));
    print(titleCase("ali zain khilji"));
    print(replaceFirst("a-a-a", "a", "b"));
    print(len(lines("one\\ntwo\\nthree")));
    print(join(words("  salaam   duniya "), "-"));
    print(isBlank("   "));
    print(countOccurrences("banana", "an"));
  `), ["ababab", "007", "Ali   |", "zak", "A", "true", "2", "Alizaki",
    "Ali Zain Khilji", "b-a-a", "3", "salaam-duniya", "true", "2"]);
  assert.throws(() => out(`print(repeat("x", -1));`), /whole number/);
});

test("Expansion: array library", () => {
  assert.deepEqual(out(`
    let nums = [5, 2, 8, 2, 9, 1];
    print(sum(nums));
    print(avg([10, 20, 30]));
    print(unwrap(first(nums)) + unwrap(last(nums)));
    print(join(slice(nums, 1, 3), ","));
    print(join(unique(nums), ","));
    print(join(flatten([[1, 2], [3], 4]), ","));
    print(len(zip([1, 2, 3], ["a", "b"])));
    print(count(nums, 2));
    print(unwrap(find(nums, fn(n) { return n > 7; })));
    print(any(nums, fn(n) { return n > 8; }));
    print(all(nums, fn(n) { return n > 0; }));
    print(join(take(nums, 2), ","));
    print(join(drop(nums, 4), ","));
    print(len(chunk(nums, 4)));
    print(join(sortBy(["ccc", "a", "bb"], fn(w) { return len(w); }), ","));
    print(join(concat([1], [2, 3]), ","));
    print(indexOf(nums, 8));
  `), ["27", "20", "6", "2,8", "5,2,8,9,1", "1,2,3,4", "2", "2", "8",
    "true", "true", "5,2", "9,1", "2", "a,bb,ccc", "1,2,3", "2"]);
  assert.throws(() => out(`print(avg([]));`), /empty array/);
  assert.throws(() => out(`print(chunk([1], 0));`), /chunk size/);
});

test("Expansion: math and map library", () => {
  assert.deepEqual(out(`
    print(clamp(150, 0, 100));
    print(sign(0 - 5));
    print(trunc(3.9));
    print(gcd(48, 36));
    print(lcm(4, 6));
    print(isEven(10));
    print(isOdd(7));
    print(factorial(5));
    print(percent(25, 200));
    print(round(pi() * 100));
    print(seededRandom(42) == seededRandom(42));
    let m = merge({ "a": 1 }, { "b": 2 });
    print(getOr(m, "b", 0));
    print(getOr(m, "z", 99));
    print(has(removeKey(m, "a"), "a"));
    print(len(entries(m)));
    let grouped = groupBy([1, 2, 3, 4], fn(n) { return n % 2; });
    print(join(unwrap(grouped["0"]), ","));
  `), ["100", "-1", "3", "12", "12", "true", "true", "120", "12.5",
    "314", "true", "2", "99", "false", "2", "2,4"]);
});

test("Expansion: JSON helpers", () => {
  assert.deepEqual(out(`
    let data = unwrap(jsonParse("{\\"name\\": \\"Ali\\", \\"marks\\": 92}"));
    print(unwrap(jsonGet(data, "name")));
    print(isNone(jsonGet(data, "city")));
    print(jsonPretty({ "a": 1 }));
  `), ["Ali", "true", '{\n  "a": 1\n}']);
});

test("Expansion: file helpers stay behind scoped permission", () => {
  const dir = mkdtempSync(join(tmpdir(), "alzaki-exp-"));
  // Denied by default: permission errors stay loud, never silent.
  assert.throws(() => out(`print(unwrap(fileExists("x.txt")));`),
    /Permission denied/);
  assert.throws(() => out(`print(unwrap(appendFile("x.txt", "hi")));`),
    /Permission denied/);
  assert.throws(() => out(`print(unwrap(deleteFile("x.txt")));`),
    /Permission denied/);
  const opts = {
    permissions: { filesystem: "full" },
    allowedDirs: { read: [dir], write: [dir] },
    baseDir: dir,
  };
  assert.deepEqual(out(`
    print(unwrap(fileExists("note.txt")));
    print(isOk(writeFile("note.txt", "salaam")));
    print(isOk(appendFile("note.txt", " duniya")));
    print(unwrap(readFile("note.txt")));
    print(unwrap(fileExists("note.txt")));
    print(isOk(deleteFile("note.txt")));
    print(unwrap(fileExists("note.txt")));
  `, opts), ["false", "true", "true", "salaam duniya", "true", "true", "false"]);
  // Outside the granted folder is refused even with full level.
  assert.throws(() => out(`print(unwrap(readFile("../secret.txt")));`, opts),
    /outside the granted/);
});

test("Expansion: type checker knows the new builtins", () => {
  assert.throws(() => out(`let x: Number = titleCase("ali");`),
    /Type mismatch/);
  assert.throws(() => out(`print(sum("not array"));`), /Type mismatch/);
  assert.deepEqual(out(`let total: Number = sum([1, 2, 3]); print(total);`), ["6"]);
});

test("Expansion: VM runs the new library too", () => {
  const lines = [];
  runVM(`print(sum([1, 2, 3])); print(titleCase("ali zain"));`,
    { output: v => lines.push(String(v)) });
  assert.deepEqual(lines, ["6", "Ali Zain"]);
});

test("Expansion: real-life examples run", () => {
  const cases = {
    "shop-bill.alz": "Payable:  630",
    "student-grades.alz": "Topper: Ali",
    "expense-tracker.alz": "Kul kharcha: 12100",
    "todo.alz": "3 kaam baqi, 1 ho gaye",
    "word-counter.alz": "Alzaki kitni dafa: 2",
    "password-check.alz": "mazboot",
  };
  for (const [file, expected] of Object.entries(cases)) {
    const source = readFileSync(new URL(`../examples/${file}`, import.meta.url), "utf8");
    assert.ok(out(source).join("\n").includes(expected), `${file} should print ${expected}`);
  }
});

test("Expansion: VS Code extension files are valid", () => {
  const root = new URL("../editors/vscode/", import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
  assert.equal(pkg.name, "alzaki");
  const lang = pkg.contributes.languages[0];
  assert.deepEqual(lang.extensions, [".alz"]);
  const grammar = JSON.parse(
    readFileSync(new URL("syntaxes/alzaki.tmLanguage.json", root), "utf8"));
  assert.equal(grammar.scopeName, "source.alzaki");
  const snippets = JSON.parse(
    readFileSync(new URL("snippets/alzaki.json", root), "utf8"));
  assert.ok(Object.keys(snippets).length >= 5);
  assert.ok(existsSync(new URL("language-configuration.json", root)));
  assert.ok(existsSync(new URL("extension.js", root)));
});

test("Expansion: playground page and bundle exist", () => {
  const root = new URL("../website/", import.meta.url);
  const html = readFileSync(new URL("index.html", root), "utf8");
  assert.ok(html.includes("Try Alzaki in your browser"));
  assert.ok(html.includes("alzaki-bundle.js"));
  const bundle = readFileSync(new URL("alzaki-bundle.js", root), "utf8");
  assert.ok(bundle.includes("runAlzaki"));
  assert.ok(bundle.length > 50000);
});
