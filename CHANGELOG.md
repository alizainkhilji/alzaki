# Changelog

## 0.9.0 — Expansion

- **Bigger standard library:** strings (`repeat padStart padEnd substring
  charAt indexOf capitalize titleCase lines words isBlank
  countOccurrences replaceFirst trimStart trimEnd`), arrays (`sum avg
  first last slice concat unique flatten zip enumerate count find any all
  take drop chunk sortBy groupBy`), math (`clamp sign trunc ln log10 exp
  sin cos tan pi tau euler gcd lcm isEven isOdd factorial percent
  seededRandom`), maps (`entries merge getOr removeKey`), JSON
  (`jsonPretty jsonGet`). Type checker signatures included; optional
  trailing arguments are now checked properly.
- **File helpers behind permission:** `fileExists`, `appendFile`,
  `deleteFile` join `readFile`/`writeFile`/`listDir` — denied by default,
  scoped to granted folders, symlink escape blocked, `Result` returns.
- **Real-life examples:** shop bill, student grades, expense tracker,
  to-do list, word counter, password checker — all run in tests.
- **VS Code extension** (`editors/vscode`): TextMate highlighting,
  language configuration, snippets, run/check commands and an LSP client
  for live diagnostics, hover and completion. Source install for now,
  not on the Marketplace yet.
- **Browser playground** (https://alzaki.alizain.indevs.in): the real
  interpreter bundled for the browser (`scripts/build-playground.mjs`),
  examples, run and type-check. No file, network, system or thread
  permission is granted there — secure by default, proven in tests.
- 67 tests.

## 0.8.0 — Completion

- **JIT tier** (`alzaki run --jit`, `JitTier` adaptive): runtime
  transpilation to JavaScript compiled by the host engine's JIT, exact
  interpreter semantics, automatic VM fallback outside the subset.
- **WebAssembly target** (`alzaki build --wasm`, `alzaki run --wasm`):
  real WASM binary for the numeric subset, validated and executed in tests.
- **Native target** (`alzaki build --native`): Alzaki -> C -> machine code
  via the system C compiler for the numeric subset.
- **Parallel OS threads** (`threadRun`, `alzaki parallel`, `runParallel`):
  worker_threads, secure-by-default per thread, no shared mutable state.
- **Hosted package registry** (`alzaki registry serve`,
  `publish/add --registry URL`): token-authenticated publish, immutable
  versions, integrity verified on publish and install.
- **Debugger** (`alzaki debug --break=<line>`): breakpoints, stepping,
  locals inspection, quit.
- **Formatter preserves comments** (standalone, trailing, block), still
  idempotent.
- **HTTP without curl**: Node built-in http/https, redirects re-checked
  against granted hosts, bounded size/time.
- CI workflow (`.github/workflows/test.yml`) for Linux/Windows/macOS.
- 57 tests; benchmarks now cover interpreter, VM, JIT and WASM.

## 0.7.0 — Phases 2-7

- **Phase 2, advanced language:** structs (including generic structs),
  enums, pattern matching, modules with import/export, `Option`/`Result`
  with `?` propagation, generics with call-site inference, `for` loops,
  break/continue, compound assignment, map literals.
- **Phase 3, compiler engine:** bytecode compiler with constant folding and
  dead-branch elimination, stack VM with slotted locals, `alzaki dis`
  disassembler, `alzaki run --vm`. VM output is tested identical to the
  interpreter; benchmarks in docs/BENCHMARKS.md.
- **Phase 4, security engine:** scoped permissions actually enforced —
  file access only inside granted folders (symlink escape blocked), network
  only to granted hosts, system only exact granted commands, source
  permission manifests requiring host approval, package integrity
  (SHA-256) and Ed25519 signatures, `alzaki audit` capability scanner.
- **Phase 5, runtime + stdlib:** async/await and cooperative tasks,
  channels, JSON, date/time, regex, logging, assertions, collections
  (map/filter/reduce/sort), HTTP GET behind network permission.
- **Phase 6, ecosystem:** formatter (`alzaki fmt`), linter (`alzaki lint`),
  package manager (`init`/`add`/`install`/`publish`/`verify`, local
  registry, `alzaki.lock`), LSP server (`alzaki lsp`) with diagnostics,
  hover and completion.
- **Phase 7, production hardening:** seeded fuzz tests (500 mutated
  programs, only structured Alzaki errors), stress tests, CI matrix for
  Linux/Windows/macOS, SECURITY.md, this changelog.

Honest limitations are listed in docs/BLUEPRINT.md ("What is not done yet").

## 0.1.0 — Phase 1

Lexer, parser, AST, gradual static type checker, secure-by-default runtime
with denied-by-default permissions and resource limits, CLI
(run/check/test/repl), 23 tests, baseline benchmarks.
