// Alzaki debugger with breakpoints, stepping and locals inspection.
// The interpreter calls ctx.onStatement before each statement; the
// debugger pauses when a breakpoint line is hit or when stepping.
import { run } from "./interpreter.js";
import { display } from "./types.js";

export class DebugQuit extends Error {
  constructor() { super("debugger quit"); this.name = "DebugQuit"; }
}

function snapshotLocals(env) {
  const seen = new Map();
  for (let e = env; e; e = e.parent) {
    for (const [name, value] of e.vars) {
      if (seen.has(name) || e.__builtins?.has(name)) continue;
      if (typeof value === "function" || value?.__fn || value?.__vmfn ||
          value?.__structDecl || value?.__enumDecl || value?.__builtin) continue;
      seen.set(name, display(value));
    }
  }
  return Object.fromEntries(seen);
}

export function createDebugger(options = {}) {
  const breakpoints = new Set(options.breakpoints ?? []);
  let stepping = !!options.stepFirst;
  const pauses = [];
  const onStatement = (node, env) => {
    if (!stepping && !breakpoints.has(node.line)) return;
    const info = {
      line: node.line, column: node.column, kind: node.kind,
      locals: snapshotLocals(env),
    };
    pauses.push(info);
    const action = options.onPause ? options.onPause(info) : "continue";
    if (action === "quit") throw new DebugQuit();
    stepping = action === "step";
  };
  return {
    breakpoints, pauses, onStatement,
    addBreakpoint(line) { breakpoints.add(line); },
    removeBreakpoint(line) { breakpoints.delete(line); },
  };
}

export function runDebug(source, options = {}) {
  const dbg = createDebugger(options);
  try {
    const result = run(source, { ...options, onStatement: dbg.onStatement });
    return { result, pauses: dbg.pauses, aborted: false };
  } catch (e) {
    if (e instanceof DebugQuit) return { result: null, pauses: dbg.pauses, aborted: true };
    throw e;
  }
}
