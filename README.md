# Mini Language Interpreter

A complete programming language built from scratch in dependency-free JavaScript: **lexer → recursive-descent parser → AST → tree-walking interpreter**, with a REPL and file runner.

## Language features

- Numbers, strings, booleans, `null`, arrays with indexing and assignment
- `let` variables with lexical scoping, assignment, block scope
- `if / else`, `while` loops (with a runaway-loop guard)
- First-class functions with **closures and recursion**
- Operators with correct precedence: `+ - * / %`, comparisons, `&&`, `||`, unary `-` / `!`
- Builtins: `len`, `push`, `str`, `num`, `abs`, `floor`, `ceil`, `sqrt`, `min`, `max`, `type`
- Line-numbered lexer/parser errors; division by zero is a real error, not `Infinity`

## Quick start

```bash
npm test          # test suite (Node built-in test runner)
npm run demo      # run examples/fib.mini
npm start         # interactive REPL
node src/repl.js examples/fib.mini
```

## Example

```text
let fib = fn(n) {
  if (n < 2) { return n; }
  return fib(n - 1) + fib(n - 2);
};
print(fib(15));   // 610
```

## Architecture

| File | Role |
|---|---|
| `src/lexer.js` | Source text → tokens, with line tracking and comments |
| `src/parser.js` | Tokens → AST via recursive descent, one method per precedence level |
| `src/interpreter.js` | Tree-walking evaluator, environments as a scope chain, closures capture their defining environment |
| `src/repl.js` | Interactive REPL and script file runner |

## Author

**Ali Zain** — Developer from Burewala, Pakistan

- Portfolio: https://alizain.indevs.in
- WhatsApp: https://wa.me/923035559246

For websites, web applications or custom software, contact on WhatsApp. Text and voice notes are both welcome.

## License

MIT — see [LICENSE](LICENSE).
