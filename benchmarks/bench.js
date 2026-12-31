// Alzaki Phase 1 benchmarks. Honest numbers on this machine, this Node.
// A tree-walking interpreter is not expected to beat Python/JS/Rust yet —
// the bytecode VM (Phase 3) is where speed work happens. These numbers are
// the baseline every later phase must improve on.
import { run } from "../src/index.js";

const CASES = [
  ["fib(20) recursion", `
    fn fib(n: Number) -> Number {
      if (n < 2) { return n; }
      return fib(n - 1) + fib(n - 2);
    }
    print(fib(20));
  `],
  ["loop sum 1..100000", `
    let total = 0;
    let i = 1;
    while (i <= 100000) { total = total + i; i = i + 1; }
    print(total);
  `],
  ["array push + sum 10000", `
    let a = [];
    let i = 0;
    while (i < 10000) { push(a, i); i = i + 1; }
    let total = 0;
    let j = 0;
    while (j < len(a)) { total = total + a[j]; j = j + 1; }
    print(total);
  `],
  ["string concat 5000", `
    let s = "";
    let i = 0;
    while (i < 5000) { s = s + "x"; i = i + 1; }
    print(len(s));
  `],
];

console.log(`Alzaki benchmarks — Node ${process.version}, ${process.platform}/${process.arch}`);
for (const [name, source] of CASES) {
  const outputs = [];
  const start = performance.now();
  run(source, { output: v => outputs.push(v), limits: { maxSteps: 50_000_000 } });
  const ms = performance.now() - start;
  console.log(`${name.padEnd(24)} ${ms.toFixed(1).padStart(8)} ms   result=${outputs.join(",")}`);
}
