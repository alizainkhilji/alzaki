import { fail } from "./errors.js";
import { genericType } from "./types.js";

export const TYPE_NAMES = new Set([
  "Number", "String", "Bool", "Array", "Null", "Any", "Void", "Function",
  "Option", "Result", "Map", "Task", "Channel", "Module",
]);

// Recursive-descent parser. Every AST node carries line/column.
export class Parser {
  constructor(tokens) { this.tokens = tokens; this.pos = 0; }
  peek(n = 0) { return this.tokens[this.pos + n]; }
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
  node(kind, start, fields) { return { kind, line: start.line, column: start.column, ...fields }; }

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

  // Type: Name | Name<Type, ...>   (struct/enum/generic names allowed;
  // the checker validates that the name exists)
  parseType() {
    const t = this.expect("ident");
    if (this.match("<")) {
      const args = [this.parseType()];
      while (this.match(",")) args.push(this.parseType());
      this.expect(">");
      return genericType(t.value, args);
    }
    return t.value;
  }
  parseTypeAnnotation() {
    if (!this.match(":")) return null;
    return this.parseType();
  }
  parseTypeParams() {
    const params = [];
    if (!this.match("<")) return params;
    do { params.push(this.expect("ident").value); } while (this.match(","));
    this.expect(">");
    return params;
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
  parseFunctionRest(start, isAsync = false) {
    const typeParams = this.parseTypeParams();
    this.expect("(");
    const params = this.parseParams();
    this.expect(")");
    let returnType = null;
    if (this.match("->")) returnType = this.parseType();
    const body = this.parseBlock();
    return this.node("function", start, { params, returnType, body, typeParams, async: isAsync });
  }

  parseStatement() {
    const t = this.peek();
    let exported = false;
    if (t.type === "export") { this.next(); exported = true; }
    const stmt = this.parseStatementInner(exported ? this.peek() : t);
    if (exported) stmt.exported = true;
    return stmt;
  }

  parseStatementInner(t) {
    if (t.type === "permissions") {
      this.next();
      this.expect("{");
      const manifest = {};
      while (!this.at("}")) {
        const cap = this.expect("ident").value;
        this.expect(":");
        const levelTok = this.next();
        if (levelTok.type !== "ident") fail("A2006", "Permission level expected", levelTok);
        let scope = null;
        if (this.match("(")) {
          scope = this.expect("string").value;
          this.expect(")");
        }
        manifest[cap] = { level: levelTok.value, scope };
        this.match(";"); this.match(",");
      }
      this.expect("}");
      this.match(";");
      return this.node("permissions", t, { manifest });
    }
    if (t.type === "import") {
      this.next();
      if (this.at("string")) {
        const path = this.next().value;
        this.expect("as");
        const alias = this.expect("ident").value;
        this.expect(";");
        return this.node("import", t, { path, alias, names: null });
      }
      this.expect("{");
      const names = [];
      do {
        const name = this.expect("ident").value;
        let alias = name;
        if (this.match("as")) alias = this.expect("ident").value;
        names.push({ name, alias });
      } while (this.match(","));
      this.expect("}");
      this.expect("from");
      const path = this.expect("string").value;
      this.expect(";");
      return this.node("import", t, { path, alias: null, names });
    }
    if (t.type === "struct") {
      this.next();
      const name = this.expect("ident").value;
      const typeParams = this.parseTypeParams();
      this.expect("{");
      const fields = [];
      while (!this.at("}")) {
        const fname = this.expect("ident");
        const type = this.parseTypeAnnotation();
        fields.push({ name: fname.value, type, line: fname.line, column: fname.column });
        if (!this.match(",")) break;
        if (this.at("}")) break;
      }
      this.expect("}");
      this.match(";");
      return this.node("struct", t, { name, typeParams, fields });
    }
    if (t.type === "enum") {
      this.next();
      const name = this.expect("ident").value;
      const typeParams = this.parseTypeParams();
      this.expect("{");
      const variants = [];
      while (!this.at("}")) {
        const vname = this.expect("ident");
        const types = [];
        if (this.match("(")) {
          if (!this.at(")")) {
            do { types.push(this.parseType()); } while (this.match(","));
          }
          this.expect(")");
        }
        variants.push({ name: vname.value, types, line: vname.line, column: vname.column });
        if (!this.match(",")) break;
        if (this.at("}")) break;
      }
      this.expect("}");
      this.match(";");
      return this.node("enum", t, { name, typeParams, variants });
    }
    if (t.type === "let" || t.type === "const") {
      this.next();
      const nameTok = this.expect("ident");
      const type = this.parseTypeAnnotation();
      this.expect("=");
      const value = this.parseExpression();
      this.expect(";");
      return this.node("let", t, { name: nameTok.value, type, value, mutable: t.type === "let" });
    }
    const isAsyncFn = t.type === "async" && this.peek(1).type === "fn";
    if ((t.type === "fn" || isAsyncFn) &&
        this.peek(isAsyncFn ? 2 : 1)?.type === "ident") {
      if (isAsyncFn) this.next();
      this.next();
      const nameTok = this.expect("ident");
      const value = this.parseFunctionRest(t, isAsyncFn);
      return this.node("let", t, { name: nameTok.value, type: null, value, mutable: false });
    }
    if (t.type === "if") {
      this.next(); this.expect("(");
      const cond = this.parseExpression(); this.expect(")");
      const thenBranch = this.parseBlock();
      let elseBranch = null;
      if (this.match("else")) {
        elseBranch = this.at("if")
          ? this.node("block", t, { body: [this.parseStatement()] })
          : this.parseBlock();
      }
      return this.node("if", t, { cond, thenBranch, elseBranch });
    }
    if (t.type === "while") {
      this.next(); this.expect("(");
      const cond = this.parseExpression(); this.expect(")");
      return this.node("while", t, { cond, body: this.parseBlock() });
    }
    if (t.type === "for") {
      this.next();
      const varTok = this.expect("ident");
      this.expect("in");
      const iterable = this.parseExpression();
      const body = this.parseBlock();
      return this.node("for", t, { name: varTok.value, iterable, body });
    }
    if (t.type === "break" || t.type === "continue") {
      this.next(); this.expect(";");
      return this.node(t.type, t, {});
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
    if (t.type === "match") {
      const expr = this.parseMatch();
      this.match(";");
      return this.node("expr", t, { value: expr });
    }
    if (t.type === "{") return this.parseBlock();

    const expr = this.parseExpression();
    const compound = { "+=": "+", "-=": "-", "*=": "*", "/=": "/" };
    if (compound[this.peek().type]) {
      const op = compound[this.next().type];
      const value = this.parseExpression();
      this.expect(";");
      this.checkTarget(expr);
      return this.node("assign", expr, {
        target: expr,
        value: this.node("binary", expr, { op, left: expr, right: value }),
      });
    }
    if (this.match("=")) {
      const value = this.parseExpression();
      this.expect(";");
      this.checkTarget(expr);
      return this.node("assign", expr, { target: expr, value });
    }
    this.expect(";");
    return this.node("expr", expr, { value: expr });
  }
  checkTarget(expr) {
    if (!["variable", "index", "member"].includes(expr.kind)) {
      fail("A2004", "Invalid assignment target", expr,
        "Only a variable, array element or field can be assigned");
    }
  }

  parseMatch() {
    const start = this.expect("match");
    const subject = this.parseExpression();
    this.expect("{");
    const arms = [];
    while (!this.at("}")) {
      const pattern = this.parsePattern();
      this.expect("=>");
      let body;
      if (this.at("{")) body = this.parseBlock();
      else {
        const expr = this.parseExpression();
        body = this.node("block", expr, {
          body: [this.node("expr", expr, { value: expr })], expression: expr,
        });
      }
      arms.push({ pattern, body });
      this.match(","); this.match(";");
    }
    this.expect("}");
    return this.node("match", start, { subject, arms });
  }
  parsePattern() {
    const t = this.next();
    if (t.type === "number" || t.type === "string")
      return this.node("patternLiteral", t, { value: t.value });
    if (t.type === "true") return this.node("patternLiteral", t, { value: true });
    if (t.type === "false") return this.node("patternLiteral", t, { value: false });
    if (t.type === "null") return this.node("patternLiteral", t, { value: null });
    if (t.type === "-") {
      const n = this.expect("number");
      return this.node("patternLiteral", t, { value: -n.value });
    }
    if (t.type === "ident") {
      if (t.value === "_") return this.node("patternWildcard", t, {});
      // Enum.Variant(bindings) or Some(x) / Ok(x) / Err(e) / None
      let enumName = null, variant = t.value;
      if (this.match(".")) {
        enumName = t.value;
        variant = this.expect("ident").value;
      }
      if (this.match("(")) {
        const bindings = [];
        if (!this.at(")")) {
          do { bindings.push(this.parsePattern()); } while (this.match(","));
        }
        this.expect(")");
        return this.node("patternVariant", t, { enumName, variant, bindings });
      }
      if (enumName) return this.node("patternVariant", t, { enumName, variant, bindings: [] });
      if (["Some", "Ok", "Err", "None"].includes(variant))
        return this.node("patternVariant", t, { enumName: null, variant, bindings: [] });
      return this.node("patternBind", t, { name: variant });
    }
    fail("A2007", `Invalid pattern '${t.value ?? t.type}'`, t);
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
    if (this.at("await")) {
      const tok = this.next();
      return this.node("await", tok, { value: this.parseUnary() });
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
      } else if (this.at(".")) {
        const start = this.next();
        const name = this.expect("ident").value;
        expr = this.node("member", start, { object: expr, name });
      } else if (this.at("?")) {
        // Error propagation: expr? unwraps Ok/Some, returns Err/None early.
        const start = this.next();
        expr = this.node("propagate", start, { value: expr });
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
    if (t.type === "match") { this.pos--; return this.parseMatch(); }
    if (t.type === "async" && this.at("fn")) {
      this.next();
      return this.parseFunctionRest(t, true);
    }
    if (t.type === "ident") {
      // Struct literal: Point { x: 1, y: 2 }
      if (this.at("{") && /^[A-Z]/.test(t.value) &&
          this.peek(1).type === "ident" && this.peek(2).type === ":") {
        this.next();
        const fields = [];
        while (!this.at("}")) {
          const fname = this.expect("ident").value;
          this.expect(":");
          fields.push({ name: fname, value: this.parseExpression() });
          if (!this.match(",")) break;
          if (this.at("}")) break;
        }
        this.expect("}");
        return this.node("structLiteral", t, { name: t.value, fields });
      }
      return this.node("variable", t, { name: t.value });
    }
    if (t.type === "fn") return this.parseFunctionRest(t);
    if (t.type === "[") {
      const items = [];
      if (!this.at("]")) {
        do { items.push(this.parseExpression()); } while (this.match(","));
      }
      this.expect("]");
      return this.node("array", t, { items });
    }
    if (t.type === "{") {
      // Map literal: {"key": value, ...}
      const entries = [];
      while (!this.at("}")) {
        const key = this.expect("string").value;
        this.expect(":");
        entries.push({ key, value: this.parseExpression() });
        if (!this.match(",")) break;
        if (this.at("}")) break;
      }
      this.expect("}");
      return this.node("map", t, { entries });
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
