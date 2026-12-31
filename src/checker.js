import { fail } from "./errors.js";
import { ANY, fnType, isAssignable, typeName } from "./types.js";

// Phase 1 static type checker.
//
// Gradual typing: annotated declarations, parameters and returns are checked
// strictly before the program runs; unannotated code infers what it can and
// falls back to Any where it cannot. A wrong type is caught here, with the
// exact line/column, instead of exploding halfway through execution.

export const BUILTIN_SIGNATURES = {
  len:   { params: [ANY], returns: "Number" },
  push:  { params: ["Array", ANY], returns: "Array" },
  str:   { params: [ANY], returns: "String" },
  num:   { params: [ANY], returns: "Number" },
  abs:   { params: ["Number"], returns: "Number" },
  floor: { params: ["Number"], returns: "Number" },
  ceil:  { params: ["Number"], returns: "Number" },
  sqrt:  { params: ["Number"], returns: "Number" },
  min:   { params: ["Number"], returns: "Number", variadic: true },
  max:   { params: ["Number"], returns: "Number", variadic: true },
  type:  { params: [ANY], returns: "String" },
  // Capability-gated: denied by default in the secure runtime.
  readFile:  { params: ["String"], returns: "String", permission: "filesystem" },
  writeFile: { params: ["String", "String"], returns: "Null", permission: "filesystem" },
  fetch:     { params: ["String"], returns: "String", permission: "network" },
  exec:      { params: ["String"], returns: "String", permission: "system" },
};

class Scope {
  constructor(parent = null) { this.vars = new Map(); this.parent = parent; }
  define(name, entry) { this.vars.set(name, entry); }
  lookup(name) {
    if (this.vars.has(name)) return this.vars.get(name);
    return this.parent?.lookup(name) ?? null;
  }
}

export function checkProgram(program, known = {}) {
  const global = new Scope();
  for (const [name, sig] of Object.entries(BUILTIN_SIGNATURES)) {
    global.define(name, {
      type: fnType(sig.params, sig.returns),
      mutable: false, builtin: true, variadic: !!sig.variadic,
    });
  }
  // Names declared in earlier REPL lines.
  for (const [name, entry] of Object.entries(known)) global.define(name, entry);
  checkBlock(program.body, global, null);
  return true;
}

function checkBlock(body, scope, fnContext) {
  for (const stmt of body) checkStatement(stmt, scope, fnContext);
}

function expectType(expected, actual, node, what) {
  if (!isAssignable(expected, actual)) {
    fail("A3001",
      `Type mismatch in ${what}: expected ${typeName(expected)}, got ${typeName(actual)}`,
      node);
  }
}

function checkStatement(node, scope, fnContext) {
  switch (node.kind) {
    case "let": {
      // A function may call itself by name, so declare it before checking
      // its body. Any other initializer must not reference its own name.
      const declared = node.type ?? null;
      let inferred;
      if (node.value.kind === "function") {
        const sig = signatureOf(node.value);
        scope.define(node.name, { type: declared ?? sig, mutable: node.mutable });
        inferred = checkExpression(node.value, scope, fnContext);
      } else {
        inferred = checkExpression(node.value, scope, fnContext);
        scope.define(node.name, { type: declared ?? inferred, mutable: node.mutable });
      }
      if (declared) expectType(declared, inferred, node.value, `declaration of '${node.name}'`);
      return;
    }
    case "assign": {
      const valueType = checkExpression(node.value, scope, fnContext);
      if (node.target.kind === "variable") {
        const entry = scope.lookup(node.target.name);
        if (!entry) fail("A3002", `Undefined variable '${node.target.name}'`, node.target,
          "Declare it first with let or const");
        if (!entry.mutable) fail("A3003", `Cannot assign to '${node.target.name}' because it is const`, node.target);
        expectType(entry.type, valueType, node.value, `assignment to '${node.target.name}'`);
      } else {
        const objectType = checkExpression(node.target.object, scope, fnContext);
        if (objectType !== ANY && objectType !== "Array") {
          fail("A3001", `Type mismatch: cannot index ${typeName(objectType)}`, node.target);
        }
        expectType("Number", checkExpression(node.target.index, scope, fnContext),
          node.target.index, "array index");
      }
      return;
    }
    case "if": {
      expectType("Bool", checkExpression(node.cond, scope, fnContext), node.cond, "if condition");
      checkBlock(node.thenBranch.body, new Scope(scope), fnContext);
      if (node.elseBranch) checkBlock(node.elseBranch.body, new Scope(scope), fnContext);
      return;
    }
    case "while": {
      expectType("Bool", checkExpression(node.cond, scope, fnContext), node.cond, "while condition");
      checkBlock(node.body.body, new Scope(scope), fnContext);
      return;
    }
    case "return": {
      if (!fnContext) fail("A3004", "return outside a function", node);
      const actual = node.value ? checkExpression(node.value, scope, fnContext) : "Null";
      if (fnContext.returnType) {
        expectType(fnContext.returnType, actual, node.value ?? node, "return value");
      }
      return;
    }
    case "print":
      checkExpression(node.value, scope, fnContext);
      return;
    case "expr":
      checkExpression(node.value, scope, fnContext);
      return;
    case "block":
      checkBlock(node.body, new Scope(scope), fnContext);
      return;
    default:
      fail("A3005", `Unknown statement '${node.kind}'`, node);
  }
}

function signatureOf(fnNode) {
  return fnType(
    fnNode.params.map(p => p.type ?? ANY),
    fnNode.returnType ?? ANY,
  );
}

function checkExpression(node, scope, fnContext) {
  switch (node.kind) {
    case "literal":
      if (node.value === null) return "Null";
      if (typeof node.value === "number") return "Number";
      if (typeof node.value === "string") return "String";
      return "Bool";
    case "variable": {
      const entry = scope.lookup(node.name);
      if (!entry) fail("A3002", `Undefined variable '${node.name}'`, node,
        "Declare it first with let or const");
      return entry.type;
    }
    case "array": {
      for (const item of node.items) checkExpression(item, scope, fnContext);
      return "Array";
    }
    case "index": {
      const objectType = checkExpression(node.object, scope, fnContext);
      if (objectType !== ANY && objectType !== "Array" && objectType !== "String") {
        fail("A3001", `Type mismatch: cannot index ${typeName(objectType)}`, node);
      }
      expectType("Number", checkExpression(node.index, scope, fnContext), node.index, "index");
      return objectType === "String" ? "String" : ANY;
    }
    case "function": {
      const inner = new Scope(scope);
      for (const p of node.params) {
        inner.define(p.name, { type: p.type ?? ANY, mutable: true });
      }
      checkBlock(node.body.body, inner, { returnType: node.returnType ?? null });
      return signatureOf(node);
    }
    case "call": {
      const calleeType = checkExpression(node.callee, scope, fnContext);
      const argTypes = node.args.map(a => checkExpression(a, scope, fnContext));
      if (calleeType === ANY) return ANY;
      if (calleeType?.kind !== "function") {
        fail("A3006", `Type mismatch: ${typeName(calleeType)} is not callable`, node.callee);
      }
      const variadic = node.callee.kind === "variable" &&
        scope.lookup(node.callee.name)?.variadic;
      if (!variadic && argTypes.length !== calleeType.params.length) {
        fail("A3007",
          `Wrong number of arguments: expected ${calleeType.params.length}, got ${argTypes.length}`,
          node);
      }
      argTypes.forEach((actual, i) => {
        const expected = calleeType.params[Math.min(i, calleeType.params.length - 1)];
        expectType(expected, actual, node.args[i], `argument ${i + 1}`);
      });
      return calleeType.returns;
    }
    case "unary": {
      const inner = checkExpression(node.value, scope, fnContext);
      if (node.op === "-") {
        expectType("Number", inner, node.value, "operand of unary -");
        return "Number";
      }
      expectType("Bool", inner, node.value, "operand of !");
      return "Bool";
    }
    case "binary": {
      const left = checkExpression(node.left, scope, fnContext);
      const right = checkExpression(node.right, scope, fnContext);
      switch (node.op) {
        case "&&": case "||":
          expectType("Bool", left, node.left, `left side of ${node.op}`);
          expectType("Bool", right, node.right, `right side of ${node.op}`);
          return "Bool";
        case "==": case "!=":
          return "Bool";
        case "<": case ">": case "<=": case ">=":
          if (left !== ANY && right !== ANY && left !== right) {
            fail("A3001",
              `Type mismatch: cannot compare ${typeName(left)} with ${typeName(right)}`, node);
          }
          return "Bool";
        case "+":
          if (left === "String" && right === "String") return "String";
          if (left === ANY || right === ANY) return ANY;
          expectType("Number", left, node.left, "left side of +");
          expectType("Number", right, node.right, "right side of +");
          return "Number";
        default: // - * / %
          expectType("Number", left, node.left, `left side of ${node.op}`);
          expectType("Number", right, node.right, `right side of ${node.op}`);
          return "Number";
      }
    }
    default:
      fail("A3005", `Unknown expression '${node.kind}'`, node);
  }
}
