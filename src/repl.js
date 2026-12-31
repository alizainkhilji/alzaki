#!/usr/bin/env node
import { createInterface } from "node:readline";
import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { checkProgram } from "./checker.js";
import { evaluate, createGlobalEnv, DEFAULT_LIMITS, DEFAULT_PERMISSIONS } from "./interpreter.js";
import { AlzakiError } from "./errors.js";

// Interactive shell. Each line is type-checked, then run in the same secure
// runtime as files: no filesystem/network/system access, resource limits on.
export function startRepl() {
  const ctx = {
    output: console.log,
    limits: { ...DEFAULT_LIMITS },
    permissions: { ...DEFAULT_PERMISSIONS },
    steps: 0, callDepth: 0, outputLines: 0,
  };
  const env = createGlobalEnv(ctx);
  const known = {};
  console.log("Alzaki REPL — type statements ending with ;  (Ctrl+C to exit)");
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "alzaki> " });
  rl.prompt();
  rl.on("line", line => {
    const source = line.trim();
    if (source) {
      ctx.steps = 0;
      try {
        const program = parse(tokenize(source));
        checkProgram(program, known);
        const result = evaluate(program, env, ctx);
        for (const stmt of program.body) {
          if (stmt.kind === "let") {
            known[stmt.name] = { type: stmt.type ?? "Any", mutable: stmt.mutable };
          }
        }
        if (result !== null && result !== undefined && typeof result !== "object") {
          console.log(result);
        }
      } catch (e) {
        console.error(e instanceof AlzakiError ? e.format(source, "<repl>") : `Error: ${e.message}`);
      }
    }
    rl.prompt();
  });
  return rl;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  startRepl();
}
