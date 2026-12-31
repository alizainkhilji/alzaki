# Alzaki — Blueprint

**Alzaki: a smart, secure, AI-ready programming language.**
Named from **Al**i **Za**in **Khi**lji.

Alzaki is being built phase by phase, with every claim proven by tests and
benchmarks. It does not claim to be ahead of Python, JavaScript or Rust —
those languages took years. The goal is a language that is readable, checks
types before it runs, and is **secure by default**: a program gets no
filesystem, network or system access unless the host explicitly grants it.

## Vision

1. **Readable** — syntax a beginner can follow, errors that say exactly
   what is wrong, where, and how to fix it.
2. **Secure by default** — capability permissions (`filesystem`, `network`,
   `system`) are denied until granted. Resource limits stop runaway or
   hostile programs cleanly.
3. **Checked before it runs** — a static type checker catches wrong types,
   undefined names, const reassignment and bad calls before execution.
4. **AI-ready** — diagnostics are structured (stable code, line, column,
   hint) so an AI assistant or editor can explain and fix them accurately.
5. **Honest performance** — benchmarks are published with the machine and
   runtime named; speed work is measured, never asserted.

## Architecture

```text
Alzaki source (.alz)
        |
   Lexer            tokens with line + column        [Phase 1: done]
        |
   Parser           recursive descent -> AST         [Phase 1: done]
        |
   Type checker     gradual static types             [Phase 1: done]
        |
   Secure runtime   sandbox, permissions, limits     [Phase 1+4: done]
        |
   Bytecode VM      stack machine, slotted locals    [Phase 3: done]
        |
   Optimizer        constant folding, dead branches  [Phase 3: done]
        |
   Native / WASM    machine code, web embedding      [not done yet]
```

## Security model

Permissions are capabilities the **host** grants; code cannot grant itself
access:

```js
run(source, {
  permissions: { filesystem: "none", network: "none", system: "none" },
  limits: { maxSteps: 1_000_000, maxCallDepth: 500 },
});
```

- `readFile` / `writeFile` / `listDir` need scoped `filesystem` folders,
  `fetch` / `httpGet` need granted network hosts, `exec` needs exact
  granted commands (no shell). Without the grant the call is refused with
  `error[A6001]: Permission denied`; a broad level without a scope is
  refused with `error[A6002]`, never silently widened.
- A source `permissions { ... }` manifest declares needs; it grants nothing
  until the host approves it. Path escape (including symlinks) is blocked.
- Installed packages are verified by SHA-256 integrity and optional
  Ed25519 signatures (`alzaki verify`).
- Limits bound steps, loop iterations, call depth, output lines, string
  size and array size, so infinite loops and recursion stop with a clear
  error instead of hanging.
- Internal runtime objects are not reachable from Alzaki code, and builtins
  cannot be overwritten.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1. Foundation | Lexer, parser, AST, type checker, secure runtime, CLI (`alzaki run/check/test/repl`), tests, benchmarks, spec | **Done (v0.1.0)** |
| 2. Advanced language | Structs, enums, pattern matching, modules, `Option`/`Result`, generics | **Done (v0.7.0)** |
| 3. Compiler engine | Bytecode compiler + VM, constant folding, dead-branch elimination, disassembler | **Done (v0.7.0)** |
| 4. Security engine | Scoped permissions enforced, permission manifests, verified packages, `alzaki audit` scanner | **Done (v0.7.0)** |
| 5. Advanced runtime | Async/await + cooperative tasks, channels, stdlib (JSON/date/regex/HTTP) | **Done (v0.7.0)** |
| 6. Developer ecosystem | Package manager (local registry), formatter, linter, LSP | **Done (v0.7.0)** |
| 7. Production release | Fuzz + stress tests, CI matrix (Linux/Windows/macOS), changelog, security policy | **Done (v0.7.0)** |

## Design rules

- Every feature ships with tests; every performance claim ships with a
  benchmark and the machine it ran on.
- Errors are structured: `file.alz:line:column  error[CODE]: message`,
  a source underline, and a hint where one helps.
- No silent coercion: `"a" - 1` and `true + 1` are errors, not surprises.
- Cryptography is never invented here; audited implementations only.

## What is not done yet (honest list)

- No JIT, no native code generation, no WebAssembly target.
- Tasks are cooperative (run when awaited), not parallel OS threads.
- The package registry is local (`~/.alzaki/registry` or `ALZAKI_REGISTRY`);
  there is no hosted registry or website yet.
- No debugger with breakpoints; the LSP covers diagnostics, hover and
  completion, not rename/go-to-definition.
- The formatter does not preserve comments.
- HTTP GET uses the system `curl` when the host grants network access.
- Cross-platform CI is configured; only Linux results are verified locally
  until the GitHub Actions matrix reports back.
