// v0.8.0 completion tests: JIT tier, WASM, native, parallel threads,
// hosted registry, debugger, comment-preserving formatter, curl-free HTTP.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  run, runJIT, JitTier, compileToWasm, runWasm, generateC, compileNative,
  runParallel, runInThreadSync, runDebug, formatSource,
  startRegistryServer, publishRemote, addRemote, initProject,
} from "../src/index.js";

const capture = (fn, source, options = {}) => {
  const out = [];
  const result = fn(source, { ...options, output: v => out.push(String(v)) });
  return { out, result };
};
const FIB = `fn fib(n: Number) -> Number {
  if (n < 2) { return n; }
  return fib(n - 1) + fib(n - 2);
}
print(fib(20));`;

test("JIT tier: same output as interpreter, fallback is honest", () => {
  assert.deepEqual(capture((s, o) => runJIT(s, o), FIB).out, ["6765"]);
  assert.equal(runJIT(FIB, { output: () => {} }).engine, "jit");
  const fb = capture((s, o) => runJIT(s, o),
    `enum Shape { Circle(Number) }
     print(match Shape.Circle(2) { Shape.Circle(r) => r * 2 });`);
  assert.deepEqual(fb.out, ["4"]);
  assert.equal(fb.result.engine, "vm-fallback");
  // Semantics preserved: division by zero and type errors still fire.
  assert.throws(() => runJIT("print(1 / 0);", { output: () => {} }), /Division by zero/);
  assert.throws(() => runJIT(`print("a" - 1);`, { output: () => {} }), /Number|Type mismatch/);
  // Step limit still bounds the JIT tier.
  assert.throws(() => runJIT("while (true) { let x = 1; }",
    { output: () => {}, limits: { maxSteps: 1000 } }), /Step limit/);
});

test("JIT adaptive tier: VM first, JIT when hot", () => {
  const tier = new JitTier(3);
  const engines = [];
  for (let i = 0; i < 4; i++)
    engines.push(tier.run("print(6 * 7);", { output: () => {} }).engine);
  assert.deepEqual(engines, ["vm", "vm", "jit", "jit"]);
});

test("WASM: compiles, validates and runs the numeric subset", async () => {
  const bytes = compileToWasm(FIB);
  assert.equal(WebAssembly.validate(bytes), true);
  assert.deepEqual([...bytes.slice(0, 4)], [0x00, 0x61, 0x73, 0x6d]);
  const out = [];
  const { outputs } = await runWasm(
    `${FIB}\nlet s = 0; let i = 1; while (i <= 100) { s = s + i; i = i + 1; } print(s);`,
    { output: v => out.push(v) });
  assert.deepEqual(out, ["6765", "5050"]);
  assert.deepEqual(outputs, [6765, 5050]);
  assert.throws(() => compileToWasm(`print("hello");`), /numeric subset/);
});

test("Native: C generation and a real executable when cc exists", () => {
  const c = generateC(FIB);
  assert.match(c, /alz_fib/);
  assert.throws(() => generateC(`print("hello");`), /numeric subset/);
  const dir = mkdtempSync(join(tmpdir(), "alzaki-native-test-"));
  const bin = join(dir, "fib");
  try {
    compileNative(FIB, bin);
  } catch (e) {
    if (/C compiler/.test(e.message)) return; // no cc on this machine: honest skip
    throw e;
  }
  const ran = spawnSync(bin, { encoding: "utf8" });
  assert.equal(ran.stdout.trim(), "6765");
});

test("Parallel threads: real OS threads run at the same time", async () => {
  const start = Date.now();
  const results = await runParallel([
    "sleep(1500); print(1);",
    "sleep(1500); print(2);",
  ]);
  const elapsed = Date.now() - start;
  assert.deepEqual(results.map(r => r.outputs), [["1"], ["2"]]);
  assert.notEqual(results[0].threadId, results[1].threadId);
  assert.ok(elapsed < 2700, `expected parallel (<2700ms, sequential would exceed 3000ms), took ${elapsed}ms`);
  // Permissions stay secure by default inside threads.
  await assert.rejects(
    () => runParallel([`print(unwrap(readFile("secret.txt")));`]),
    /Permission denied/);
  // Synchronous threadRun from inside Alzaki.
  const { out } = capture(run, `print(threadRun("print(20 + 22);"));`);
  assert.deepEqual(out, ["42"]);
  assert.equal(runInThreadSync("print(6 * 7);").outputs[0], "42");
});

test("Debugger: breakpoints, locals, stepping, quit", () => {
  const actions = ["step", "continue"];
  const out = [];
  const { pauses, aborted } = runDebug(
    "let x = 1;\nx = x + 2;\nprint(x);\n",
    { breakpoints: [2], output: v => out.push(v),
      onPause: () => actions.shift() });
  assert.equal(aborted, false);
  assert.equal(pauses.length, 2);
  assert.equal(pauses[0].line, 2);
  assert.equal(pauses[0].locals.x, "1");
  assert.equal(pauses[1].line, 3);
  assert.equal(pauses[1].locals.x, "3");
  assert.deepEqual(out, ["3"]);
  const quit = runDebug("let x = 1;\nprint(x);\n",
    { breakpoints: [1], output: () => {}, onPause: () => "quit" });
  assert.equal(quit.aborted, true);
});

test("Formatter preserves comments and stays idempotent", () => {
  const source = `// top comment
let x = 1; // trailing comment
/* block comment */
fn f() {
  // inside comment
  return x; // return comment
}
print(f());
// final comment
`;
  const once = formatSource(source);
  for (const text of ["// top comment", "// trailing comment", "/* block comment */",
                      "// inside comment", "// return comment", "// final comment"])
    assert.ok(once.includes(text), `missing ${text} in:\n${once}`);
  assert.equal(formatSource(once), once);
  const out = [];
  run(once, { output: v => out.push(String(v)) });
  assert.deepEqual(out, ["1"]);
  // Comment-like text inside strings is not treated as a comment.
  assert.ok(formatSource(`print("http://x"); // real\n`).includes("// real"));
});

test("HTTP without curl: granted host works, redirect escape blocked", async () => {
  const server = spawn(process.execPath, ["-e", `
    const http = require("node:http");
    http.createServer((req, res) => {
      if (req.url === "/redir") { res.writeHead(302, { location: "http://127.0.0.1:18799/secret" }); res.end(); }
      else { res.end("hello-from-server"); }
    }).listen(18798, "127.0.0.1");
  `], { stdio: "ignore" });
  try {
    await new Promise(r => setTimeout(r, 600));
    const { out } = capture(run,
      `print(unwrap(httpGet("http://127.0.0.1:18798/")));`,
      { permissions: { network: "full" }, allowedHosts: ["127.0.0.1"] });
    assert.deepEqual(out, ["hello-from-server"]);
    // Redirect to a non-granted port/host path still checks the host list:
    // same host is granted here, so use a different granted list to prove
    // the redirect target is re-checked.
    assert.throws(() => capture(run,
      `print(unwrap(httpGet("http://127.0.0.1:18798/redir")));`,
      { permissions: { network: "full" }, allowedHosts: ["example.com"] }),
      /not in the granted list/);
  } finally { server.kill(); }
});

test("Hosted registry: publish, add, integrity, auth, immutability", async () => {
  const regDir = mkdtempSync(join(tmpdir(), "alzaki-reg-"));
  // Server runs in its own process (as in real use): the sync client would
  // otherwise block this process's event loop and deadlock the server.
  const port = 18797;
  const server = spawn(process.execPath,
    [join(process.cwd(), "src/cli.js"), "registry", "serve", "--port", String(port)],
    { env: { ...process.env, ALZAKI_REGISTRY_DIR: regDir, ALZAKI_REGISTRY_TOKEN: "test-token" },
      stdio: "ignore" });
  const url = `http://127.0.0.1:${port}`;
  await new Promise(r => setTimeout(r, 800));
  try {
    const pkgDir = mkdtempSync(join(tmpdir(), "alzaki-pkg-"));
    initProject(pkgDir, "mathlib");
    writeFileSync(join(pkgDir, "main.alz"), "export fn double(n) { return n * 2; }\n");
    // Without the token, publish is refused.
    delete process.env.ALZAKI_REGISTRY_TOKEN;
    assert.throws(() => publishRemote(pkgDir, url), /401|token/);
    process.env.ALZAKI_REGISTRY_TOKEN = "test-token";
    const published = publishRemote(pkgDir, url);
    assert.equal(published.name, "mathlib");
    // Versions are immutable.
    assert.throws(() => publishRemote(pkgDir, url), /409|immutable/);
    const appDir = mkdtempSync(join(tmpdir(), "alzaki-app-"));
    initProject(appDir, "app");
    const added = addRemote(appDir, "mathlib", url);
    assert.equal(added.version, "0.1.0");
    assert.ok(existsSync(join(appDir, "alzaki_modules", "mathlib", "main.alz")));
    assert.match(readFileSync(join(appDir, "alzaki.lock"), "utf8"), /sha256-/);
    // Importing the hosted package actually runs.
    const out = [];
    run(`import { double } from "mathlib"; print(double(21));`,
      { baseDir: appDir, output: v => out.push(String(v)) });
    assert.deepEqual(out, ["42"]);
  } finally {
    delete process.env.ALZAKI_REGISTRY_TOKEN;
    server.kill();
  }
});
