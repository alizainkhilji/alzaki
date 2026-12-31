# Alzaki Language Reference (Phase 1, v0.1.0)

This reference describes only what actually runs today. Planned features
live in [BLUEPRINT.md](BLUEPRINT.md) and are not claimed here.

## Values and types

| Type | Examples |
|---|---|
| `Number` | `42`, `3.14` |
| `String` | `"hello"`, escapes `\n \t \r \" \\` |
| `Bool` | `true`, `false` |
| `Null` | `null` |
| `Array` | `[1, 2, 3]`, indexed from 0, bounds-checked |
| `Function` | `fn(x) { return x * 2; }` |
| `Any` | gradual-typing escape hatch for unannotated code |
| `Void` | return annotation for functions that return nothing useful |

## Variables

```alzaki
let count = 0;              // mutable, type inferred
let name: String = "Ali";   // annotated, checked before running
const limit: Number = 100;  // immutable; reassignment is an error
count = count + 1;
```

Assigning a value of the wrong type to a typed or inferred variable is a
type error caught by `alzaki check`, before the program runs.

## Functions

```alzaki
fn calculate(a: Number, b: Number) -> Number {
  return a + b;
}
print(calculate(20, 30));   // 50

let square = fn(n: Number) -> Number { return n * n; };  // closures work
```

Functions are first-class, capture their defining scope, and may recurse.
Wrong argument count or types are type errors. Unannotated parameters are
`Any` and stay dynamic.

## Control flow

```alzaki
if (count > 10) { print("big"); } else { print("small"); }

let i = 0;
while (i < 5) { print(i); i = i + 1; }
```

Conditions must be `Bool` when their type is known. Blocks create scopes.

## Operators

`+ - * / %`, comparisons `< > <= >=`, equality `== !=`, logic `&& ||`,
unary `- !`, with standard precedence. There is no silent coercion:
`+` combines two Numbers or two Strings; anything else is an error.
Division and modulo by zero are errors, never `Infinity`/`NaN`.

## Arrays

```alzaki
let a = [1, 2];
push(a, 3);
print(len(a));   // 3
print(a[2]);     // 3
a[0] = 9;
```

Indexes must be whole numbers inside the bounds; use `push` to append.

## Builtins

`len`, `push`, `str`, `num`, `abs`, `floor`, `ceil`, `sqrt`, `min`, `max`,
`type` (returns `"Number"`, `"String"`, `"Bool"`, `"Array"`, `"Null"` or
`"Function"`). Builtins cannot be overwritten.

Capability builtins exist but are **denied by default**:
`readFile`, `writeFile` (filesystem), `fetch` (network), `exec` (system).
The host must grant the permission explicitly; see the blueprint.

## Comments

`// line comments` and `/* block comments */`.

## Errors

Every error is structured with a stable code, line and column:

```text
examples/typed.alz:3:18  error[A3001]: Type mismatch in argument 1: expected Number, got String
  print(calculate("20", 30));
                   ^
```

Error code ranges: `A1xxx` lexer, `A2xxx` parser, `A3xxx` type checker,
`A4xxx` runtime, `A5xxx` resource limits, `A6xxx` permissions.

## CLI

```bash
alzaki run <file.alz> [--max-steps N] [--max-depth N]
alzaki check <file.alz>   # type-check only
alzaki test               # language test suite
alzaki repl               # interactive shell
alzaki --help
alzaki --version
```
