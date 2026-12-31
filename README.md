# Alzaki

**A smart, secure, AI-ready programming language.**
Named from **Al**i **Za**in **Khi**lji.

Alzaki is built phase by phase, with every claim proven by tests and
benchmarks. Phase 1 (v0.1.0) is a complete foundation: lexer, parser, AST,
a **static type checker** that catches mistakes before the program runs, and
a **secure-by-default runtime** — no filesystem, network or system access
unless the host explicitly grants it, with resource limits that stop
runaway programs cleanly.

> Honest scope: Alzaki does not claim to be ahead of Python, JavaScript or
> Rust. Those languages took years. The roadmap in
> [docs/BLUEPRINT.md](docs/BLUEPRINT.md) shows exactly what is done, what is
> next, and what is only planned.

## Quick start

```bash
alzaki run examples/fib.alz      # run a program
alzaki check examples/typed.alz  # type-check only
alzaki test                      # 23 tests
alzaki repl                      # interactive shell
npm run bench                    # benchmarks
```

## Example

```alzaki
fn calculate(a: Number, b: Number) -> Number {
  return a + b;
}

const result: Number = calculate(20, 30);
print(result);   // 50
```

Pass a String where a Number is required and Alzaki stops you **before**
running, pointing at the exact character:

```text
typed.alz:3:18  error[A3001]: Type mismatch in argument 1: expected Number, got String
  print(calculate("20", 30));
                   ^
```

## Security by default

```alzaki
print(readFile("secret.txt"));  // refused: Permission denied (filesystem)
while (true) { }                // stopped by loop/step limits, never hangs
```

Programs receive no filesystem, network or system capability unless the
host grants it, and step, loop, call-depth, output, string and array limits
bound every run. See the security model in the
[blueprint](docs/BLUEPRINT.md#security-model).

## What Phase 1 includes

- Lexer and recursive-descent parser; every token and AST node carries
  line and column for precise diagnostics
- Gradual static type checker: annotations, inference, const enforcement,
  undefined-name and arity checks, Bool conditions
- Secure sandboxed runtime with capability permissions and resource limits
- Closures, recursion, arrays with bounds checking, no silent coercion
- CLI: `alzaki run`, `alzaki check`, `alzaki test`, `alzaki repl`
- Structured errors with stable codes (`A1xxx` lexer … `A6xxx` permissions)
- Zero dependencies; runs on Node.js

## Benchmarks (baseline, honest numbers)

Node v24.22.1, linux/x64, tree-walking interpreter — the bytecode VM in
Phase 3 is where speed work happens. Reproduce with `npm run bench`.

| Case | Time | Result |
|---|---|---|
| fib(20) recursion | 671.6 ms | 6765 |
| loop sum 1..100000 | 329.0 ms | 5000050000 |
| array push + sum 10000 | 187.3 ms | 49995000 |
| string concat 5000 | 96.7 ms | 5000 |

## Documentation

- [Blueprint](docs/BLUEPRINT.md) — vision, architecture, security model, roadmap
- [Language reference](docs/SPEC.md) — only what actually runs today
- [Phase 1 audit](docs/AUDIT.md) — weaknesses found, fixes, honest limitations

## Roadmap

Phase 2: generics, structs, enums, pattern matching, modules.
Phase 3: IR, bytecode VM, optimizer. Phase 4: permission manifests and
verified packages. Then async/concurrency, package manager, LSP, and a
production release with fuzzing and cross-platform builds.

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
