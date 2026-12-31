#!/usr/bin/env node
// Alzaki command line interface.
//
//   alzaki run <file.alz>     type-check and run a program in the secure runtime
//   alzaki check <file.alz>   type-check only, do not run
//   alzaki test                run the language test suite
//   alzaki repl                interactive shell
//   alzaki --help | --version
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { run, check } from "./interpreter.js";
import { AlzakiError } from "./errors.js";
import { startRepl } from "./repl.js";

export const VERSION = "0.1.0";

const HELP = `Alzaki ${VERSION} — a smart, secure, AI-ready programming language (Phase 1)

Usage:
  alzaki run <file.alz> [--max-steps N] [--max-depth N]
  alzaki check <file.alz>
  alzaki test
  alzaki repl
  alzaki --help
  alzaki --version

Programs run secure by default: no filesystem, network or system access,
with step, loop, call-depth and output limits. See docs/BLUEPRINT.md.`;

function readProgram(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    console.error(`alzaki: cannot read file '${file}'`);
    process.exit(1);
  }
}

function reportError(error, source, file) {
  if (error instanceof AlzakiError) console.error(error.format(source, file));
  else console.error(`alzaki: ${error.message}`);
  process.exit(1);
}

function parseLimits(args) {
  const limits = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--max-steps") limits.maxSteps = Number(args[++i]);
    else if (args[i] === "--max-depth") limits.maxCallDepth = Number(args[++i]);
    else {
      console.error(`alzaki: unknown option '${args[i]}'\n\n${HELP}`);
      process.exit(1);
    }
  }
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isFinite(value) || value <= 0) {
      console.error(`alzaki: ${key} must be a positive number`);
      process.exit(1);
    }
  }
  return limits;
}

export function main(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;

  if (!command || command === "--help" || command === "-h" || command === "help") {
    console.log(HELP);
    return;
  }
  if (command === "--version" || command === "-v" || command === "version") {
    console.log(`alzaki ${VERSION}`);
    return;
  }
  if (command === "repl") {
    startRepl();
    return;
  }
  if (command === "test") {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    const result = spawnSync(process.execPath, ["--test"], {
      cwd: root, stdio: "inherit",
    });
    process.exit(result.status ?? 1);
  }
  if (command === "run" || command === "check") {
    const file = rest[0];
    if (!file) {
      console.error(`alzaki: ${command} needs a file\n\n${HELP}`);
      process.exit(1);
    }
    const source = readProgram(file);
    try {
      if (command === "check") {
        check(source);
        console.log(`${file}: type check passed`);
      } else {
        run(source, { limits: parseLimits(rest.slice(1)) });
      }
    } catch (error) {
      reportError(error, source, file);
    }
    return;
  }
  // Backwards compatible: `zain file.alz` runs the file.
  if (command.endsWith(".alz") || command.endsWith(".mini")) {
    const source = readProgram(command);
    try { run(source); } catch (error) { reportError(error, source, command); }
    return;
  }
  console.error(`alzaki: unknown command '${command}'\n\n${HELP}`);
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
