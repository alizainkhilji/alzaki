import test from "node:test"; import assert from "node:assert/strict";
import { run, tokenize } from "../src/index.js";
function capture(source) { const out = []; run(source, v => out.push(v)); return out; }
test("arithmetic respects precedence", () => {
  assert.deepEqual(capture("print(2 + 3 * 4); print((2 + 3) * 4);"), ["14", "20"]);
});
test("variables, if/else and while loops", () => {
  const out = capture("let x = 0; let i = 1; while (i <= 5) { x = x + i; i = i + 1; } if (x == 15) { print(\"ok\"); } else { print(\"bad\"); }");
  assert.deepEqual(out, ["ok"]);
});
test("recursion and closures", () => {
  const out = capture("let fact = fn(n) { if (n <= 1) { return 1; } return n * fact(n - 1); }; print(fact(6));");
  assert.deepEqual(out, ["720"]);
});
test("arrays and builtins", () => {
  assert.deepEqual(capture("let a = [1,2]; push(a, 3); print(len(a)); print(a[2]);"), ["3", "3"]);
});
test("lexer reports line and column on errors", () => {
  try {
    tokenize("let x = @;");
    assert.fail("expected a lexer error");
  } catch (e) {
    assert.equal(e.line, 1);
    assert.equal(e.column, 9);
    assert.match(e.format("let x = @;", "t.alz"), /t\.alz:1:9/);
  }
});
test("division by zero is an error, not Infinity", () => {
  assert.throws(() => run("print(1 / 0);", () => {}), /Division by zero/);
});
