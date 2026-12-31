#!/usr/bin/env node
// Alzaki command line interface.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { run, check } from "./interpreter.js";
import { runVM, compile, disassemble } from "./vm.js";
import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { formatSource } from "./format.js";
import { lintSource, auditSource } from "./lint.js";
import {
  initProject, addPackage, installAll, publishPackage, verifyInstalled,
  publishRemote, addRemote,
} from "./packages.js";
import { runJIT } from "./jit.js";
import { compileToWasm, runWasm } from "./wasm.js";
import { compileNative } from "./native.js";
import { runParallel } from "./parallel.js";
import { runDebug, DebugQuit } from "./debugger.js";
import { startRegistryServer } from "./registry-server.js";
import { readSync } from "node:fs";
import { startLsp } from "./lsp.js";
import { AlzakiError } from "./errors.js";
import { startRepl } from "./repl.js";

export const VERSION = "0.8.0";

const HELP = `Alzaki ${VERSION} — a smart, secure, AI-ready programming language

Usage:
  alzaki run <file.alz> [options]   type-check and run (secure by default)
  alzaki check <file.alz>           type-check only
  alzaki dis <file.alz>             show bytecode disassembly
  alzaki fmt <file.alz> [--write]   format source
  alzaki lint <file.alz>            code-quality warnings
  alzaki audit <file.alz>           security / capability scan
  alzaki test [file.alz]            run language tests, or one .alz test file
  alzaki repl                       interactive shell
  alzaki init [name]                create alzaki.json + main.alz
  alzaki add <package|folder>       add a dependency (local registry)
  alzaki install                    install dependencies from alzaki.json
  alzaki publish [--registry URL]   publish to local or hosted registry
  alzaki add <name> --registry URL  add from a hosted registry
  alzaki registry serve [--port N]  run a hosted package registry server
  alzaki build <file.alz> --wasm [-o out.wasm]
  alzaki build <file.alz> --native [-o out]
  alzaki debug <file.alz> --break=<line>[,<line>]   debugger with breakpoints
  alzaki parallel <file.alz>...     run programs in parallel OS threads
  alzaki verify                     verify installed packages against alzaki.lock
  alzaki lsp                        language server (stdio)
  alzaki --help | --version

Run options:
  --vm                      run on the bytecode VM instead of the interpreter
  --jit                     run on the JIT tier (runtime JS compilation)
  --wasm                    run the numeric subset on WebAssembly
  --max-steps N             step limit
  --max-depth N             call-depth limit
  --allow-read=<dir>        grant read access inside one folder (repeatable)
  --allow-write=<dir>       grant write access inside one folder (repeatable)
  --allow-net=<host>        grant network access to one host (repeatable)
  --allow-command=<name>    grant one exact system command (repeatable)
  --approve-manifest        approve the program's permission manifest

Programs run secure by default: no filesystem, network or system access
unless the host grants a scoped permission. See docs/BLUEPRINT.md.`;

function readProgram(file) {
  try { return readFileSync(file, "utf8"); }
  catch {
    console.error(`alzaki: cannot read file '${file}'`);
    process.exit(1);
  }
}
function reportError(error, source, file) {
  if (error instanceof AlzakiError) console.error(error.format(source, file));
  else console.error(`alzaki: ${error.message}`);
  process.exit(1);
}

function parseRunOptions(args, file) {
  const options = {
    limits: {}, permissions: {}, allowedDirs: { read: [], write: [] },
    allowedHosts: [], allowedCommands: [], baseDir: dirname(resolve(file)),
    filename: file, vm: false, jit: false, wasm: false,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--vm") options.vm = true;
    else if (arg === "--jit") options.jit = true;
    else if (arg === "--wasm") options.wasm = true;
    else if (arg === "--max-steps") options.limits.maxSteps = Number(args[++i]);
    else if (arg === "--max-depth") options.limits.maxCallDepth = Number(args[++i]);
    else if (arg === "--approve-manifest") options.approveManifest = true;
    else if (arg.startsWith("--allow-read=")) {
      options.permissions.filesystem = options.permissions.filesystem === "write" ? "full" : "read";
      options.allowedDirs.read.push(resolve(arg.slice(13)));
    } else if (arg.startsWith("--allow-write=")) {
      options.permissions.filesystem = options.permissions.filesystem === "read" ? "full" : "write";
      options.allowedDirs.write.push(resolve(arg.slice(14)));
    } else if (arg.startsWith("--allow-net=")) {
      options.permissions.network = "full";
      options.allowedHosts.push(arg.slice(12));
    } else if (arg.startsWith("--allow-command=")) {
      options.permissions.system = "full";
      options.allowedCommands.push(arg.slice(16));
    } else {
      console.error(`alzaki: unknown option '${arg}'\n\n${HELP}`);
      process.exit(1);
    }
  }
  return options;
}

export function main(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h" || command === "help") {
    console.log(HELP); return;
  }
  if (command === "--version" || command === "-v" || command === "version") {
    console.log(`alzaki ${VERSION}`); return;
  }
  if (command === "repl") { startRepl(); return; }
  if (command === "lsp") { startLsp(); return; }
  if (command === "test") {
    if (rest[0]?.endsWith(".alz")) {
      const source = readProgram(rest[0]);
      try {
        run(source, { baseDir: dirname(resolve(rest[0])) });
        console.log(`${rest[0]}: tests passed`);
      } catch (error) { reportError(error, source, rest[0]); }
      return;
    }
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    const result = spawnSync(process.execPath, ["--test"], { cwd: root, stdio: "inherit" });
    process.exit(result.status ?? 1);
  }
  if (command === "init") {
    try {
      const manifest = initProject(process.cwd(), rest[0]);
      console.log(`Created alzaki.json (${manifest.name} ${manifest.version}) and main.alz`);
      console.log("Run it with: alzaki run main.alz");
    } catch (error) { reportError(error); }
    return;
  }
  if (command === "add") {
    if (!rest[0]) { console.error("alzaki: add needs a package name or folder"); process.exit(1); }
    try {
      const regIdx = rest.indexOf("--registry");
      const record = regIdx >= 0
        ? addRemote(process.cwd(), rest[0], rest[regIdx + 1])
        : addPackage(process.cwd(), rest[0]);
      console.log(`Added ${record.name}@${record.version} (integrity verified, locked in alzaki.lock)`);
    } catch (error) { reportError(error); }
    return;
  }
  if (command === "install") {
    try {
      const installed = installAll(process.cwd());
      console.log(installed.length
        ? `Installed ${installed.join(", ")}` : "No dependencies in alzaki.json");
    } catch (error) { reportError(error); }
    return;
  }
  if (command === "publish") {
    try {
      const options = {};
      const keyPath = join(process.cwd(), ".alzaki-signing-key.pem");
      if (existsSync(keyPath)) options.privateKey = readFileSync(keyPath, "utf8");
      const regIdx = rest.indexOf("--registry");
      const result = regIdx >= 0
        ? publishRemote(process.cwd(), rest[regIdx + 1], options)
        : publishPackage(process.cwd(), options);
      console.log(`Published ${result.name}@${result.version} to ${regIdx >= 0 ? "hosted" : "local"} registry (${result.registry})`);
      console.log(`Integrity: ${result.integrity}`);
    } catch (error) { reportError(error); }
    return;
  }
  if (command === "verify") {
    const results = verifyInstalled(process.cwd());
    if (!results.length) { console.log("No packages in alzaki.lock"); return; }
    let failed = false;
    for (const r of results) {
      console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}${r.version ? `@${r.version}` : ""} — ${r.reason}`);
      if (!r.ok) failed = true;
    }
    if (failed) process.exit(1);
    return;
  }
  if (command === "registry") {
    if (rest[0] !== "serve") { console.error("alzaki: usage: alzaki registry serve [--port N]"); process.exit(1); }
    const portIdx = rest.indexOf("--port");
    startRegistryServer({ port: portIdx >= 0 ? Number(rest[portIdx + 1]) : undefined })
      .then(({ port, dir }) => console.log(`Alzaki registry listening on http://localhost:${port} (storage: ${dir})`));
    return;
  }
  if (command === "build") {
    const file = rest[0];
    if (!file) { console.error("alzaki: build needs a file"); process.exit(1); }
    const source = readProgram(file);
    const outIdx = rest.indexOf("-o");
    try {
      if (rest.includes("--wasm")) {
        const out = outIdx >= 0 ? rest[outIdx + 1] : file.replace(/\.alz$/, "") + ".wasm";
        writeFileSync(out, compileToWasm(source));
        console.log(`Built ${out} (WebAssembly, numeric subset)`);
      } else if (rest.includes("--native")) {
        const out = outIdx >= 0 ? rest[outIdx + 1] : file.replace(/\.alz$/, "");
        compileNative(source, out);
        console.log(`Built ${out} (native executable via C compiler, numeric subset)`);
      } else { console.error("alzaki: build needs --wasm or --native"); process.exit(1); }
    } catch (error) { reportError(error, source, file); }
    return;
  }
  if (command === "parallel") {
    if (!rest.length) { console.error("alzaki: parallel needs at least one file"); process.exit(1); }
    const sources = rest.map(f => readProgram(f));
    runParallel(sources).then(results => {
      results.forEach((r, i) => {
        console.log(`== ${rest[i]} (thread ${r.threadId}) ==`);
        r.outputs.forEach(line => console.log(line));
      });
    }).catch(e => { console.error(`alzaki: ${e.message}`); process.exit(1); });
    return;
  }
  if (command === "debug") {
    const file = rest[0];
    if (!file) { console.error("alzaki: debug needs a file"); process.exit(1); }
    const source = readProgram(file);
    const breakArg = rest.find(a => a.startsWith("--break="));
    const breakpoints = breakArg
      ? breakArg.slice(8).split(",").map(Number).filter(n => n > 0) : [];
    const lines = source.split("\n");
    const readLine = () => {
      const buf = Buffer.alloc(1024); let text = "";
      while (true) {
        const n = readSync(0, buf, 0, 1, null);
        if (n === 0) return text;
        const ch = buf.toString("utf8", 0, n);
        if (ch === "\n") return text;
        text += ch;
      }
    };
    try {
      const { pauses, aborted } = runDebug(source, {
        breakpoints, baseDir: dirname(resolve(file)),
        onPause: info => {
          console.log(`\nBreakpoint hit at ${file}:${info.line}`);
          console.log(`  ${info.line} | ${lines[info.line - 1] ?? ""}`);
          console.log(`  locals: ${JSON.stringify(info.locals)}`);
          while (true) {
            process.stdout.write("(alzaki-debug) continue|step|locals|quit > ");
            const cmd = readLine().trim().toLowerCase();
            if (cmd === "locals" || cmd === "l") { console.log(JSON.stringify(info.locals, null, 2)); continue; }
            if (cmd === "step" || cmd === "s") return "step";
            if (cmd === "quit" || cmd === "q") return "quit";
            return "continue";
          }
        },
      });
      console.log(aborted ? "Debugger quit." : `Program finished (${pauses.length} pause(s)).`);
    } catch (error) { reportError(error, source, file); }
    return;
  }
  if (["run", "check", "dis", "fmt", "lint", "audit"].includes(command)) {
    const file = rest[0];
    if (!file) {
      console.error(`alzaki: ${command} needs a file\n\n${HELP}`);
      process.exit(1);
    }
    const source = readProgram(file);
    try {
      if (command === "check") {
        check(source);
        console.log(`${file}: type check passed`);
      } else if (command === "dis") {
        check(source);
        console.log(disassemble(compile(parse(tokenize(source)))));
      } else if (command === "fmt") {
        const formatted = formatSource(source);
        if (rest.includes("--write")) {
          writeFileSync(file, formatted);
          console.log(`${file}: formatted`);
        } else process.stdout.write(formatted);
      } else if (command === "lint") {
        const warnings = lintSource(source);
        for (const w of warnings) {
          console.log(`${file}:${w.line}:${w.column}  warning[${w.code}]: ${w.message}`);
        }
        console.log(warnings.length ? `${warnings.length} warning(s)` : `${file}: no lint warnings`);
      } else if (command === "audit") {
        const findings = auditSource(source);
        for (const f of findings) {
          console.log(`${file}:${f.line}:${f.column}  ${f.severity}[${f.code}]: ${f.message}`);
        }
        console.log(findings.length
          ? `${findings.length} finding(s) — capabilities are denied by default`
          : `${file}: no capability use found`);
      } else {
        const options = parseRunOptions(rest.slice(1), file);
        if (options.wasm) {
          runWasm(source, options).catch(e => reportError(e, source, file));
        } else if (options.jit) runJIT(source, options);
        else if (options.vm) runVM(source, options);
        else run(source, options);
      }
    } catch (error) { reportError(error, source, file); }
    return;
  }
  if (command.endsWith(".alz") || command.endsWith(".mini")) {
    const source = readProgram(command);
    try { run(source, { baseDir: dirname(resolve(command)) }); }
    catch (error) { reportError(error, source, command); }
    return;
  }
  console.error(`alzaki: unknown command '${command}'\n\n${HELP}`);
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
