import { fail } from "./errors.js";
import {
  ANY, fnType, genericType, isAssignable, typeName, substitute, inferGenerics,
} from "./types.js";
import { TYPE_NAMES } from "./parser.js";

// Static type checker (Phases 1-2). Gradual typing: annotated code is
// checked strictly before running; unannotated code infers what it can.
// Phase 2 adds structs, enums, pattern matching, modules, Option/Result
// and generics with inference at call sites.

const N = "Number", S = "String", B = "Bool";
export const BUILTIN_SIGNATURES = {
  len: { params: [ANY], returns: N },
  push: { params: ["Array", ANY], returns: "Array" },
  pop: { params: ["Array"], returns: ANY },
  str: { params: [ANY], returns: S },
  num: { params: [ANY], returns: N },
  abs: { params: [N], returns: N }, floor: { params: [N], returns: N },
  ceil: { params: [N], returns: N }, sqrt: { params: [N], returns: N },
  round: { params: [N], returns: N }, pow: { params: [N, N], returns: N },
  min: { params: [N], returns: N, variadic: true },
  max: { params: [N], returns: N, variadic: true },
  type: { params: [ANY], returns: S },
  range: { params: [N], returns: genericType("Array", [N]), variadic: true },
  map: { params: ["Array", "Function"], returns: "Array" },
  filter: { params: ["Array", "Function"], returns: "Array" },
  reduce: { params: ["Array", "Function", ANY], returns: ANY },
  sort: { params: ["Array"], returns: "Array" },
  reverse: { params: ["Array"], returns: "Array" },
  join: { params: ["Array", S], returns: S },
  split: { params: [S, S], returns: genericType("Array", [S]) },
  upper: { params: [S], returns: S }, lower: { params: [S], returns: S },
  trim: { params: [S], returns: S },
  contains: { params: [ANY, ANY], returns: B },
  startsWith: { params: [S, S], returns: B },
  endsWith: { params: [S, S], returns: B },
  replace: { params: [S, S, S], returns: S },
  keys: { params: ["Map"], returns: genericType("Array", [S]) },
  values: { params: ["Map"], returns: "Array" },
  has: { params: ["Map", S], returns: B },
  // Expansion (v0.9) standard library
  repeat: { params: [S, N], returns: S },
  padStart: { params: [S, N, S], returns: S, optional: 1 },
  padEnd: { params: [S, N, S], returns: S, optional: 1 },
  substring: { params: [S, N, N], returns: S, optional: 1 },
  charAt: { params: [S, N], returns: genericType("Option", [S]) },
  indexOf: { params: [ANY, ANY], returns: N },
  capitalize: { params: [S], returns: S }, titleCase: { params: [S], returns: S },
  trimStart: { params: [S], returns: S }, trimEnd: { params: [S], returns: S },
  replaceFirst: { params: [S, S, S], returns: S },
  lines: { params: [S], returns: genericType("Array", [S]) },
  words: { params: [S], returns: genericType("Array", [S]) },
  isBlank: { params: [S], returns: B },
  countOccurrences: { params: [S, S], returns: N },
  sum: { params: ["Array"], returns: N }, avg: { params: ["Array"], returns: N },
  first: { params: ["Array"], returns: genericType("Option", [ANY]) },
  last: { params: ["Array"], returns: genericType("Option", [ANY]) },
  slice: { params: [ANY, N, N], returns: ANY, optional: 1 },
  concat: { params: ["Array", "Array"], returns: "Array" },
  unique: { params: ["Array"], returns: "Array" },
  flatten: { params: ["Array"], returns: "Array" },
  zip: { params: ["Array", "Array"], returns: "Array" },
  enumerate: { params: ["Array"], returns: "Array" },
  count: { params: ["Array", ANY], returns: N },
  find: { params: ["Array", "Function"], returns: genericType("Option", [ANY]) },
  any: { params: ["Array", "Function"], returns: B },
  all: { params: ["Array", "Function"], returns: B },
  take: { params: ["Array", N], returns: "Array" },
  drop: { params: ["Array", N], returns: "Array" },
  chunk: { params: ["Array", N], returns: "Array" },
  sortBy: { params: ["Array", "Function"], returns: "Array" },
  groupBy: { params: ["Array", "Function"], returns: "Map" },
  clamp: { params: [N, N, N], returns: N },
  sign: { params: [N], returns: N }, trunc: { params: [N], returns: N },
  ln: { params: [N], returns: N }, log10: { params: [N], returns: N },
  exp: { params: [N], returns: N },
  sin: { params: [N], returns: N }, cos: { params: [N], returns: N },
  tan: { params: [N], returns: N },
  pi: { params: [], returns: N }, tau: { params: [], returns: N },
  euler: { params: [], returns: N },
  gcd: { params: [N, N], returns: N }, lcm: { params: [N, N], returns: N },
  isEven: { params: [N], returns: B }, isOdd: { params: [N], returns: B },
  factorial: { params: [N], returns: N },
  percent: { params: [N, N], returns: N },
  seededRandom: { params: [N], returns: N },
  entries: { params: ["Map"], returns: "Array" },
  merge: { params: ["Map", "Map"], returns: "Map" },
  getOr: { params: ["Map", S, ANY], returns: ANY },
  removeKey: { params: ["Map", S], returns: "Map" },
  jsonPretty: { params: [ANY], returns: S },
  jsonGet: { params: [ANY, S], returns: genericType("Option", [ANY]) },
  // Option / Result constructors (special-cased for generic inference)
  Some: { params: [ANY], returns: genericType("Option", [ANY]) },
  Ok: { params: [ANY], returns: genericType("Result", [ANY, ANY]) },
  Err: { params: [ANY], returns: genericType("Result", [ANY, ANY]) },
  unwrap: { params: [ANY], returns: ANY },
  unwrapOr: { params: [ANY, ANY], returns: ANY },
  isSome: { params: [ANY], returns: B }, isNone: { params: [ANY], returns: B },
  isOk: { params: [ANY], returns: B }, isErr: { params: [ANY], returns: B },
  // Standard library (Phase 5)
  jsonParse: { params: [S], returns: genericType("Result", [ANY, S]) },
  jsonStringify: { params: [ANY], returns: S },
  now: { params: [], returns: N },
  dateParts: { params: [N], returns: "Map" },
  formatDate: { params: [N], returns: S },
  regexTest: { params: [S, S], returns: B },
  regexReplace: { params: [S, S, S], returns: S },
  regexFind: { params: [S, S], returns: genericType("Option", [S]) },
  log: { params: [ANY], returns: "Null" },
  assert: { params: [B], returns: "Null", variadic: true },
  assertEqual: { params: [ANY, ANY], returns: "Null" },
  // Tasks / channels (Phase 5, cooperative)
  spawn: { params: ["Function"], returns: genericType("Task", [ANY]) },
  channel: { params: [], returns: "Channel" },
  send: { params: ["Channel", ANY], returns: "Null" },
  recv: { params: ["Channel"], returns: genericType("Option", [ANY]) },
  sleep: { params: [N], returns: "Null" },
  threadRun: { params: [S], returns: S },
  // Capability-gated (Phase 4): denied unless the host grants permission.
  readFile: { params: [S], returns: genericType("Result", [S, S]), permission: "filesystem" },
  writeFile: { params: [S, S], returns: genericType("Result", ["Null", S]), permission: "filesystem" },
  listDir: { params: [S], returns: genericType("Result", [genericType("Array", [S]), S]), permission: "filesystem" },
  fileExists: { params: [S], returns: genericType("Result", [B, S]), permission: "filesystem" },
  appendFile: { params: [S, S], returns: genericType("Result", ["Null", S]), permission: "filesystem" },
  deleteFile: { params: [S], returns: genericType("Result", ["Null", S]), permission: "filesystem" },
  fetch: { params: [S], returns: genericType("Result", [S, S]), permission: "network" },
  httpGet: { params: [S], returns: genericType("Result", [S, S]), permission: "network" },
  exec: { params: [S], returns: genericType("Result", [S, S]), permission: "system" },
  env: { params: [S], returns: genericType("Option", [S]), permission: "system" },
};

class Scope {
  constructor(parent = null) { this.vars = new Map(); this.parent = parent; }
  define(name, entry) { this.vars.set(name, entry); }
  lookup(name) {
    if (this.vars.has(name)) return this.vars.get(name);
    return this.parent?.lookup(name) ?? null;
  }
}

export function createTypeRegistry() {
  return { structs: new Map(), enums: new Map() };
}

export function checkProgram(program, known = {}, registry = createTypeRegistry()) {
  const global = new Scope();
  for (const [name, sig] of Object.entries(BUILTIN_SIGNATURES)) {
    global.define(name, {
      type: fnType(sig.params, sig.returns),
      mutable: false, builtin: true, variadic: !!sig.variadic, optional: sig.optional ?? 0,
    });
  }
  global.define("None", { type: genericType("Option", [ANY]), mutable: false, builtin: true });
  for (const [name, entry] of Object.entries(known)) global.define(name, entry);
  const ctx = { registry, typeParams: new Set() };
  checkBlock(program.body, global, null, ctx);
  return true;
}

function checkBlock(body, scope, fnContext, ctx) {
  for (const stmt of body) checkStatement(stmt, scope, fnContext, ctx);
}
function expectType(expected, actual, node, what) {
  if (!isAssignable(expected, actual)) {
    fail("A3001",
      `Type mismatch in ${what}: expected ${typeName(expected)}, got ${typeName(actual)}`, node);
  }
}
function validateType(type, node, ctx) {
  if (type == null || typeof type === "object") {
    if (type?.kind === "array") validateType(type.element, node, ctx);
    if (type?.kind === "generic") type.args.forEach(a => validateType(a, node, ctx));
    if (type?.kind === "function") {
      type.params.forEach(p => validateType(p, node, ctx));
      validateType(type.returns, node, ctx);
    }
    return;
  }
  if (TYPE_NAMES.has(type) || ctx.registry.structs.has(type) ||
      ctx.registry.enums.has(type) || ctx.typeParams.has(type)) return;
  fail("A2003", `Unknown type '${type}'`, node,
    "Declare it with struct/enum first, or use a built-in type");
}
function signatureOf(fnNode) {
  const returns = fnNode.returnType ?? ANY;
  return fnType(fnNode.params.map(p => p.type ?? ANY),
    fnNode.async ? genericType("Task", [returns]) : returns,
    fnNode.typeParams ?? []);
}

function checkStatement(node, scope, fnContext, ctx) {
  switch (node.kind) {
    case "permissions": return;
    case "import": {
      if (node.alias) scope.define(node.alias, { type: "Module", mutable: false });
      for (const n of node.names ?? []) scope.define(n.alias, { type: ANY, mutable: false });
      return;
    }
    case "struct": {
      const inner = { ...ctx, typeParams: new Set([...ctx.typeParams, ...node.typeParams]) };
      for (const f of node.fields) validateType(f.type, f, inner);
      ctx.registry.structs.set(node.name, node);
      scope.define(node.name, { type: ANY, mutable: false, structDecl: node });
      return;
    }
    case "enum": {
      const inner = { ...ctx, typeParams: new Set([...ctx.typeParams, ...node.typeParams]) };
      for (const v of node.variants) v.types.forEach(t => validateType(t, v, inner));
      ctx.registry.enums.set(node.name, node);
      scope.define(node.name, { type: ANY, mutable: false, enumDecl: node });
      return;
    }
    case "let": {
      validateType(node.type, node, ctx);
      const declared = node.type ?? null;
      let inferred;
      if (node.value.kind === "function") {
        scope.define(node.name, { type: declared ?? signatureOf(node.value), mutable: node.mutable });
        inferred = checkExpression(node.value, scope, fnContext, ctx);
      } else {
        inferred = checkExpression(node.value, scope, fnContext, ctx);
        scope.define(node.name, { type: declared ?? inferred, mutable: node.mutable });
      }
      if (declared) expectType(declared, inferred, node.value, `declaration of '${node.name}'`);
      return;
    }
    case "assign": {
      const valueType = checkExpression(node.value, scope, fnContext, ctx);
      if (node.target.kind === "variable") {
        const entry = scope.lookup(node.target.name);
        if (!entry) fail("A3002", `Undefined variable '${node.target.name}'`, node.target,
          "Declare it first with let or const");
        if (!entry.mutable) fail("A3003",
          `Cannot assign to '${node.target.name}' because it is const`, node.target);
        expectType(entry.type, valueType, node.value, `assignment to '${node.target.name}'`);
      } else if (node.target.kind === "member") {
        const objectType = checkExpression(node.target.object, scope, fnContext, ctx);
        const fieldType = memberType(objectType, node.target.name, node.target, ctx, true);
        if (fieldType) expectType(fieldType, valueType, node.value,
          `field '${node.target.name}'`);
      } else {
        const objectType = checkExpression(node.target.object, scope, fnContext, ctx);
        if (objectType !== ANY && objectType !== "Array" && objectType !== "Map" &&
            objectType?.kind !== "array") {
          fail("A3001", `Type mismatch: cannot index ${typeName(objectType)}`, node.target);
        }
        checkExpression(node.target.index, scope, fnContext, ctx);
      }
      return;
    }
    case "if": {
      expectType(B, checkExpression(node.cond, scope, fnContext, ctx), node.cond, "if condition");
      checkBlock(node.thenBranch.body, new Scope(scope), fnContext, ctx);
      if (node.elseBranch) checkBlock(node.elseBranch.body, new Scope(scope), fnContext, ctx);
      return;
    }
    case "while": {
      expectType(B, checkExpression(node.cond, scope, fnContext, ctx), node.cond, "while condition");
      checkBlock(node.body.body, new Scope(scope), fnContext, ctx);
      return;
    }
    case "for": {
      const iterType = checkExpression(node.iterable, scope, fnContext, ctx);
      const elem = iterType?.kind === "array" ? iterType.element
        : iterType === S ? S : ANY;
      const inner = new Scope(scope);
      inner.define(node.name, { type: elem, mutable: true });
      checkBlock(node.body.body, inner, fnContext, ctx);
      return;
    }
    case "break": case "continue": return;
    case "return": {
      if (!fnContext) fail("A3004", "return outside a function", node);
      const actual = node.value ? checkExpression(node.value, scope, fnContext, ctx) : "Null";
      if (fnContext.returnType) expectType(fnContext.returnType, actual, node.value ?? node, "return value");
      return;
    }
    case "print": case "expr":
      checkExpression(node.value, scope, fnContext, ctx);
      return;
    case "block":
      checkBlock(node.body, new Scope(scope), fnContext, ctx);
      return;
    default:
      fail("A3005", `Unknown statement '${node.kind}'`, node);
  }
}

function memberType(objectType, name, node, ctx, forAssign = false) {
  const structName = typeof objectType === "string" ? objectType
    : objectType?.kind === "generic" ? objectType.name : null;
  const decl = structName ? ctx.registry.structs.get(structName) : null;
  if (decl) {
    const field = decl.fields.find(f => f.name === name);
    if (!field) fail("A3008", `Struct '${structName}' has no field '${name}'`, node,
      `Fields: ${decl.fields.map(f => f.name).join(", ")}`);
    const map = {};
    if (objectType?.kind === "generic") {
      decl.typeParams.forEach((tp, i) => { map[tp] = objectType.args[i] ?? ANY; });
    }
    return substitute(field.type ?? ANY, map);
  }
  return null;
}

function checkPattern(pattern, subjectType, scope, ctx) {
  switch (pattern.kind) {
    case "patternWildcard": case "patternLiteral": return;
    case "patternBind":
      scope.define(pattern.name, { type: subjectType, mutable: true });
      return;
    case "patternVariant": {
      let payloadTypes = pattern.bindings.map(() => ANY);
      if (pattern.variant === "Some") {
        payloadTypes = [subjectType?.kind === "generic" && subjectType.name === "Option"
          ? subjectType.args[0] : ANY];
      } else if (pattern.variant === "Ok") {
        payloadTypes = [subjectType?.kind === "generic" && subjectType.name === "Result"
          ? subjectType.args[0] : ANY];
      } else if (pattern.variant === "Err") {
        payloadTypes = [subjectType?.kind === "generic" && subjectType.name === "Result"
          ? subjectType.args[1] : ANY];
      } else if (pattern.enumName) {
        const decl = ctx.registry.enums.get(pattern.enumName);
        if (!decl) fail("A3009", `Unknown enum '${pattern.enumName}'`, pattern);
        const variant = decl.variants.find(v => v.name === pattern.variant);
        if (!variant) fail("A3009",
          `Enum '${pattern.enumName}' has no variant '${pattern.variant}'`, pattern,
          `Variants: ${decl.variants.map(v => v.name).join(", ")}`);
        if (pattern.bindings.length !== variant.types.length) {
          fail("A3007",
            `Variant '${pattern.variant}' holds ${variant.types.length} value(s), pattern binds ${pattern.bindings.length}`,
            pattern);
        }
        const map = {};
        if (subjectType?.kind === "generic") {
          decl.typeParams.forEach((tp, i) => { map[tp] = subjectType.args[i] ?? ANY; });
        }
        payloadTypes = variant.types.map(t => substitute(t, map));
      }
      pattern.bindings.forEach((b, i) => checkPattern(b, payloadTypes[i] ?? ANY, scope, ctx));
      return;
    }
  }
}

function checkExpression(node, scope, fnContext, ctx) {
  switch (node.kind) {
    case "literal":
      if (node.value === null) return "Null";
      if (typeof node.value === "number") return N;
      if (typeof node.value === "string") return S;
      return B;
    case "variable": {
      const entry = scope.lookup(node.name);
      if (!entry) fail("A3002", `Undefined variable '${node.name}'`, node,
        "Declare it first with let or const");
      return entry.type;
    }
    case "array": {
      const types = node.items.map(item => checkExpression(item, scope, fnContext, ctx));
      const elem = types.length && types.every(t => typeName(t) === typeName(types[0]))
        ? types[0] : ANY;
      return genericType("Array", [elem]);
    }
    case "map": {
      for (const e of node.entries) checkExpression(e.value, scope, fnContext, ctx);
      return "Map";
    }
    case "structLiteral": {
      const decl = ctx.registry.structs.get(node.name);
      if (!decl) fail("A3008", `Unknown struct '${node.name}'`, node,
        "Declare it first with struct");
      const seen = new Set();
      const inferredArgs = {};
      for (const f of node.fields) {
        const field = decl.fields.find(d => d.name === f.name);
        if (!field) fail("A3008", `Struct '${node.name}' has no field '${f.name}'`, f.value ?? node,
          `Fields: ${decl.fields.map(d => d.name).join(", ")}`);
        seen.add(f.name);
        const actual = checkExpression(f.value, scope, fnContext, ctx);
        inferGenerics(field.type ?? ANY, actual, decl.typeParams, inferredArgs);
        expectType(substitute(field.type ?? ANY, inferredArgs), actual, f.value,
          `field '${f.name}'`);
      }
      for (const field of decl.fields) {
        if (!seen.has(field.name)) {
          fail("A3008", `Struct '${node.name}' literal is missing field '${field.name}'`, node);
        }
      }
      return decl.typeParams.length
        ? genericType(node.name, decl.typeParams.map(tp => inferredArgs[tp] ?? ANY))
        : node.name;
    }
    case "member": {
      // Enum variant constructor: Shape.Circle
      if (node.object.kind === "variable") {
        const entry = scope.lookup(node.object.name);
        if (entry?.enumDecl) {
          const variant = entry.enumDecl.variants.find(v => v.name === node.name);
          if (!variant) fail("A3009",
            `Enum '${node.object.name}' has no variant '${node.name}'`, node,
            `Variants: ${entry.enumDecl.variants.map(v => v.name).join(", ")}`);
          const result = entry.enumDecl.typeParams.length
            ? genericType(node.object.name, entry.enumDecl.typeParams.map(() => ANY))
            : node.object.name;
          if (variant.types.length === 0) return result;
          return fnType(variant.types, result, entry.enumDecl.typeParams);
        }
        if (entry?.type === "Module") return ANY;
      }
      const objectType = checkExpression(node.object, scope, fnContext, ctx);
      return memberType(objectType, node.name, node, ctx) ?? ANY;
    }
    case "index": {
      const objectType = checkExpression(node.object, scope, fnContext, ctx);
      const indexType = checkExpression(node.index, scope, fnContext, ctx);
      if (objectType === "Map" || objectType === ANY) {
        if (indexType === S) return ANY;
        if (objectType === "Map") { expectType(S, indexType, node.index, "map key"); return ANY; }
      }
      if (objectType !== ANY && objectType !== "Array" && objectType !== S &&
          objectType?.kind !== "array") {
        fail("A3001", `Type mismatch: cannot index ${typeName(objectType)}`, node);
      }
      expectType(N, indexType, node.index, "index");
      if (objectType === S) return S;
      return objectType?.kind === "array" ? objectType.element : ANY;
    }
    case "function": {
      const innerCtx = { ...ctx, typeParams: new Set([...ctx.typeParams, ...(node.typeParams ?? [])]) };
      const inner = new Scope(scope);
      for (const p of node.params) {
        validateType(p.type, p, innerCtx);
        inner.define(p.name, { type: p.type ?? ANY, mutable: true });
      }
      validateType(node.returnType, node, innerCtx);
      checkBlock(node.body.body, inner, { returnType: node.returnType ?? null }, innerCtx);
      return signatureOf(node);
    }
    case "match": {
      const subjectType = checkExpression(node.subject, scope, fnContext, ctx);
      let result = ANY;
      for (const arm of node.arms) {
        const armScope = new Scope(scope);
        checkPattern(arm.pattern, subjectType, armScope, ctx);
        if (arm.body.expression) {
          const t = checkExpression(arm.body.expression, armScope, fnContext, ctx);
          if (result === ANY) result = t;
        } else {
          checkBlock(arm.body.body, armScope, fnContext, ctx);
        }
      }
      return result;
    }
    case "await": {
      const t = checkExpression(node.value, scope, fnContext, ctx);
      return t?.kind === "generic" && t.name === "Task" ? t.args[0] : ANY;
    }
    case "propagate": {
      const t = checkExpression(node.value, scope, fnContext, ctx);
      if (t?.kind === "generic" && (t.name === "Option" || t.name === "Result")) return t.args[0];
      return ANY;
    }
    case "call": {
      // Option/Result constructors infer their payload type.
      if (node.callee.kind === "variable" && ["Some", "Ok", "Err"].includes(node.callee.name) &&
          scope.lookup(node.callee.name)?.builtin) {
        if (node.args.length !== 1) fail("A3007",
          `${node.callee.name} takes exactly 1 argument, got ${node.args.length}`, node);
        const argType = checkExpression(node.args[0], scope, fnContext, ctx);
        if (node.callee.name === "Some") return genericType("Option", [argType]);
        return node.callee.name === "Ok"
          ? genericType("Result", [argType, ANY])
          : genericType("Result", [ANY, argType]);
      }
      const calleeType = checkExpression(node.callee, scope, fnContext, ctx);
      const argTypes = node.args.map(a => checkExpression(a, scope, fnContext, ctx));
      if (calleeType === ANY) return ANY;
      if (calleeType?.kind !== "function") {
        fail("A3006", `Type mismatch: ${typeName(calleeType)} is not callable`, node.callee);
      }
      const calleeEntry = node.callee.kind === "variable"
        ? scope.lookup(node.callee.name) : null;
      const variadic = calleeEntry?.variadic;
      const optional = calleeEntry?.optional ?? 0;
      const minArgs = calleeType.params.length - optional;
      if (!variadic && (argTypes.length < minArgs ||
          argTypes.length > calleeType.params.length)) {
        fail("A3007",
          `Wrong number of arguments: expected ${optional
            ? `${minArgs}-${calleeType.params.length}`
            : calleeType.params.length}, got ${argTypes.length}`, node);
      }
      const typeParams = calleeType.typeParams ?? [];
      const bindings = {};
      argTypes.forEach((actual, i) => {
        const expected = calleeType.params[Math.min(i, calleeType.params.length - 1)];
        if (typeParams.length && !inferGenerics(expected, actual, typeParams, bindings)) {
          fail("A3001",
            `Type mismatch in argument ${i + 1}: generic type conflicts with ${typeName(actual)}`,
            node.args[i]);
        }
      });
      argTypes.forEach((actual, i) => {
        const expected = substitute(
          calleeType.params[Math.min(i, calleeType.params.length - 1)], bindings);
        expectType(expected, actual, node.args[i], `argument ${i + 1}`);
      });
      return substitute(calleeType.returns, bindings);
    }
    case "unary": {
      const inner = checkExpression(node.value, scope, fnContext, ctx);
      if (node.op === "-") { expectType(N, inner, node.value, "operand of unary -"); return N; }
      expectType(B, inner, node.value, "operand of !");
      return B;
    }
    case "binary": {
      const left = checkExpression(node.left, scope, fnContext, ctx);
      const right = checkExpression(node.right, scope, fnContext, ctx);
      switch (node.op) {
        case "&&": case "||":
          expectType(B, left, node.left, `left side of ${node.op}`);
          expectType(B, right, node.right, `right side of ${node.op}`);
          return B;
        case "==": case "!=": return B;
        case "<": case ">": case "<=": case ">=":
          if (left !== ANY && right !== ANY && typeName(left) !== typeName(right)) {
            fail("A3001",
              `Type mismatch: cannot compare ${typeName(left)} with ${typeName(right)}`, node);
          }
          return B;
        case "+":
          if (left === S && right === S) return S;
          if (left === ANY || right === ANY) return ANY;
          expectType(N, left, node.left, "left side of +");
          expectType(N, right, node.right, "right side of +");
          return N;
        default:
          expectType(N, left, node.left, `left side of ${node.op}`);
          expectType(N, right, node.right, `right side of ${node.op}`);
          return N;
      }
    }
    default:
      fail("A3005", `Unknown expression '${node.kind}'`, node);
  }
}
