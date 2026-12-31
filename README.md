# Alzaki

**A smart, secure, AI-ready programming language.**
Named from **Al**i **Za**in **Khi**lji.

Alzaki is readable, checks types before it runs, and is **secure by
default**: a program gets no filesystem, network or system access unless
the host grants a scoped permission. Every claim here is proven by the
test suite (48 tests) and published benchmarks.

> Honest scope: Alzaki does not claim to be ahead of Python, JavaScript or
> Rust — those took years. What is not done yet (JIT, WASM, parallel
> threads, hosted registry, debugger) is listed plainly in the
> [blueprint](docs/BLUEPRINT.md#what-is-not-done-yet-honest-list).

## Quick start

```bash
alzaki run examples/shapes.alz    # structs, enums, pattern matching
alzaki run examples/fib.alz --vm  # bytecode VM engine
alzaki check examples/typed.alz   # type-check only
alzaki test                       # 48 tests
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

## What is included (v0.7.0, Phases 1-7)

- **Language:** structs, enums, pattern matching, generics with inference,
  modules, `Option`/`Result` with `?`, gradual static type checker
- **Compiler:** bytecode compiler (constant folding, dead branches) and
  stack VM, tested for output identical to the interpreter
- **Security:** scoped permissions enforced, permission manifests, verified
  packages, `alzaki audit` capability scanner
- **Runtime:** async/await cooperative tasks, channels, standard library
  (JSON, date/time, regex, collections, HTTP behind permission)
- **Ecosystem:** formatter, linter, package manager with local registry and
  lockfile, LSP server (diagnostics, hover, completion)
- **Hardening:** seeded fuzz tests, stress tests, CI on
  Linux/Windows/macOS, changelog and security policy
- Zero dependencies; runs on Node.js

## Benchmarks

Node v24.22.1, linux/x64, median of 3 — full report in
[docs/BENCHMARKS.md](docs/BENCHMARKS.md). Reproduce with `npm run bench`.

| Case | Interpreter | Bytecode VM | Speedup |
|---|---|---|---|
| fib(20) recursion | 306.5 ms | 98.8 ms | 3.10x |
| loop sum 1..100000 | 287.3 ms | 96.6 ms | 2.97x |
| array push + sum 10000 | 101.1 ms | 105.6 ms | 0.96x |
| string concat 5000 | 16.3 ms | 9.9 ms | 1.65x |

## Documentation

- [Blueprint](docs/BLUEPRINT.md) — vision, architecture, security, roadmap
- [Language reference](docs/SPEC.md) — only what actually runs
- [Benchmarks](docs/BENCHMARKS.md) — honest numbers, both engines
- [Changelog](CHANGELOG.md) · [Security policy](SECURITY.md)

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
