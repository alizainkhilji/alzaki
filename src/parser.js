import { fail } from "./errors.js";

export const TYPE_NAMES = new Set(["Number", "String", "Bool", "Array", "Null", "Any", "Void", "Function"]);

// Recursive-descent parser. One method per precedence level.
// Every AST node carries the line/column where it started.
export class Parser {
  constructor(tokens) { this.tokens = tokens; this.pos = 0; }
  peek() { return this.tokens[this.pos]; }
  next() { return this.tokens[this.pos++]; }
  at(type) { return this.peek().type === type; }
  match(type) { if (this.at(type)) { this.pos++; return true; } return false; }
  expect(type) {
    const t = this.next();
    if (t.type !== type) {
      const found = t.type === "eof" ? "end of file" : `'${t.value ?? t.type}'`;
      fail("A2001", `Expected '${type}' but found ${found}`, t);
    }
    return t;
  }
  node(kind, start, fields) {
    return { kind, line: start.line, column: start.column, ...fields };
  }

  parseProgram() {
    const start = this.peek();
    const body = [];
    while (!this.at("eof")) body.push(this.parseStatement());
    return this.node("program", start, { body });
  }
  parseBlock() {
    const start = this.expect("{");
    const body = [];
    while (!this.at("}")) {
      if (this.at("eof")) fail("A2002", "Unterminated block", start, "Close the block with }");
      body.push(this.parseStatement());
    }
    this.expect("}");
    return this.node("block", start, { body });
  }

  // Optional `: Type` annotation. Returns the type name or null.
  parseTypeAnnotation() {
    if (!this.match(":")) return null;
    const t = this.expect("ident");
    if (!TYPE_NAMES.has(t.value)) {
      fail("A2003", `Unknown type '${t.value}'`, t,
        `Known types: ${[...TYPE_NAMES].join(", ")}`);
    }
    return t.value;
  }
  parseParams() {
    const params = [];
    if (!this.at(")")) {
      do {
        const nameTok = this.expect("ident");
        const type = this.parseTypeAnnotation();
        params.push({ name: nameTok.value, type, line: nameTok.line, column: nameTok.column });
      } while (this.match(","));
    }
    return params;
  }
  parseFunctionRest(start) {
    this.expect("(");
    const params = this.parseParams();
    this.expect(")");
    let returnType = null;
    if (this.match("->")) {
      const t = this.expect("ident");
      if (!TYPE_NAMES.has(t.value)) fail("A2003", `Unknown type '${t.value}'`, t);
      returnType = t.value;
    }
    const body = this.parseBlock();
    return this.node("function", start, { params, returnType, body });
  }

  parseStatement() {
    const t = this.peek();

    if (t.type === "let" || t.type === "const") {
      this.next();
      const nameTok = this.expect("ident");
      const type = this.parseTypeAnnotation();
      this.expect("=");
      const value = this.parseExpression();
      this.expect(";");
      return this.node("let", t, {
        name: nameTok.value, type, value,
        mutable: t.type === "let",
      });
    }
    // Named function declaration: fn add(a: Number) -> Number { ... }
    if (t.type === "fn" && this.tokens[this.pos + 1]?.type === "ident") {
      this.next();
      const nameTok = this.expect("ident");
      const value = this.parseFunctionRest(t);
      return this.node("let", t, { name: nameTok.value, type: null, value, mutable: false });
    }
    if (t.type === "if") {
      this.next(); this.expect("(");
      const cond = this.parseExpression(); this.expect(")");
      const thenBranch = this.parseBlock();
      const elseBranch = this.match("else") ? this.parseBlock() : null;
      return this.node("if", t, { cond, thenBranch, elseBranch });
    }
    if (t.type === "while") {
      this.next(); this.expect("(");
      const cond = this.parseExpression(); this.expect(")");
      return this.node("while", t, { cond, body: this.parseBlock() });
    }
    if (t.type === "return") {
      this.next();
      const value = this.at(";") ? null : this.parseExpression();
      this.expect(";");
      return this.node("return", t, { value });
    }
    if (t.type === "print") {
      this.next(); this.expect("(");
      const value = this.parseExpression();
      this.expect(")"); this.expect(";");
      return this.node("print", t, { value });
    }
    if (t.type === "{") return this.parseBlock();

    const expr = this.parseExpression();
    if (this.match("=")) {
      const value = this.parseExpression();
      this.expect(";");
      if (expr.kind !== "variable" && expr.kind !== "index") {
        fail("A2004", "Invalid assignment target", expr,
          "Only a variable or an array element can be assigned");
      }
      return this.node("assign", expr, { target: expr, value });
    }
    this.expect(";");
    return this.node("expr", expr, { value: expr });
  }

  parseExpression() { return this.parseOr(); }
  binary(nextFn, ops) {
    let left = nextFn.call(this);
    while (ops.includes(this.peek().type)) {
      const opTok = this.next();
      const right = nextFn.call(this);
      left = this.node("binary", opTok, { op: opTok.type, left, right });
    }
    return left;
  }
  parseOr() { return this.binary(this.parseAnd, ["||"]); }
  parseAnd() { return this.binary(this.parseEquality, ["&&"]); }
  parseEquality() { return this.binary(this.parseComparison, ["==", "!="]); }
  parseComparison() { return this.binary(this.parseTerm, ["<", ">", "<=", ">="]); }
  parseTerm() { return this.binary(this.parseFactor, ["+", "-"]); }
  parseFactor() { return this.binary(this.parseUnary, ["*", "/", "%"]); }
  parseUnary() {
    if (["-", "!"].includes(this.peek().type)) {
      const opTok = this.next();
      return this.node("unary", opTok, { op: opTok.type, value: this.parseUnary() });
    }
    return this.parseCall();
  }
  parseCall() {
    let expr = this.parsePrimary();
    while (true) {
      if (this.at("(")) {
        const start = this.next();
        const args = [];
        if (!this.at(")")) {
          do { args.push(this.parseExpression()); } while (this.match(","));
        }
        this.expect(")");
        expr = this.node("call", start, { callee: expr, args });
      } else if (this.at("[")) {
        const start = this.next();
        const index = this.parseExpression();
        this.expect("]");
        expr = this.node("index", start, { object: expr, index });
      } else break;
    }
    return expr;
  }
  parsePrimary() {
    const t = this.next();
    if (t.type === "number" || t.type === "string") return this.node("literal", t, { value: t.value });
    if (t.type === "true") return this.node("literal", t, { value: true });
    if (t.type === "false") return this.node("literal", t, { value: false });
    if (t.type === "null") return this.node("literal", t, { value: null });
    if (t.type === "ident") return this.node("variable", t, { name: t.value });
    if (t.type === "fn") return this.parseFunctionRest(t);
    if (t.type === "[") {
      const items = [];
      if (!this.at("]")) {
        do { items.push(this.parseExpression()); } while (this.match(","));
      }
      this.expect("]");
      return this.node("array", t, { items });
    }
    if (t.type === "(") {
      const expr = this.parseExpression();
      this.expect(")");
      return expr;
    }
    const found = t.type === "eof" ? "end of file" : `'${t.value ?? t.type}'`;
    fail("A2005", `Unexpected ${found}`, t);
  }
}
export function parse(sourceTokens) { return new Parser(sourceTokens).parseProgram(); }
