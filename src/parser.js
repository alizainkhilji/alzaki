export class Parser {
  constructor(tokens) { this.tokens = tokens; this.pos = 0; }
  peek() { return this.tokens[this.pos]; }
  next() { return this.tokens[this.pos++]; }
  expect(type) { const t = this.next();
    if (t.type !== type) throw new Error(`Expected '${type}' but found '${t.type}' at line ${t.line}`);
    return t; }
  match(type) { if (this.peek().type === type) { this.pos++; return true; } return false; }
  parseProgram() { const body = [];
    while (this.peek().type !== "eof") body.push(this.parseStatement());
    return { kind: "program", body }; }
  parseBlock() { this.expect("{"); const body = [];
    while (this.peek().type !== "}") body.push(this.parseStatement());
    this.expect("}"); return { kind: "block", body }; }
  parseStatement() {
    const t = this.peek();
    if (t.type === "let") { this.next(); const name = this.expect("ident").value;
      this.expect("="); const value = this.parseExpression(); this.expect(";");
      return { kind: "let", name, value }; }
    if (t.type === "if") { this.next(); this.expect("("); const cond = this.parseExpression(); this.expect(")");
      const thenBranch = this.parseBlock();
      const elseBranch = this.match("else") ? this.parseBlock() : null;
      return { kind: "if", cond, thenBranch, elseBranch }; }
    if (t.type === "while") { this.next(); this.expect("("); const cond = this.parseExpression(); this.expect(")");
      return { kind: "while", cond, body: this.parseBlock() }; }
    if (t.type === "return") { this.next();
      const value = this.peek().type === ";" ? null : this.parseExpression();
      this.expect(";"); return { kind: "return", value }; }
    if (t.type === "print") { this.next(); this.expect("("); const value = this.parseExpression();
      this.expect(")"); this.expect(";"); return { kind: "print", value }; }
    if (t.type === "{") return this.parseBlock();
    const expr = this.parseExpression();
    if (this.match("=")) { const value = this.parseExpression(); this.expect(";");
      if (expr.kind !== "variable" && expr.kind !== "index") throw new Error("Invalid assignment target");
      return { kind: "assign", target: expr, value }; }
    this.expect(";"); return { kind: "expr", value: expr };
  }
  parseExpression() { return this.parseOr(); }
  binary(nextFn, ops) { let left = nextFn.call(this);
    while (ops.includes(this.peek().type)) { const op = this.next().type;
      left = { kind: "binary", op, left, right: nextFn.call(this) }; }
    return left; }
  parseOr() { return this.binary(this.parseAnd, ["||"]); }
  parseAnd() { return this.binary(this.parseEquality, ["&&"]); }
  parseEquality() { return this.binary(this.parseComparison, ["==","!="]); }
  parseComparison() { return this.binary(this.parseTerm, ["<",">","<=",">="]); }
  parseTerm() { return this.binary(this.parseFactor, ["+","-"]); }
  parseFactor() { return this.binary(this.parseUnary, ["*","/","%"]); }
  parseUnary() {
    if (["-","!"].includes(this.peek().type)) { const op = this.next().type;
      return { kind: "unary", op, value: this.parseUnary() }; }
    return this.parseCall();
  }
  parseCall() { let expr = this.parsePrimary();
    while (true) {
      if (this.match("(")) { const args = [];
        if (this.peek().type !== ")") { do { args.push(this.parseExpression()); } while (this.match(",")); }
        this.expect(")"); expr = { kind: "call", callee: expr, args }; }
      else if (this.match("[")) { const index = this.parseExpression(); this.expect("]");
        expr = { kind: "index", object: expr, index }; }
      else break;
    }
    return expr; }
  parsePrimary() {
    const t = this.next();
    if (t.type === "number" || t.type === "string") return { kind: "literal", value: t.value };
    if (t.type === "true") return { kind: "literal", value: true };
    if (t.type === "false") return { kind: "literal", value: false };
    if (t.type === "null") return { kind: "literal", value: null };
    if (t.type === "ident") return { kind: "variable", name: t.value };
    if (t.type === "fn") { this.expect("("); const params = [];
      if (this.peek().type !== ")") { do { params.push(this.expect("ident").value); } while (this.match(",")); }
      this.expect(")"); return { kind: "function", params, body: this.parseBlock() }; }
    if (t.type === "[") { const items = [];
      if (this.peek().type !== "]") { do { items.push(this.parseExpression()); } while (this.match(",")); }
      this.expect("]"); return { kind: "array", items }; }
    if (t.type === "(") { const expr = this.parseExpression(); this.expect(")"); return expr; }
    throw new Error(`Unexpected token '${t.type}' at line ${t.line}`);
  }
}
export function parse(sourceTokens) { return new Parser(sourceTokens).parseProgram(); }
