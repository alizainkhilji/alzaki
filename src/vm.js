// Alzaki bytecode compiler + stack VM (Phase 3).
//
// The compiler lowers the checked AST to stack-machine bytecode with
// constant folding; the VM executes it with slotted locals and captured
// scope chains. Semantics (errors, limits, permissions, display) are the
// same as the tree-walking interpreter — the test suite runs the same
// programs on both engines and compares output.
import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { fail } from "./errors.js";
import { display, deepEqual } from "./types.js";
import {
  makeContext, createGlobalEnv, prepareProgram, callValue, memberValue,
  applyBinary, truthy, guardArray, guardString, step, ReturnSignal,
  BreakSignal, ContinueSignal, loadModule,
} from "./interpreter.js";
import { some, none } from "./stdlib.js";
import { applyManifest } from "./security.js";

export const Op = {
  CONST: "CONST", LOAD: "LOAD", STORE: "STORE", DEFINE: "DEFINE",
  LOAD_GLOBAL: "LOAD_GLOBAL", POP: "POP", DUP: "DUP",
  BINARY: "BINARY", UNARY: "UNARY", JUMP: "JUMP", JUMP_IF_FALSE: "JUMP_IF_FALSE",
  JUMP_IF_TRUE: "JUMP_IF_TRUE", CALL: "CALL", RETURN: "RETURN", PRINT: "PRINT",
  BUILD_ARRAY: "BUILD_ARRAY", BUILD_MAP: "BUILD_MAP", BUILD_STRUCT: "BUILD_STRUCT",
  INDEX: "INDEX", MEMBER: "MEMBER", STORE_MEMBER: "STORE_MEMBER",
  STORE_INDEX: "STORE_INDEX", MAKE_FN: "MAKE_FN", ENTER_SCOPE: "ENTER_SCOPE",
  EXIT_SCOPE: "EXIT_SCOPE", MATCH_TEST: "MATCH_TEST", AWAIT: "AWAIT",
  PROPAGATE: "PROPAGATE", IMPORT: "IMPORT", DECL_STRUCT: "DECL_STRUCT",
  DECL_ENUM: "DECL_ENUM", LEN: "LEN", NO_MATCH: "NO_MATCH",
};

class Compiler {
  constructor() {
    this.chunks = [];
    this.scopes = [new Map()]; // name -> slot, per lexical scope
    this.loopStack = [];
    this.tempCount = 0;
  }
  newChunk(name, params = []) {
    const chunk = { name, params, code: [], locals: params.length };
    this.chunks.push(chunk);
    return chunk;
  }
  emit(chunk, op, arg = null, node = null) {
    chunk.code.push({ op, arg, line: node?.line ?? null, column: node?.column ?? null });
    return chunk.code.length - 1;
  }
  declare(name) {
    const scope = this.scopes[this.scopes.length - 1];
    if (!scope.has(name)) scope.set(name, scope.size);
    return scope.get(name);
  }
  resolve(name) {
    for (let d = this.scopes.length - 1; d >= 0; d--) {
      if (this.scopes[d].has(name)) return { depth: this.scopes.length - 1 - d, slot: this.scopes[d].get(name) };
    }
    return null;
  }
  temp() { return this.declare(`\0temp${this.tempCount++}`); }

  compileProgram(program) {
    const chunk = this.newChunk("<main>");
    for (const stmt of program.body) this.statement(chunk, stmt);
    this.emit(chunk, Op.CONST, null);
    this.emit(chunk, Op.RETURN);
    chunk.scopeSize = this.scopes[0].size;
    return { chunks: this.chunks, main: 0 };
  }

  block(chunk, node, scoped = true) {
    if (scoped) {
      this.scopes.push(new Map());
      this.emit(chunk, Op.ENTER_SCOPE, null, node);
    }
    for (const stmt of node.body) this.statement(chunk, stmt);
    if (scoped) {
      const size = this.scopes[this.scopes.length - 1].size;
      chunk.locals = Math.max(chunk.locals, size);
      this.scopes.pop();
      this.emit(chunk, Op.EXIT_SCOPE, null, node);
    }
  }

  statement(chunk, node) {
    switch (node.kind) {
      case "permissions": return;
      case "import":
        this.emit(chunk, Op.IMPORT, { path: node.path, alias: node.alias, names: node.names }, node);
        this.emit(chunk, Op.POP);
        return;
      case "struct":
        this.declare(node.name);
        this.emit(chunk, Op.DECL_STRUCT, { name: node.name, fields: node.fields }, node);
        this.emit(chunk, Op.DEFINE, this.resolve(node.name), node);
        return;
      case "enum":
        this.declare(node.name);
        this.emit(chunk, Op.DECL_ENUM, { name: node.name, variants: node.variants }, node);
        this.emit(chunk, Op.DEFINE, this.resolve(node.name), node);
        return;
      case "let": {
        const slotRef = { depth: 0, slot: this.declare(node.name) };
        this.expression(chunk, node.value);
        this.emit(chunk, Op.DEFINE, slotRef, node);
        return;
      }
      case "assign": {
        this.expression(chunk, node.value);
        if (node.target.kind === "variable") {
          const ref = this.resolve(node.target.name);
          if (ref) this.emit(chunk, Op.STORE, ref, node);
          else this.emit(chunk, Op.STORE, { global: node.target.name }, node);
        } else if (node.target.kind === "member") {
          this.expression(chunk, node.target.object);
          this.emit(chunk, Op.STORE_MEMBER, node.target.name, node);
        } else {
          this.expression(chunk, node.target.object);
          this.expression(chunk, node.target.index);
          this.emit(chunk, Op.STORE_INDEX, null, node);
        }
        this.emit(chunk, Op.POP);
        return;
      }
      case "expr":
        this.expression(chunk, node.value);
        this.emit(chunk, Op.POP);
        return;
      case "print":
        this.expression(chunk, node.value);
        this.emit(chunk, Op.PRINT, null, node);
        return;
      case "if": {
        if (node.cond.kind === "literal") { // dead-branch elimination
          if (truthy(node.cond.value)) this.block(chunk, node.thenBranch);
          else if (node.elseBranch) this.block(chunk, node.elseBranch);
          return;
        }
        this.expression(chunk, node.cond);
        const elseJump = this.emit(chunk, Op.JUMP_IF_FALSE, null, node);
        this.block(chunk, node.thenBranch);
        if (node.elseBranch) {
          const endJump = this.emit(chunk, Op.JUMP, null, node);
          chunk.code[elseJump].arg = chunk.code.length;
          this.block(chunk, node.elseBranch);
          chunk.code[endJump].arg = chunk.code.length;
        } else {
          chunk.code[elseJump].arg = chunk.code.length;
        }
        return;
      }
      case "while": {
        const start = chunk.code.length;
        this.expression(chunk, node.cond);
        const exitJump = this.emit(chunk, Op.JUMP_IF_FALSE, null, node);
        const loop = { breaks: [], continues: [], start };
        this.loopStack.push(loop);
        this.block(chunk, node.body);
        this.loopStack.pop();
        this.emit(chunk, Op.JUMP, start, node);
        const end = chunk.code.length;
        chunk.code[exitJump].arg = end;
        loop.breaks.forEach(i => { chunk.code[i].arg = end; });
        loop.continues.forEach(i => { chunk.code[i].arg = start; });
        return;
      }
      case "for": {
        this.scopes.push(new Map());
        this.emit(chunk, Op.ENTER_SCOPE, null, node);
        const iterSlot = this.declare("\0iter");
        const idxSlot = this.declare("\0idx");
        const varSlot = this.declare(node.name);
        this.expression(chunk, node.iterable);
        this.emit(chunk, Op.DEFINE, { depth: 0, slot: iterSlot }, node);
        this.emit(chunk, Op.CONST, 0);
        this.emit(chunk, Op.DEFINE, { depth: 0, slot: idxSlot }, node);
        const start = chunk.code.length;
        this.emit(chunk, Op.LOAD, { depth: 0, slot: idxSlot }, node);
        this.emit(chunk, Op.LOAD, { depth: 0, slot: iterSlot }, node);
        this.emit(chunk, Op.LEN, null, node);
        this.emit(chunk, Op.BINARY, "<", node);
        const exitJump = this.emit(chunk, Op.JUMP_IF_FALSE, null, node);
        this.emit(chunk, Op.LOAD, { depth: 0, slot: iterSlot }, node);
        this.emit(chunk, Op.LOAD, { depth: 0, slot: idxSlot }, node);
        this.emit(chunk, Op.INDEX, null, node);
        this.emit(chunk, Op.DEFINE, { depth: 0, slot: varSlot }, node);
        const loop = { breaks: [], continues: [], start: null };
        this.loopStack.push(loop);
        // Body shares the for-scope so the loop variable is visible.
        for (const stmt of node.body.body) this.statement(chunk, stmt);
        this.loopStack.pop();
        const incr = chunk.code.length;
        this.emit(chunk, Op.LOAD, { depth: 0, slot: idxSlot }, node);
        this.emit(chunk, Op.CONST, 1);
        this.emit(chunk, Op.BINARY, "+", node);
        this.emit(chunk, Op.STORE, { depth: 0, slot: idxSlot }, node);
        this.emit(chunk, Op.POP);
        this.emit(chunk, Op.JUMP, start, node);
        const end = chunk.code.length;
        chunk.code[exitJump].arg = end;
        loop.breaks.forEach(i => { chunk.code[i].arg = end; });
        loop.continues.forEach(i => { chunk.code[i].arg = incr; });
        this.scopes.pop();
        this.emit(chunk, Op.EXIT_SCOPE, null, node);
        return;
      }
      case "break": {
        const i = this.emit(chunk, Op.JUMP, null, node);
        this.loopStack[this.loopStack.length - 1]?.breaks.push(i);
        return;
      }
      case "continue": {
        const i = this.emit(chunk, Op.JUMP, null, node);
        this.loopStack[this.loopStack.length - 1]?.continues.push(i);
        return;
      }
      case "return":
        if (node.value) this.expression(chunk, node.value);
        else this.emit(chunk, Op.CONST, null, node);
        this.emit(chunk, Op.RETURN, null, node);
        return;
      case "block":
        this.block(chunk, node);
        return;
      default:
        fail("A7001", `Bytecode compiler does not support '${node.kind}' yet`, node);
    }
  }

  // Constant folding: literal arithmetic folds at compile time.
  fold(node) {
    if (node.kind === "unary" && node.value.kind === "literal") {
      if (node.op === "-" && typeof node.value.value === "number") return -node.value.value;
      if (node.op === "!") return !truthy(node.value.value);
    }
    if (node.kind === "binary" && node.left.kind === "literal" &&
        node.right.kind === "literal" && !["&&", "||"].includes(node.op)) {
      try {
        const ctx = { limits: { maxStringLength: 1e6, maxArrayLength: 1e5 } };
        return applyBinary(ctx, node.op, node.left.value, node.right.value, node);
      } catch { return undefined; }
    }
    return undefined;
  }

  expression(chunk, node) {
    const folded = this.fold(node);
    if (folded !== undefined) { this.emit(chunk, Op.CONST, folded, node); return; }
    switch (node.kind) {
      case "literal": this.emit(chunk, Op.CONST, node.value, node); return;
      case "variable": {
        const ref = this.resolve(node.name);
        if (ref) this.emit(chunk, Op.LOAD, ref, node);
        else this.emit(chunk, Op.LOAD_GLOBAL, node.name, node);
        return;
      }
      case "array":
        node.items.forEach(item => this.expression(chunk, item));
        this.emit(chunk, Op.BUILD_ARRAY, node.items.length, node);
        return;
      case "map":
        node.entries.forEach(e => this.expression(chunk, e.value));
        this.emit(chunk, Op.BUILD_MAP, node.entries.map(e => e.key), node);
        return;
      case "structLiteral":
        node.fields.forEach(f => this.expression(chunk, f.value));
        this.emit(chunk, Op.BUILD_STRUCT,
          { name: node.name, fields: node.fields.map(f => f.name) }, node);
        return;
      case "member":
        this.expression(chunk, node.object);
        this.emit(chunk, Op.MEMBER, node.name, node);
        return;
      case "index":
        this.expression(chunk, node.object);
        this.expression(chunk, node.index);
        this.emit(chunk, Op.INDEX, null, node);
        return;
      case "function": {
        const fnChunk = this.newChunk(node.name ?? "<fn>", node.params.map(p => p.name));
        const savedScopes = this.scopes;
        const savedLoops = this.loopStack;
        this.scopes = [...savedScopes, new Map(node.params.map((p, i) => [p.name, i]))];
        this.loopStack = [];
        for (const stmt of node.body.body) this.statement(fnChunk, stmt);
        this.emit(fnChunk, Op.CONST, null);
        this.emit(fnChunk, Op.RETURN);
        fnChunk.scopeSize = this.scopes[this.scopes.length - 1].size;
        this.scopes = savedScopes;
        this.loopStack = savedLoops;
        this.emit(chunk, Op.MAKE_FN, {
          chunk: this.chunks.indexOf(fnChunk), params: node.params,
          returnType: node.returnType, async: !!node.async,
          capturedDepth: savedScopes.length,
        }, node);
        return;
      }
      case "call":
        this.expression(chunk, node.callee);
        node.args.forEach(a => this.expression(chunk, a));
        this.emit(chunk, Op.CALL, node.args.length, node);
        return;
      case "unary":
        this.expression(chunk, node.value);
        this.emit(chunk, Op.UNARY, node.op, node);
        return;
      case "binary": {
        if (node.op === "&&" || node.op === "||") {
          this.expression(chunk, node.left);
          this.emit(chunk, Op.DUP, null, node);
          const jump = this.emit(chunk,
            node.op === "&&" ? Op.JUMP_IF_FALSE : Op.JUMP_IF_TRUE, null, node);
          this.emit(chunk, Op.POP);
          this.expression(chunk, node.right);
          // Normalize to Bool like the interpreter.
          this.emit(chunk, Op.UNARY, "!!", node);
          chunk.code[jump].arg = chunk.code.length;
          // Left value may be non-Bool; normalize it too via a second pass:
          // (checker requires Bool operands, so values are already Bool)
          return;
        }
        this.expression(chunk, node.left);
        this.expression(chunk, node.right);
        this.emit(chunk, Op.BINARY, node.op, node);
        return;
      }
      case "match": {
        this.scopes.push(new Map());
        this.emit(chunk, Op.ENTER_SCOPE, null, node);
        const subjectSlot = this.declare("\0subject");
        this.expression(chunk, node.subject);
        this.emit(chunk, Op.DEFINE, { depth: 0, slot: subjectSlot }, node);
        const endJumps = [];
        for (const arm of node.arms) {
          this.scopes.push(new Map());
          this.emit(chunk, Op.ENTER_SCOPE, null, node);
          const bindingNames = collectBindings(arm.pattern);
          bindingNames.forEach(name => this.declare(name));
          this.emit(chunk, Op.LOAD, { depth: 1, slot: subjectSlot }, node);
          this.emit(chunk, Op.MATCH_TEST,
            { pattern: arm.pattern, bindings: bindingNames }, node);
          const nextJump = this.emit(chunk, Op.JUMP_IF_FALSE, null, node);
          if (arm.body.expression) this.expression(chunk, arm.body.expression);
          else {
            for (const stmt of arm.body.body) this.statement(chunk, stmt);
            this.emit(chunk, Op.CONST, null);
          }
          this.emit(chunk, Op.EXIT_SCOPE, null, node);
          endJumps.push(this.emit(chunk, Op.JUMP, null, node));
          chunk.code[nextJump].arg = chunk.code.length;
          this.emit(chunk, Op.EXIT_SCOPE, null, node);
          this.scopes.pop();
        }
        this.emit(chunk, Op.NO_MATCH, null, node);
        endJumps.forEach(i => { chunk.code[i].arg = chunk.code.length; });
        this.scopes.pop();
        // EXIT_SCOPE would pop the value's scope; value is on the stack.
        this.emit(chunk, Op.EXIT_SCOPE, null, node);
        return;
      }
      case "await":
        this.expression(chunk, node.value);
        this.emit(chunk, Op.AWAIT, null, node);
        return;
      case "propagate":
        this.expression(chunk, node.value);
        this.emit(chunk, Op.PROPAGATE, null, node);
        return;
      default:
        fail("A7001", `Bytecode compiler does not support '${node.kind}' yet`, node);
    }
  }
}

function collectBindings(pattern, out = []) {
  if (pattern.kind === "patternBind") out.push(pattern.name);
  for (const b of pattern.bindings ?? []) collectBindings(b, out);
  return out;
}

export function compile(program) {
  return new Compiler().compileProgram(program);
}

export function disassemble(compiled) {
  const lines = [];
  compiled.chunks.forEach((chunk, ci) => {
    lines.push(`== chunk ${ci} ${chunk.name} (${chunk.params.join(", ")}) ==`);
    chunk.code.forEach((ins, i) => {
      const arg = ins.arg == null ? ""
        : typeof ins.arg === "object" ? JSON.stringify(ins.arg, (k, v) =>
            k === "pattern" ? "<pattern>" : v)
        : String(ins.arg);
      lines.push(`${String(i).padStart(4)} ${ins.op.padEnd(14)} ${arg}`);
    });
  });
  return lines.join("\n");
}

function patternMatches(pattern, value, bindings) {
  switch (pattern.kind) {
    case "patternWildcard": return true;
    case "patternLiteral": return deepEqual(value, pattern.value);
    case "patternBind": bindings[pattern.name] = value; return true;
    case "patternVariant": {
      const bindAll = values => pattern.bindings.length === values.length &&
        pattern.bindings.every((b, i) => patternMatches(b, values[i], bindings));
      if (pattern.variant === "Some") return !!value?.__option && value.some && bindAll([value.value]);
      if (pattern.variant === "None") return !!value?.__option && !value.some;
      if (pattern.variant === "Ok") return !!value?.__result && value.ok && bindAll([value.value]);
      if (pattern.variant === "Err") return !!value?.__result && !value.ok && bindAll([value.value]);
      return !!value?.__enum && value.variant === pattern.variant &&
        (!pattern.enumName || value.__enum === pattern.enumName) && bindAll(value.args);
    }
  }
  return false;
}

export class VM {
  constructor(compiled, ctx) {
    this.compiled = compiled;
    this.ctx = ctx;
    this.globals = createGlobalEnv(ctx);
    ctx.vmCall = (fn, args, node) => this.call(fn, args, node);
  }
  call(fn, args, node) {
    if (fn?.__vmfn) {
      if (args.length !== fn.params.length) {
        fail("A4006",
          `Wrong number of arguments: expected ${fn.params.length}, got ${args.length}`, node ?? {});
      }
      const invoke = () => this.execute(fn.chunkIndex, args, fn.closureScopes, fn);
      if (fn.async) {
        const { makeTask } = this.ctx.taskFactory;
        return makeTask(invoke);
      }
      return invoke();
    }
    return callValue(this.ctx, fn, args, node);
  }
  execute(chunkIndex, args = [], closureScopes = [], fnMeta = null) {
    const ctx = this.ctx;
    if (ctx.callDepth >= ctx.limits.maxCallDepth && chunkIndex !== this.compiled.main) {
      fail("A5006",
        `Call depth limit exceeded (${ctx.limits.maxCallDepth}) — possible infinite recursion`, {});
    }
    const chunk = this.compiled.chunks[chunkIndex];
    const scope = new Array(Math.max(chunk.scopeSize ?? 0, args.length)).fill(undefined);
    args.forEach((a, i) => { scope[i] = a; });
    if (fnMeta?.name) {
      // Recursion: own name is in the captured scope already for top-level
      // functions; nothing extra needed.
    }
    const scopes = [...closureScopes, scope];
    const stack = [];
    let ip = 0;
    ctx.callDepth++; ctx.functionDepth += chunkIndex === this.compiled.main ? 0 : 1;
    try {
      while (ip < chunk.code.length) {
        const ins = chunk.code[ip++];
        if ((ip & 1023) === 0) step(ctx, ins);
        else ctx.steps++;
        if (ctx.steps > ctx.limits.maxSteps) {
          fail("A5001", `Step limit exceeded (${ctx.limits.maxSteps} steps) — possible infinite loop`, ins);
        }
        switch (ins.op) {
          case Op.CONST: stack.push(ins.arg); break;
          case Op.LOAD: {
            const s = scopes[scopes.length - 1 - ins.arg.depth];
            stack.push(s[ins.arg.slot]);
            break;
          }
          case Op.LOAD_GLOBAL: stack.push(this.globals.get(ins.arg, ins)); break;
          case Op.DEFINE: {
            const s = scopes[scopes.length - 1 - ins.arg.depth];
            s[ins.arg.slot] = stack.pop();
            break;
          }
          case Op.STORE: {
            const value = stack[stack.length - 1];
            if (ins.arg.global) this.globals.set(ins.arg.global, value, ins);
            else scopes[scopes.length - 1 - ins.arg.depth][ins.arg.slot] = value;
            break;
          }
          case Op.POP: stack.pop(); break;
          case Op.DUP: stack.push(stack[stack.length - 1]); break;
          case Op.BINARY: {
            const r = stack.pop(), l = stack.pop();
            stack.push(applyBinary(ctx, ins.arg, l, r, ins));
            break;
          }
          case Op.UNARY: {
            const v = stack.pop();
            if (ins.arg === "-") {
              if (typeof v !== "number") fail("A4008", `Unary - expects Number`, ins);
              stack.push(-v);
            } else if (ins.arg === "!!") stack.push(truthy(v));
            else stack.push(!truthy(v));
            break;
          }
          case Op.JUMP: ip = ins.arg; break;
          case Op.JUMP_IF_FALSE: if (!truthy(stack.pop())) ip = ins.arg; break;
          case Op.JUMP_IF_TRUE: if (truthy(stack.pop())) ip = ins.arg; break;
          case Op.PRINT: {
            const value = stack.pop();
            if (++ctx.outputLines > ctx.limits.maxOutputLines) {
              fail("A5004", `Output limit exceeded (${ctx.limits.maxOutputLines} lines)`, ins);
            }
            ctx.output(display(value));
            break;
          }
          case Op.BUILD_ARRAY: {
            const items = stack.splice(stack.length - ins.arg, ins.arg);
            stack.push(guardArray(ctx, items, ins));
            break;
          }
          case Op.BUILD_MAP: {
            const values = stack.splice(stack.length - ins.arg.length, ins.arg.length);
            const out = {};
            ins.arg.forEach((k, i) => { out[k] = values[i]; });
            stack.push(out);
            break;
          }
          case Op.BUILD_STRUCT: {
            const values = stack.splice(stack.length - ins.arg.fields.length, ins.arg.fields.length);
            const fields = {};
            ins.arg.fields.forEach((f, i) => { fields[f] = values[i]; });
            stack.push({ __struct: ins.arg.name, fields });
            break;
          }
          case Op.INDEX: {
            const index = stack.pop(), obj = stack.pop();
            if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof index === "string") {
              stack.push(index in obj ? some(obj[index]) : none());
            } else {
              if (!Array.isArray(obj) && typeof obj !== "string") {
                fail("A4011", `Cannot index ${typeof obj}`, ins);
              }
              if (!Number.isInteger(index) || index < 0 || index >= obj.length) {
                fail("A4013", `Index ${index} out of bounds for length ${obj.length}`, ins);
              }
              stack.push(obj[index]);
            }
            break;
          }
          case Op.LEN: {
            const v = stack.pop();
            stack.push(Array.isArray(v) || typeof v === "string" ? v.length
              : v && typeof v === "object" ? Object.keys(v).length : 0);
            break;
          }
          case Op.MEMBER: stack.push(memberValue(ctx, stack.pop(), ins.arg, ins)); break;
          case Op.STORE_MEMBER: {
            const obj = stack.pop(), value = stack[stack.length - 1];
            if (obj?.__struct) {
              if (!(ins.arg in obj.fields)) {
                fail("A4020", `Struct '${obj.__struct}' has no field '${ins.arg}'`, ins);
              }
              obj.fields[ins.arg] = value;
            } else if (obj && typeof obj === "object") obj[ins.arg] = value;
            else fail("A4020", `Cannot set field '${ins.arg}'`, ins);
            break;
          }
          case Op.STORE_INDEX: {
            const index = stack.pop(), obj = stack.pop(), value = stack[stack.length - 1];
            if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof index === "string") {
              obj[index] = value;
            } else {
              if (!Array.isArray(obj) || !Number.isInteger(index) ||
                  index < 0 || index >= obj.length) {
                fail("A4013", `Index ${index} out of bounds`, ins);
              }
              obj[index] = value;
            }
            break;
          }
          case Op.MAKE_FN:
            stack.push({
              __vmfn: true, __fn: true, chunkIndex: ins.arg.chunk,
              params: ins.arg.params, returnType: ins.arg.returnType,
              async: ins.arg.async, closureScopes: [...scopes],
              name: null,
            });
            break;
          case Op.CALL: {
            const args = stack.splice(stack.length - ins.arg, ins.arg);
            const callee = stack.pop();
            stack.push(this.call(callee, args, ins));
            break;
          }
          case Op.ENTER_SCOPE: scopes.push([]); break;
          case Op.EXIT_SCOPE: scopes.pop(); break;
          case Op.MATCH_TEST: {
            const subject = stack.pop();
            const bindings = {};
            const matched = patternMatches(ins.arg.pattern, subject, bindings);
            if (matched) {
              const scope = scopes[scopes.length - 1];
              ins.arg.bindings.forEach((name, i) => { scope[i] = bindings[name]; });
            }
            stack.push(matched);
            break;
          }
          case Op.NO_MATCH:
            fail("A4022", "No match arm matched", ins, "Add a wildcard arm: _ => { ... }");
          case Op.AWAIT: {
            const v = stack.pop();
            stack.push(v?.__task ? v.run() : v);
            break;
          }
          case Op.PROPAGATE: {
            const v = stack.pop();
            if (v?.__option) {
              if (v.some) stack.push(v.value);
              else if (ctx.functionDepth > 0) throw new ReturnSignal(v);
              else fail("A4023", "Cannot propagate None outside a function", ins);
            } else if (v?.__result) {
              if (v.ok) stack.push(v.value);
              else if (ctx.functionDepth > 0) throw new ReturnSignal(v);
              else fail("A4023", "Cannot propagate Err outside a function", ins);
            } else fail("A4023", "? operator expects Option or Result", ins);
            break;
          }
          case Op.IMPORT: {
            const mod = loadModule(ctx, ins.arg.path, ins);
            if (ins.arg.alias) this.globals.define(ins.arg.alias, mod, false);
            for (const n of ins.arg.names ?? []) {
              if (!(n.name in mod.exports)) {
                fail("A4019", `Module '${ins.arg.path}' does not export '${n.name}'`, ins);
              }
              this.globals.define(n.alias, mod.exports[n.name], false);
            }
            stack.push(mod);
            break;
          }
          case Op.DECL_STRUCT:
            stack.push({ __structDecl: true, name: ins.arg.name, fields: ins.arg.fields });
            break;
          case Op.DECL_ENUM:
            stack.push({ __enumDecl: true, name: ins.arg.name, variants: ins.arg.variants });
            break;
          case Op.RETURN: return stack.pop() ?? null;
          default: fail("A7002", `Unknown opcode '${ins.op}'`, ins);
        }
      }
      return null;
    } catch (e) {
      if (e instanceof ReturnSignal) return e.value;
      if (e instanceof RangeError) {
        fail("A5006", "Call depth limit exceeded — possible infinite recursion", {});
      }
      throw e;
    } finally {
      ctx.callDepth--;
      if (chunkIndex !== this.compiled.main) ctx.functionDepth--;
    }
  }
}

export function runVM(source, optionsOrOutput) {
  const options = typeof optionsOrOutput === "function"
    ? { output: optionsOrOutput } : (optionsOrOutput ?? {});
  const { program, ctx } = prepareProgram(source, options);
  ctx.taskFactory = { makeTask: thunk => {
    const { makeTask } = taskModule;
    return makeTask(ctx, thunk);
  } };
  const compiled = compile(program);
  const vm = new VM(compiled, ctx);
  try {
    const result = vm.execute(compiled.main);
    for (const task of ctx.tasks) if (task.state === "pending") task.run();
    return result;
  } catch (e) {
    if (e instanceof BreakSignal || e instanceof ContinueSignal) {
      fail("A4014", "break/continue outside a loop", {});
    }
    throw e;
  }
}
import * as taskModule from "./interpreter.js";

export { tokenize, parse, applyManifest };
