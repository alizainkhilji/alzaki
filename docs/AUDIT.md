# Phase 1 Code Audit

Audit of the original mini-language interpreter before the Alzaki Phase 1
upgrade, and what was done about each finding. All fixes are covered by the
test suite (`alzaki test`, 23 tests).

## Findings fixed in Phase 1

| # | Weakness found | Fix |
|---|---|---|
| 1 | Errors carried a line number only; no column, no code, no source excerpt | Structured `AlzakiError` with stable code, line, column, underline and hint (`src/errors.js`) |
| 2 | No type checking; wrong types exploded mid-run or coerced silently (`"a" - 1`, `true + 1`) | Static gradual type checker (`src/checker.js`) plus runtime annotation checks; mixed-type arithmetic is an error |
| 3 | Internal `__output` function was reachable from language code | Output lives in the runtime context, not the environment; unreachable from programs |
| 4 | Builtins could be overwritten (`len = 5`) | Builtins are const; reassignment is an error |
| 5 | Only a loop-iteration guard; recursion, total steps, output and memory were unbounded | Sandbox limits: steps, loop iterations, call depth, output lines, string and array size |
| 6 | No permission model at all | Secure-by-default capabilities: filesystem/network/system denied unless the host grants them; unimplemented capabilities are refused, never faked |
| 7 | Array indexing unchecked (`a[99]` silently `undefined`, `a[-1]` accepted) | Whole-number, bounds-checked indexing for reads and writes |
| 8 | Modulo by zero produced `NaN`; `num("abc")` produced `NaN` silently | Both are clear runtime errors |
| 9 | Lexer accepted `1.2.3` as a number and unknown string escapes | Invalid numbers and escapes are lexer errors with position |
| 10 | `return` outside a function leaked an internal signal | Type checker and runtime both report it as a proper error |
| 11 | Wrong argument count silently filled `null` | Arity is checked statically and at runtime |
| 12 | Undefined variables were only caught at runtime | Type checker catches undefined names, const assignment and bad conditions before execution |

## Known limitations (honest list)

- Tree-walking interpreter: correct, not fast. The bytecode VM is Phase 3.
- Type inference is gradual: unannotated parameters are `Any`. Generics,
  structs, enums and pattern matching are Phase 2.
- No modules, package manager, async, or networking implementation yet.
  Permission-gated builtins refuse rather than pretend.
- Benchmarks are single-machine baselines, not comparisons against other
  languages. See `benchmarks/bench.js`.
