# Alzaki Benchmarks

Node v24.22.1, linux/x64, median of 3 runs, same machine and programs for
both engines. Reproduce with `npm run bench`.

| Case | Interpreter | Bytecode VM | Speedup | Result |
|---|---|---|---|---|
| fib(20) recursion | 306.5 ms | 98.8 ms | 3.10x | 6765 |
| loop sum 1..100000 | 287.3 ms | 96.6 ms | 2.97x | 5000050000 |
| array push + sum 10000 | 101.1 ms | 105.6 ms | 0.96x | 49995000 |
| string concat 5000 | 16.3 ms | 9.9 ms | 1.65x | 5000 |

Honest notes:

- The VM is about 3x faster on recursion and loops. On the array case it is
  currently about even (builtin call overhead dominates); that is recorded,
  not hidden.
- Numbers move between runs and machines. The Phase 1 baseline recorded on
  this machine was fib(20) 671.6 ms / loop 329.0 ms / array 187.3 ms /
  string 96.7 ms (single run, tree-walking interpreter).
- No claim is made against Python, JavaScript or Rust. Their runtimes took
  years of optimization; Alzaki publishes its own numbers and improves them
  phase by phase.
