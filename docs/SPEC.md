# Alzaki Language Reference (v0.7.0)

This reference describes only what actually runs today, proven by the test
suite (`npm test`, 48 tests). Planned work lives in
[BLUEPRINT.md](BLUEPRINT.md) under "What is not done yet".

## Values and types

| Type | Examples |
|---|---|
| `Number` | `42`, `3.14` |
| `String` | `"hello"`, escapes `\n \t \r \" \\` |
| `Bool` | `true`, `false` |
| `Null` | `null` |
| `Array<T>` | `[1, 2, 3]`, 0-indexed, bounds-checked |
| `Map` | `{"name": "Ali"}` — `map["name"]` returns `Option` |
| `Option<T>` | `Some(7)`, `None` |
| `Result<T, E>` | `Ok(5)`, `Err("failed")` |
| `Function` | `fn(x) { return x * 2; }` |
| `Task<T>` | returned by async functions and `spawn` |
| `Channel` | `channel()` |
| Struct / enum names | declared with `struct` / `enum` |
| `Any` | gradual-typing escape hatch for unannotated code |

## Variables and functions

```alzaki
let count = 0;              // mutable, type inferred
let name: String = "Ali";   // annotated, checked before running
const limit: Number = 100;  // immutable
count += 1;                 // compound assignment

fn calculate(a: Number, b: Number) -> Number { return a + b; }
fn id<T>(value: T) -> T { return value; }   // generics, inferred at calls
```

Wrong types, undefined names, const reassignment and bad calls are caught
by `alzaki check` before the program runs, with exact line/column.

## Structs, enums, pattern matching

```alzaki
struct Point { x: Number, y: Number }
struct Box<T> { value: T }
enum Shape { Circle(Number), Rect(Number, Number), Empty }

fn area(s: Shape) -> Number {
  return match s {
    Shape.Circle(r) => 3 * r * r,
    Shape.Rect(w, h) => w * h,
    Shape.Empty => 0
  };
}
let p = Point { x: 3, y: 4 };
print(p.x + p.y);
```

Match also works on literals, `Some`/`None`, `Ok`/`Err`, bindings and `_`.
A match with no matching arm is a runtime error, never a silent null.

## Option, Result, error propagation

```alzaki
fn div(a: Number, b: Number) -> Result<Number, String> {
  if (b == 0) { return Err("division by zero"); }
  return Ok(a / b);
}
fn compute() -> Result<Number, String> {
  let x = div(10, 2)?;   // ? unwraps Ok, returns Err early
  return Ok(x + 1);
}
print(unwrapOr(None, 99));
```

## Control flow

`if`/`else` (including `else if`), `while`, `for x in iterable`
(arrays, strings, maps, `range(...)`), `break`, `continue`, blocks as
scopes. Conditions must be `Bool` when their type is known.

## Operators

`+ - * / %`, comparisons, equality (deep for arrays/structs/enums/maps),
logic `&& ||`, unary `- !`, member access `a.b`, index `a[i]`, propagate
`expr?`, `await expr`. No silent coercion; division by zero is an error.

## Modules

```alzaki
// mathlib.alz
export fn double(n: Number) -> Number { return n * 2; }

// main.alz
import "mathlib.alz" as math;
import { double } from "mathlib.alz";
print(math.double(21));
```

Only exported names are visible. Circular imports are refused. Installed
packages resolve from `alzaki_modules/<name>/main.alz`.

## Async, tasks, channels

```alzaki
async fn work(n: Number) -> Number { return n * 3; }
print(await work(7));

let ch = channel();
let producer = spawn(fn() { send(ch, "salaam"); return 0; });
print(await producer);
print(recv(ch));   // Some(salaam)
```

Tasks are **cooperative**: they run when awaited (unawaited spawned tasks
are drained at program end). For real parallelism, `threadRun(source)`
runs Alzaki source in a separate OS thread (secure by default, no shared
mutable state) and returns its printed output; `alzaki parallel a.alz b.alz`
runs whole programs in parallel threads.

## Permissions (secure by default)

```alzaki
permissions {
  filesystem: read("./data");
  network: none;
  system: none;
}
print(unwrap(readFile("data/note.txt")));
```

The manifest declares needs; the host must approve
(`alzaki run file.alz --approve-manifest`) or grant scoped permissions
(`--allow-read=<dir>`, `--allow-write=<dir>`, `--allow-net=<host>`,
`--allow-command=<name>`). Without a grant, capability calls are refused.
`readFile`/`writeFile`/`appendFile`/`deleteFile`/`fileExists`/`listDir`/`httpGet`/`exec` return `Result`.

Resource limits bound steps, loop iterations, call depth, output lines,
string and array sizes.

## Standard library

Collections: `len push pop range map filter reduce sort reverse join split
contains keys values has sum avg first last slice concat unique flatten zip
enumerate count find any all take drop chunk sortBy groupBy`.
Strings: `upper lower trim trimStart trimEnd startsWith endsWith replace
replaceFirst repeat padStart padEnd substring charAt indexOf capitalize
titleCase lines words isBlank countOccurrences str num`.
Math: `abs floor ceil round sqrt pow min max clamp sign trunc ln log10 exp
sin cos tan pi tau euler gcd lcm isEven isOdd factorial percent
seededRandom`. Maps: `entries merge getOr removeKey` (map index access
returns `Option`). Option/Result: `Some Ok Err unwrap unwrapOr isSome
isNone isOk isErr`. JSON: `jsonParse jsonStringify jsonPretty jsonGet`.
Date: `now dateParts formatDate`. Regex: `regexTest regexReplace
regexFind`. Testing: `assert assertEqual log`. Tasks/threads: `spawn
channel send recv sleep threadRun`. Capability-gated (denied by default,
scoped grant required): `readFile writeFile appendFile deleteFile
fileExists listDir fetch httpGet exec env`.

## Engines

Engines, same semantics, tested for identical output:

- Tree-walking interpreter (default)
- Bytecode VM: `alzaki run file.alz --vm`, disassembly via `alzaki dis`
- JIT tier: `alzaki run file.alz --jit` (runtime JS compilation via the
  host engine's JIT; VM fallback outside its subset)
- WebAssembly (numeric subset): `alzaki run file.alz --wasm`,
  `alzaki build file.alz --wasm -o out.wasm`
- Native (numeric subset, via C compiler):
  `alzaki build file.alz --native -o program`

## CLI

```bash
alzaki run <file.alz> [--vm|--jit|--wasm] [--allow-read=<dir>] [--allow-net=<host>]
                      [--allow-command=<name>] [--approve-manifest]
alzaki check <file.alz>     # type-check only
alzaki dis <file.alz>       # bytecode disassembly
alzaki fmt <file.alz> [--write]
alzaki lint <file.alz>
alzaki audit <file.alz>     # security / capability scan
alzaki test [file.alz]
alzaki repl
alzaki init [name]
alzaki add <package|folder>
alzaki install
alzaki publish [--registry URL]   # local or hosted registry
alzaki add <name> --registry URL  # add from hosted registry
alzaki registry serve [--port N]  # hosted registry server
alzaki build <file.alz> --wasm|--native [-o out]
alzaki debug <file.alz> --break=<line>[,<line>]
alzaki parallel <file.alz>...     # parallel OS threads
alzaki verify               # integrity check against alzaki.lock
alzaki lsp                  # language server over stdio
```

## Errors

Structured, stable codes, line and column, source underline, hint:
`A1xxx` lexer, `A2xxx` parser, `A3xxx` type checker, `A4xxx` runtime,
`A5xxx` resource limits, `A6xxx` permissions, `A7xxx` bytecode,
`A8xxx` packages, `A9xxx` WASM/native targets.
