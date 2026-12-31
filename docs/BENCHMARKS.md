# Alzaki Benchmarks

Node v24.22.1, linux/x64, median of 3 runs, same machine and programs for
every engine. Reproduce with `npm run bench`.

| Case | Interpreter | Bytecode VM | JIT tier | WASM | Result |
|---|---|---|---|---|---|
| fib(20) recursion | 219.1 ms | 90.8 ms | 7.2 ms | 2.3 ms | 6765 |
| loop sum 1..100000 | 202.7 ms | 113.6 ms | 22.6 ms | 3.7 ms | 5000050000 |
| array push + sum 10000 | 90.0 ms | 93.8 ms | 5.0 ms | — (outside numeric subset) | 49995000 |
| string concat 5000 | 18.6 ms | 4.4 ms | 7.6 ms | — (outside numeric subset) | 5000 |

Honest notes:

- The JIT tier transpiles Alzaki to JavaScript at runtime and lets the
  host engine (V8) JIT-compile it; it is not Alzaki's own machine-code
  JIT. Features outside its subset fall back to the bytecode VM.
- The WASM and native targets compile the numeric subset only.
- Numbers move between runs and machines. Earlier baselines on this
  machine: Phase 1 interpreter fib(20) 671.6 ms; v0.7.0 VM fib(20)
  98.8 ms / loop 96.6 ms.
- No claim is made against Python, JavaScript or Rust. Their runtimes took
  years of optimization; Alzaki publishes its own numbers and improves them
  phase by phase.
