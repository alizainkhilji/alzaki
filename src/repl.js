#!/usr/bin/env node
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { evaluate, createGlobalEnv } from "./interpreter.js";
const env = createGlobalEnv();
function exec(source) {
  try { const result = evaluate(parse(tokenize(source)), env);
    if (result !== null && result !== undefined && typeof result !== "object") console.log(result);
  } catch (e) { console.error("Error:", e.message); }
}
if (process.argv[2]) exec(readFileSync(process.argv[2], "utf8"));
else {
  console.log("Mini Language REPL — type statements ending with ;  (Ctrl+C to exit)");
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "mini> " });
  rl.prompt();
  rl.on("line", line => { if (line.trim()) exec(line); rl.prompt(); });
}
