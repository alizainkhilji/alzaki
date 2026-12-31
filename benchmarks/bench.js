// Alzaki benchmarks: tree-walking interpreter vs bytecode VM, same machine,
// same programs, median of 3 runs. Honest numbers — no claim against
// Python/JavaScript/Rust, whose runtimes took years to optimize.
import { run, runVM } from "../src/index.js";

const CASES = [
  ["fib(20) recursion", `
    fn fib(n: Number) -> Number {
      if (n < 2) { return n; }
      return fib(n - 1) + fib(n - 2);
    }
    print(fib(20));`],
  ["loop sum 1..100000", `
    let total = 0; let i = 1;
    while (i <= 100000) { total = total + i; i = i + 1; }
    print(total);`],
  ["array push + sum 10000", `
    let a = []; let i = 0;
    while (i < 10000) { push(a, i); i = i + 1; }
    let total = 0; let j = 0;
    while (j < len(a)) { total = total + a[j]; j = j + 1; }
    print(total);`],
  ["string concat 5000", `
    let s = ""; let i = 0;
    while (i < 5000) { s = s + "x"; i = i + 1; }
    print(len(s));`],
];

function median(fn, source) {
  const times = [];
  let result = null;
  for (let i = 0; i < 3; i++) {
    const outputs = [];
    const start = performance.now();
    fn(source, { output: v => outputs.push(v), limits: { maxSteps: 50_000_000 } });
    times.push(performance.now() - start);
    result = outputs.join(",");
  }
  times.sort((a, b) => a - b);
  return { ms: times[1], result };
}

console.log(`Alzaki benchmarks — Node ${process.version}, ${process.platform}/${process.arch}, median of 3`);
console.log(`${"case".padEnd(24)} ${"interpreter".padStart(12)} ${"bytecode VM".padStart(12)}  speedup  result`);
for (const [name, source] of CASES) {
  const interp = median(run, source);
  const vm = median(runVM, source);
  console.log(
    `${name.padEnd(24)} ${interp.ms.toFixed(1).padStart(9)} ms ${vm.ms.toFixed(1).padStart(9)} ms` +
    `  ${(interp.ms / vm.ms).toFixed(2)}x    ${vm.result}`);
}
