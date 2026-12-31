import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  run, runVM, check, formatSource, lintSource, auditSource,
  initProject, addPackage, publishPackage, verifyInstalled,
  generateSigningKeys, signIntegrity, verifyIntegrity, integrityOf,
  diagnosticsFor, completionItems, hoverFor,
} from "../src/index.js";

function capture(source, options = {}) {
  const out = [];
  run(source, { output: v => out.push(v), ...options });
  return out;
}
function captureVM(source, options = {}) {
  const out = [];
  runVM(source, { output: v => out.push(v), ...options });
  return out;
}
const tmp = () => mkdtempSync(join(tmpdir(), "alzaki-test-"));

// ---------- Phase 2: advanced language ----------
test("Phase 2: structs with typed fields", () => {
  const out = capture(`
    struct Point { x: Number, y: Number }
    let p = Point { x: 3, y: 4 };
    p.x = 10;
    print(p.x + p.y);
    print(p);
  `);
  assert.deepEqual(out, ["14", "Point { x: 10, y: 4 }"]);
  assert.throws(() => check(`
    struct Point { x: Number, y: Number }
    let p = Point { x: "a", y: 4 };
  `), /field 'x': expected Number, got String/);
  assert.throws(() => check(`
    struct Point { x: Number, y: Number }
    let p = Point { x: 1 };
  `), /missing field 'y'/);
});

test("Phase 2: generic struct", () => {
  const out = capture(`
    struct Box<T> { value: T }
    let b: Box<Number> = Box { value: 42 };
    print(b.value);
  `);
  assert.deepEqual(out, ["42"]);
  assert.throws(() => check(`
    struct Box<T> { value: T }
    let b: Box<Number> = Box { value: "no" };
  `), /expected Box<Number>, got Box<String>/);
});

test("Phase 2: enums and pattern matching", () => {
  const out = capture(`
    enum Shape { Circle(Number), Rect(Number, Number), Empty }
    fn area(s: Shape) -> Number {
      return match s {
        Shape.Circle(r) => 3 * r * r,
        Shape.Rect(w, h) => w * h,
        Shape.Empty => 0
      };
    }
    print(area(Shape.Circle(2)));
    print(area(Shape.Rect(3, 5)));
    print(area(Shape.Empty));
    print(Shape.Circle(1));
  `);
  assert.deepEqual(out, ["12", "15", "0", "Shape.Circle(1)"]);
  assert.throws(() => check(`
    enum Shape { Circle(Number) }
    print(Shape.Square(1));
  `), /no variant 'Square'/);
});

test("Phase 2: match literals, wildcard, binding, no-match error", () => {
  const out = capture(`
    fn label(n: Number) -> String {
      return match n { 0 => "zero", 1 => "one", _ => "many" };
    }
    print(label(0)); print(label(1)); print(label(9));
  `);
  assert.deepEqual(out, ["zero", "one", "many"]);
  assert.throws(() => run(`print(match 5 { 1 => "one" });`, () => {}), /No match arm/);
});

test("Phase 2: Option and Result with ? propagation", () => {
  const out = capture(`
    fn div(a: Number, b: Number) -> Result<Number, String> {
      if (b == 0) { return Err("division by zero"); }
      return Ok(a / b);
    }
    fn compute() -> Result<Number, String> {
      let x = div(10, 2)?;
      let y = div(x, 0)?;
      return Ok(y);
    }
    print(div(10, 4));
    print(compute());
    let o: Option<Number> = Some(7);
    print(match o { Some(v) => v * 2, None => 0 });
    print(unwrapOr(None, 99));
  `);
  assert.deepEqual(out, ["Ok(2.5)", "Err(division by zero)", "14", "99"]);
});

test("Phase 2: generics with inference, conflicts caught", () => {
  const out = capture(`
    fn id<T>(v: T) -> T { return v; }
    print(id(42));
    print(id("hello"));
    fn first<T>(a: Array<T>) -> Option<T> {
      if (len(a) == 0) { return None; }
      return Some(a[0]);
    }
    print(first([10, 20]));
    print(first([]));
  `);
  assert.deepEqual(out, ["42", "hello", "Some(10)", "None"]);
  assert.throws(() => check(`
    fn pair<T>(a: T, b: T) -> T { return a; }
    print(pair(1, "two"));
  `), /generic type conflicts|expected Number, got String/);
});

test("Phase 2: modules with import/export", () => {
  const modules = {
    "math.alz": `
      export fn double(n: Number) -> Number { return n * 2; }
      export const PI2: Number = 6;
      fn hidden() -> Number { return 1; }
    `,
  };
  assert.deepEqual(capture(`
    import "math.alz" as math;
    print(math.double(21));
    print(math.PI2);
  `, { modules }), ["42", "6"]);
  assert.deepEqual(capture(`
    import { double } from "math.alz";
    print(double(5));
  `, { modules }), ["10"]);
  assert.throws(() => capture(`
    import "math.alz" as math;
    print(math.hidden());
  `, { modules }), /does not export 'hidden'/);
  assert.throws(() => capture(`import "nope.alz" as nope;`, { modules }), /not found/);
});

test("Phase 2: for loops, break/continue, compound assignment", () => {
  const out = capture(`
    let total = 0;
    for n in range(1, 10) {
      if (n == 5) { continue; }
      if (n > 7) { break; }
      total += n;
    }
    print(total);
    for ch in "abc" { print(ch); }
  `);
  assert.deepEqual(out, ["23", "a", "b", "c"]);
});

// ---------- Phase 3: bytecode VM ----------
const ENGINE_PROGRAMS = [
  `fn fib(n: Number) -> Number { if (n < 2) { return n; } return fib(n-1) + fib(n-2); } print(fib(15));`,
  `let t = 0; let i = 1; while (i <= 1000) { t += i; i += 1; } print(t);`,
  `struct P { x: Number } enum E { A(Number), B }
   let p = P { x: 5 }; print(p.x);
   print(match E.A(3) { E.A(v) => v * 2, E.B => 0 });`,
  `let a = [3, 1, 2]; print(sort(a)); print(map(a, fn(x) { return x * 10; }));`,
  `fn counter() { let c = 0; return fn() { c += 1; return c; }; }
   let next = counter(); print(next()); print(next());`,
  `print(2 + 3 * 4); print("a" + "b"); print(10 % 3); print(1 < 2 && 3 > 2);`,
  `for n in range(5) { if (n == 3) { break; } print(n); }`,
  `let m = {"k": 9}; print(m["k"]); print(m["missing"]);`,
];
test("Phase 3: VM output matches interpreter output", () => {
  for (const source of ENGINE_PROGRAMS) {
    assert.deepEqual(captureVM(source), capture(source), source);
  }
});
test("Phase 3: VM enforces limits and permissions like the interpreter", () => {
  assert.throws(() => runVM(`while (true) { }`,
    { output: () => {}, limits: { maxSteps: 10000 } }), /Step limit/);
  assert.throws(() => runVM(`print(readFile("x.txt"));`, () => {}), /Permission denied/);
});

// ---------- Phase 4: security engine ----------
test("Phase 4: scoped file read/write works, escape is refused", () => {
  const dir = tmp();
  writeFileSync(join(dir, "data.txt"), "salaam");
  const out = capture(`
    print(unwrap(readFile("data.txt")));
    print(unwrap(listDir(".")));
  `, { permissions: { filesystem: "read" }, allowedDirs: { read: [dir] }, baseDir: dir });
  assert.deepEqual(out, ["salaam", "[data.txt]"]);
  assert.throws(() => capture(`print(readFile("../secret.txt"));`,
    { permissions: { filesystem: "read" }, allowedDirs: { read: [dir] }, baseDir: dir }),
    /outside the granted/);
  capture(`print(writeFile("out.txt", "written"));`,
    { permissions: { filesystem: "write" }, allowedDirs: { write: [dir] }, baseDir: dir });
  assert.equal(readFileSync(join(dir, "out.txt"), "utf8"), "written");
});

test("Phase 4: permission manifest needs host approval", () => {
  const dir = tmp();
  mkdirSync(join(dir, "data"));
  writeFileSync(join(dir, "data", "note.txt"), "manifest works");
  const source = `
    permissions { filesystem: read("./data"); network: none; }
    print(unwrap(readFile("data/note.txt")));
  `;
  assert.throws(() => capture(source, { baseDir: dir }), /has not approved/);
  assert.deepEqual(capture(source, { baseDir: dir, approveManifest: true }),
    ["manifest works"]);
});

test("Phase 4: network and system are scoped", () => {
  assert.throws(() => capture(`print(httpGet("https://example.com"));`,
    { permissions: { network: "full" } }), /no scope was given/);
  assert.throws(() => capture(`print(httpGet("https://evil.example"));`,
    { permissions: { network: "full" }, allowedHosts: ["example.com"] }),
    /not in the granted list/);
  assert.throws(() => capture(`print(exec("whoami"));`,
    { permissions: { system: "full" }, allowedCommands: ["echo"] }),
    /not in the granted list/);
  const out = capture(`print(unwrap(exec("echo salaam")));`,
    { permissions: { system: "full" }, allowedCommands: ["echo"] });
  assert.match(out[0], /salaam/);
});

test("Phase 4: HTTP GET works against a local server when host is granted", async () => {
  const server = spawn(process.execPath, ["-e",
    `require("http").createServer((req,res)=>res.end("hello-http")).listen(18741)`],
    { stdio: "ignore" });
  try {
    await new Promise(r => setTimeout(r, 600));
    const out = capture(`print(unwrap(httpGet("http://127.0.0.1:18741/")));`,
      { permissions: { network: "full" }, allowedHosts: ["127.0.0.1"] });
    assert.deepEqual(out, ["hello-http"]);
  } finally { server.kill(); }
});

test("Phase 4: package integrity and signatures", () => {
  const files = { "main.alz": "print(1);" };
  const integrity = integrityOf(files);
  const { publicKey, privateKey } = generateSigningKeys();
  const signature = signIntegrity(integrity, privateKey);
  assert.equal(verifyIntegrity(integrity, signature, publicKey), true);
  assert.equal(verifyIntegrity(integrityOf({ "main.alz": "print(2);" }),
    signature, publicKey), false);
});

// ---------- Phase 5: runtime + standard library ----------
test("Phase 5: async/await, spawn, channels", () => {
  const out = capture(`
    async fn work(n: Number) -> Number { return n * 3; }
    print(await work(7));
    let ch = channel();
    let task = spawn(fn() { send(ch, 11); send(ch, 22); return 0; });
    print(await task);
    print(recv(ch));
    print(recv(ch));
    print(recv(ch));
  `);
  assert.deepEqual(out, ["21", "0", "Some(11)", "Some(22)", "None"]);
});

test("Phase 5: standard library JSON, date, regex, collections", () => {
  const out = capture(`
    let parsed = unwrap(jsonParse("{\\"name\\": \\"Ali\\", \\"age\\": 25}"));
    print(parsed["name"]);
    print(jsonStringify({"a": [1, 2]}));
    print(isErr(jsonParse("not json")));
    print(regexTest("^[0-9]+$", "12345"));
    print(regexReplace("[0-9]", "a1b2", "#"));
    print(regexFind("[0-9]+", "abc123def"));
    let parts = dateParts(0);
    print(parts.year);
    print(join(sort([3, 1, 2]), "-"));
    print(filter([1, 2, 3, 4], fn(x) { return x % 2 == 0; }));
    print(reduce([1, 2, 3], fn(a, b) { return a + b; }, 0));
    assertEqual(2 + 2, 4);
    print("assertions ok");
  `);
  assert.deepEqual(out, [
    "Some(Ali)", "{\"a\":[1,2]}", "true", "true", "a#b#", "Some(123)",
    "1970", "1-2-3", "[2, 4]", "6", "assertions ok",
  ]);
});

// ---------- Phase 6: ecosystem ----------
test("Phase 6: formatter is idempotent and preserves meaning", () => {
  const messy = `fn add(a:Number,b:Number)->Number{return a+b;}   let x=add( 1,2 );print(x);`;
  const once = formatSource(messy);
  assert.equal(formatSource(once), once);
  assert.deepEqual(capture(once), ["3"]);
  const structured = formatSource(`
    struct Point { x: Number, y: Number }
    enum Shape { Circle(Number), Empty }
    fn area(s: Shape) -> Number { return match s { Shape.Circle(r) => 3 * r, Shape.Empty => 0 }; }
  `);
  assert.equal(formatSource(structured), structured);
});

test("Phase 6: linter and security audit", () => {
  const warnings = lintSource(`let unused = 5;\nwhile (true) { print(1); }`);
  assert.ok(warnings.some(w => w.code === "L008"));
  assert.ok(warnings.some(w => w.code === "L004"));
  const findings = auditSource(`print(readFile("x")); print(exec("ls"));`);
  assert.ok(findings.some(f => f.code === "S002" && f.severity === "high"));
  assert.ok(findings.some(f => f.code === "S004"));
});

test("Phase 6: package manager init/add/verify with tamper detection", () => {
  const registry = tmp();
  process.env.ALZAKI_REGISTRY = registry;
  try {
    const libDir = tmp();
    initProject(libDir, "greet");
    writeFileSync(join(libDir, "main.alz"),
      `export fn greet(name: String) -> String { return "Salaam " + name; }\n`);
    const appDir = tmp();
    initProject(appDir, "app");
    const record = addPackage(appDir, libDir);
    assert.equal(record.name, "greet");
    assert.ok(existsSync(join(appDir, "alzaki.lock")));
    assert.ok(verifyInstalled(appDir).every(r => r.ok));
    const out = capture(`
      import "greet" as greet;
      print(greet.greet("Ali Zain"));
    `, { baseDir: appDir });
    assert.deepEqual(out, ["Salaam Ali Zain"]);
    // Tamper with the installed package: verification must catch it.
    writeFileSync(join(appDir, "alzaki_modules", "greet", "main.alz"),
      `export fn greet(name: String) -> String { return "hacked"; }\n`);
    assert.ok(verifyInstalled(appDir).some(r => !r.ok));
  } finally { delete process.env.ALZAKI_REGISTRY; }
});

test("Phase 6: LSP diagnostics, hover, completion", () => {
  assert.deepEqual(diagnosticsFor(`let x: Number = 1; print(x);`), []);
  const bad = diagnosticsFor(`let x: Number = "no";`);
  assert.equal(bad.length, 1);
  assert.match(bad[0].message, /expected Number/);
  assert.match(hoverFor("readFile"), /filesystem permission/);
  assert.ok(completionItems().some(i => i.label === "match"));
});

test("Phase 6: LSP server answers over stdio", async () => {
  const cli = new URL("../src/cli.js", import.meta.url).pathname;
  const child = spawn(process.execPath, [cli, "lsp"], { stdio: ["pipe", "pipe", "pipe"] });
  const send = msg => {
    const body = JSON.stringify(msg);
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  let buffer = "";
  const messages = [];
  child.stdout.on("data", chunk => {
    buffer += chunk.toString();
    let idx;
    while ((idx = buffer.indexOf("\r\n\r\n")) !== -1) {
      const length = Number(/Content-Length: (\d+)/.exec(buffer.slice(0, idx))[1]);
      if (buffer.length < idx + 4 + length) break;
      messages.push(JSON.parse(buffer.slice(idx + 4, idx + 4 + length)));
      buffer = buffer.slice(idx + 4 + length);
    }
  });
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  send({
    jsonrpc: "2.0", method: "textDocument/didOpen",
    params: { textDocument: { uri: "file:///t.alz", text: `let x: Number = "no";` } },
  });
  await new Promise(r => setTimeout(r, 800));
  child.kill();
  assert.ok(messages.some(m => m.id === 1 && m.result.capabilities.hoverProvider));
  assert.ok(messages.some(m =>
    m.method === "textDocument/publishDiagnostics" && m.params.diagnostics.length === 1));
});

// ---------- Phase 7: production hardening ----------
test("Phase 7: fuzzing never crashes with non-Alzaki errors", () => {
  // Seeded PRNG so failures reproduce.
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pieces = [
    "let x = ", "print(", "fn f() {", "}", "1 + ", "\"str\"", "match x {",
    "struct S {", "enum E {", "while (true) {", "import \"x\" as y;",
    "[1,2,", "Some(", "await ", "x.y.z", "=>", ";", "(", ")", "null",
    "permissions {", "for i in range(3) {", "return ", "?", ".", ",",
  ];
  let alzakiErrors = 0, ran = 0;
  for (let i = 0; i < 500; i++) {
    const source = Array.from({ length: 3 + Math.floor(rand() * 8) },
      () => pieces[Math.floor(rand() * pieces.length)]).join(" ");
    try {
      run(source, { output: () => {}, limits: { maxSteps: 5000, maxLoopIterations: 100 } });
      ran++;
    } catch (e) {
      assert.equal(e.name, "AlzakiError", `non-Alzaki error for: ${source} -> ${e.stack}`);
      alzakiErrors++;
    }
  }
  assert.ok(alzakiErrors > 100, `expected many rejected programs, got ${alzakiErrors}`);
});

test("Phase 7: stress — deep recursion and large arrays stay bounded", () => {
  assert.throws(() => run(`
    fn boom(n: Number) -> Number { return boom(n + 1); }
    print(boom(0));
  `, { output: () => {}, limits: { maxCallDepth: 100 } }), /Call depth/);
  const out = capture(`
    let a = range(10000);
    print(len(a));
    print(reduce(a, fn(x, y) { return x + y; }, 0));
  `);
  assert.deepEqual(out, ["10000", "49995000"]);
});

test("CLI: new commands work", () => {
  const cli = new URL("../src/cli.js", import.meta.url).pathname;
  const dir = tmp();
  const file = join(dir, "prog.alz");
  writeFileSync(file, `let x=1+2;print(x);\n`);
  const fmt = spawnSync(process.execPath, [cli, "fmt", file], { encoding: "utf8" });
  assert.equal(fmt.status, 0, fmt.stderr);
  assert.match(fmt.stdout, /let x = 1 \+ 2;/);
  const dis = spawnSync(process.execPath, [cli, "dis", file], { encoding: "utf8" });
  assert.match(dis.stdout, /CONST/);
  const vmRun = spawnSync(process.execPath, [cli, "run", file, "--vm"], { encoding: "utf8" });
  assert.equal(vmRun.status, 0, vmRun.stderr);
  assert.match(vmRun.stdout, /3/);
  const audit = spawnSync(process.execPath, [cli, "audit", file], { encoding: "utf8" });
  assert.match(audit.stdout, /no capability use/);
});
