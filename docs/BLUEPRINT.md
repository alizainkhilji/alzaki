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
   Secure runtime   sandbox, permissions, limits     [Phase 1: done]
        |
   IR + Bytecode VM portable, faster execution       [Phase 3]
        |
   Optimizer        dead-code and constant folding   [Phase 3]
        |
   Native / WASM    machine code, web embedding      [Phase 5]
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

- `readFile` / `writeFile` need `filesystem`, `fetch` needs `network`,
  `exec` needs `system`. Without the grant the call is refused with
  `error[A6001]: Permission denied`.
- A granted-but-unimplemented capability is also refused, never faked.
- Limits bound steps, loop iterations, call depth, output lines, string
  size and array size, so infinite loops and recursion stop with a clear
  error instead of hanging.
- Internal runtime objects are not reachable from Alzaki code, and builtins
  cannot be overwritten.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1. Foundation | Lexer, parser, AST, type checker, secure runtime, CLI (`alzaki run/check/test/repl`), tests, benchmarks, spec | **Done (v0.1.0)** |
| 2. Advanced language | Type inference depth, generics, structs, enums, pattern matching, modules, `Option`/`Result` | Next |
| 3. Compiler engine | IR, bytecode compiler + VM, optimizer, safe memory model | Planned |
| 4. Security engine | Permission manifests in source, verified packages, security scanner | Planned |
| 5. Advanced runtime | Async/await, concurrency + channels, networking, WebAssembly | Planned |
| 6. Developer ecosystem | Package manager + registry, formatter/linter, LSP, debugger, docs site | Planned |
| 7. Production release | Fuzzing, cross-platform builds, stable spec, LTS, security advisories | Planned |

## Design rules

- Every feature ships with tests; every performance claim ships with a
  benchmark and the machine it ran on.
- Errors are structured: `file.alz:line:column  error[CODE]: message`,
  a source underline, and a hint where one helps.
- No silent coercion: `"a" - 1` and `true + 1` are errors, not surprises.
- Cryptography is never invented here; audited implementations only.
