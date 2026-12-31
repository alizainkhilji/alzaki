# Alzaki

**A smart, secure, AI-ready programming language.**
Named from **Al**i **Za**in **Khi**lji.

Alzaki is readable, checks types before it runs, and is **secure by
default**: a program gets no filesystem, network or system access unless
the host grants a scoped permission. Every claim here is proven by the
test suite (67 tests) and published benchmarks.

> Honest scope: Alzaki does not claim to be ahead of Python, JavaScript or
> Rust — those took years. The JIT tier uses the host engine's JIT, and
> the WASM/native targets cover the numeric subset; exact limits are
> listed plainly in the
> [blueprint](docs/BLUEPRINT.md#what-is-not-done-yet-honest-list).

## Quick start

```bash
alzaki run examples/shapes.alz    # structs, enums, pattern matching
alzaki run examples/fib.alz --vm  # bytecode VM engine
alzaki run examples/fib.alz --jit # JIT tier (runtime JS compilation)
alzaki build examples/fib.alz --wasm   # WebAssembly (numeric subset)
alzaki build examples/fib.alz --native # native executable via C compiler
alzaki debug examples/fib.alz --break=3
alzaki parallel a.alz b.alz       # parallel OS threads
alzaki registry serve             # hosted package registry server
alzaki check examples/typed.alz   # type-check only
alzaki test                       # 67 tests
alzaki repl                       # interactive shell
npm run bench                     # interpreter vs VM benchmarks
```

## Example

```alzaki
enum Shape { Circle(Number), Rect(Number, Number), Empty }

fn area(s: Shape) -> Number {
  return match s {
    Shape.Circle(r) => 3 * r * r,
    Shape.Rect(w, h) => w * h,
    Shape.Empty => 0
  };
}

print(area(Shape.Circle(2)));   // 12
```

Pass a String where a Number is required and Alzaki stops you **before**
running, pointing at the exact character:

```text
typed.alz:3:18  error[A3001]: Type mismatch in argument 1: expected Number, got String
```

## Security by default

```alzaki
permissions {
  filesystem: read("./data");
  network: none;
  system: none;
}
print(unwrap(readFile("data/note.txt")));
```

The manifest declares what a program needs; it grants nothing until the
host approves it. File access stays inside granted folders (symlink escape
blocked), network only to granted hosts, system only exact granted
commands without a shell. Resource limits stop runaway programs cleanly.
Installed packages are verified by SHA-256 integrity and optional Ed25519
signatures. See [SECURITY.md](SECURITY.md).

## What is included (v0.9.0)

- **Language:** structs, enums, pattern matching, generics with inference,
  modules, `Option`/`Result` with `?`, gradual static type checker
- **Compiler:** bytecode compiler (constant folding, dead branches) and
  stack VM, tested for output identical to the interpreter; JIT tier
  (runtime transpilation to JS, host-engine JIT, VM fallback); WASM and
  native (via C) targets for the numeric subset
- **Security:** scoped permissions enforced, permission manifests, verified
  packages, `alzaki audit` capability scanner
- **Runtime:** async/await cooperative tasks, channels, real parallel OS
  threads (`threadRun`, `alzaki parallel`), standard library (strings,
  arrays, math, maps, JSON, date/time, regex, curl-free HTTP and file
  access behind scoped permission)
- **Ecosystem:** comment-preserving formatter, linter, debugger with
  breakpoints/stepping/locals, package manager with local + hosted
  registry and lockfile, LSP server (diagnostics, hover, completion),
  VS Code extension (`editors/vscode`: highlighting, snippets, live
  diagnostics), browser playground at https://alzaki.alizain.indevs.in
  running the real interpreter with no permissions granted
- **Hardening:** seeded fuzz tests, stress tests, CI on
  Linux/Windows/macOS, changelog and security policy
- Zero dependencies; runs on Node.js

## Benchmarks

Node v24.22.1, linux/x64, median of 3 — full report in
[docs/BENCHMARKS.md](docs/BENCHMARKS.md). Reproduce with `npm run bench`.

| Case | Interpreter | Bytecode VM | JIT tier | WASM |
|---|---|---|---|---|
| fib(20) recursion | 219.1 ms | 90.8 ms | 7.2 ms | 2.3 ms |
| loop sum 1..100000 | 202.7 ms | 113.6 ms | 22.6 ms | 3.7 ms |
| array push + sum 10000 | 90.0 ms | 93.8 ms | 5.0 ms | — |
| string concat 5000 | 18.6 ms | 4.4 ms | 7.6 ms | — |

## Documentation

- [Blueprint](docs/BLUEPRINT.md) — vision, architecture, security, roadmap
- [Language reference](docs/SPEC.md) — only what actually runs
- [Benchmarks](docs/BENCHMARKS.md) — honest numbers, both engines
- [Changelog](CHANGELOG.md) · [Security policy](SECURITY.md)
- [Playground](https://alzaki.alizain.indevs.in) — run Alzaki in the browser
- Real-life examples in `examples/`: shop bill, student grades, expense
  tracker, to-do list, word counter, password checker

## Author

**Ali Zain Khilji** — Developer from Burewala, Pakistan, working remotely
with clients worldwide.

- Portfolio: https://alizain.indevs.in
- GitHub: https://github.com/alizainkhilji
- WhatsApp: https://wa.me/923035559246

For websites, web applications or custom software, contact on WhatsApp.
Text and voice notes are both welcome.

## License

MIT — see [LICENSE](LICENSE).
