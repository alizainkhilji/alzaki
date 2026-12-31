import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { run, check, AlzakiError } from "../src/index.js";

function capture(source, options = {}) {
  const out = [];
  run(source, { output: v => out.push(v), ...options });
  return out;
}
function errorOf(fn) {
  try { fn(); } catch (e) { return e; }
  assert.fail("expected an error");
}

// ---- Type checker: mistakes are caught before the program runs ----

test("typed function accepts correct types", () => {
  const out = capture(`
    fn calculate(a: Number, b: Number) -> Number { return a + b; }
    let result: Number = calculate(20, 30);
    print(result);
  `);
  assert.deepEqual(out, ["50"]);
});

test("type checker rejects a String where Number is required, before running", () => {
  const e = errorOf(() => check(`
    fn calculate(a: Number, b: Number) -> Number { return a + b; }
    print(calculate("20", 30));
  `));
  assert.ok(e instanceof AlzakiError);
  assert.match(e.message, /expected Number, got String/);
  assert.equal(e.line, 3);
});

test("type checker rejects wrong declaration and assignment types", () => {
  assert.throws(() => check(`let x: Number = "hello";`), /expected Number, got String/);
  assert.throws(() => check(`let x: Number = 1; x = "hello";`), /expected Number, got String/);
  assert.throws(() => check(`let x = 1; x = "hello";`), /expected Number, got String/);
});

test("type checker rejects wrong return type and non-Bool conditions", () => {
  assert.throws(
    () => check(`fn f() -> Number { return "no"; }`),
    /return value: expected Number, got String/);
  assert.throws(() => check(`if (1) { print(1); }`), /if condition: expected Bool/);
  assert.throws(() => check(`while ("x") { }`), /while condition: expected Bool/);
});

test("type checker catches undefined variables, const assignment, bad arity", () => {
  assert.throws(() => check(`print(missing);`), /Undefined variable 'missing'/);
  assert.throws(() => check(`const x = 1; x = 2;`), /const/);
  assert.throws(
    () => check(`fn add(a: Number, b: Number) -> Number { return a + b; } print(add(1));`),
    /Wrong number of arguments/);
  assert.throws(() => check(`return 1;`), /return outside a function/);
  assert.throws(() => check(`let x: Banana = 1;`), /Unknown type 'Banana'/);
});

test("named function declarations and const work at runtime", () => {
  const out = capture(`
    fn double(n: Number) -> Number { return n * 2; }
    const answer: Number = double(21);
    print(answer);
  `);
  assert.deepEqual(out, ["42"]);
});

// ---- Secure runtime: permissions denied by default, limits enforced ----

test("filesystem, network and system access are denied by default", () => {
  for (const src of [
    `print(readFile("secret.txt"));`,
    `print(fetch("https://example.com"));`,
    `print(exec("whoami"));`,
  ]) {
    const e = errorOf(() => run(src, () => {}));
    assert.equal(e.code, "A6001", src);
    assert.match(e.message, /Permission denied/);
  }
});

test("granted-but-unimplemented capability is refused, never faked", () => {
  const e = errorOf(() =>
    run(`print(readFile("x.txt"));`, { output: () => {}, permissions: { filesystem: "read" } }));
  assert.equal(e.code, "A6002");
});

test("infinite loop is stopped by resource limits", () => {
  const e = errorOf(() =>
    run(`while (true) { }`, { output: () => {}, limits: { maxLoopIterations: 1000 } }));
  assert.match(e.message, /Loop iteration limit/);
});

test("infinite recursion is stopped by call-depth limit", () => {
  const e = errorOf(() =>
    run(`fn boom() { return boom(); } print(boom());`,
      { output: () => {}, limits: { maxCallDepth: 50 } }));
  assert.match(e.message, /Call depth limit/);
});

test("step limit stops runaway computation", () => {
  const e = errorOf(() =>
    run(`let i = 0; while (i < 100000) { i = i + 1; }`,
      { output: () => {}, limits: { maxSteps: 500 } }));
  assert.match(e.message, /Step limit/);
});

test("output limit stops print flooding", () => {
  const e = errorOf(() =>
    run(`let i = 0; while (i < 100) { print(i); i = i + 1; }`,
      { output: () => {}, limits: { maxOutputLines: 5 } }));
  assert.match(e.message, /Output limit/);
});

test("internal runtime objects are not reachable from Alzaki code", () => {
  assert.throws(() => run(`print(__output);`, () => {}), /Undefined variable/);
  assert.throws(() => run(`len = 5;`, () => {}), /const/);
});

// ---- Runtime correctness: no silent JavaScript coercion ----

test("mixed-type arithmetic is an error, not coercion", () => {
  assert.throws(() => run(`print("a" - 1);`, () => {}), /Type mismatch|expects Number/);
  assert.throws(() => run(`print(true + 1);`, () => {}), /Type mismatch|cannot combine/);
  assert.throws(() => run(`print(1 % 0);`, () => {}), /Modulo by zero/);
});

test("array index bounds are enforced", () => {
  assert.throws(() => run(`let a = [1, 2]; print(a[5]);`, () => {}), /out of bounds/);
  assert.throws(() => run(`let a = [1, 2]; print(a[-1]);`, () => {}), /out of bounds/);
  assert.throws(() => run(`let a = [1, 2]; a[2] = 3;`, () => {}), /out of bounds/);
});

test("errors carry line, column, code and a source underline", () => {
  const source = "let x = 1;\nprint(y);";
  const e = errorOf(() => check(source));
  assert.equal(e.line, 2);
  assert.ok(e.column >= 1);
  const formatted = e.format(source, "test.alz");
  assert.match(formatted, /test\.alz:2:/);
  assert.match(formatted, /\^/);
});

// ---- CLI ----

test("CLI --help, --version, check and run work", () => {
  const cli = new URL("../src/cli.js", import.meta.url).pathname;
  const help = spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /alzaki run/);

  const version = spawnSync(process.execPath, [cli, "--version"], { encoding: "utf8" });
  assert.match(version.stdout, /alzaki 0\.7\.0/);

  const typed = new URL("../examples/typed.alz", import.meta.url).pathname;
  const checked = spawnSync(process.execPath, [cli, "check", typed], { encoding: "utf8" });
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /type check passed/);

  const ran = spawnSync(process.execPath, [cli, "run", typed], { encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /50/);
});
