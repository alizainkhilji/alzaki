// Alzaki linter + security scanner (Phases 4/6).
// lint: code-quality warnings. audit: capability/security findings.
import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { BUILTIN_SIGNATURES } from "./checker.js";

const CAPABILITY_BUILTINS = {
  readFile: "filesystem", writeFile: "filesystem", listDir: "filesystem",
  fileExists: "filesystem", appendFile: "filesystem", deleteFile: "filesystem",
  fetch: "network", httpGet: "network", exec: "system", env: "system",
};

function walk(node, visit, parent = null) {
  if (!node || typeof node !== "object") return;
  if (node.kind) visit(node, parent);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(v => walk(v, visit, node));
    else if (value && typeof value === "object") walk(value, visit, node);
  }
}

export function lintSource(source) {
  const program = parse(tokenize(source));
  const warnings = [];
  const declared = new Map(); // name -> node
  const used = new Set();
  walk(program, node => {
    if (node.kind === "let") declared.set(node.name, node);
    if (node.kind === "variable") used.add(node.name);
    if (node.kind === "struct" && !/^[A-Z]/.test(node.name)) {
      warnings.push(warn("L001", `Struct name '${node.name}' should start with a capital letter`, node));
    }
    if (node.kind === "enum" && !/^[A-Z]/.test(node.name)) {
      warnings.push(warn("L002", `Enum name '${node.name}' should start with a capital letter`, node));
    }
    if (node.kind === "let" && node.name in BUILTIN_SIGNATURES) {
      warnings.push(warn("L003", `'${node.name}' shadows a built-in function`, node));
    }
    if (node.kind === "while" && node.cond.kind === "literal" && node.cond.value === true) {
      let hasBreak = false;
      walk(node.body, inner => { if (inner.kind === "break") hasBreak = true; });
      if (!hasBreak) {
        warnings.push(warn("L004",
          "while (true) with no break — the runtime step limit will stop this program", node));
      }
    }
    if (node.kind === "block") {
      let returned = false;
      for (const stmt of node.body) {
        if (returned) {
          warnings.push(warn("L005", "Unreachable code after return", stmt));
          break;
        }
        if (stmt.kind === "return") returned = true;
      }
      if (node.body.length === 0) {
        warnings.push(warn("L006", "Empty block", node));
      }
    }
    if (node.kind === "binary" && (node.op === "==" || node.op === "!=") &&
        (node.left.kind === "literal" && node.right.kind === "literal")) {
      warnings.push(warn("L007", "Comparison of two literals is always the same result", node));
    }
  });
  for (const [name, node] of declared) {
    if (!used.has(name) && !node.exported && !name.startsWith("_")) {
      warnings.push(warn("L008", `'${name}' is declared but never used`, node));
    }
  }
  return warnings.sort((a, b) => a.line - b.line || a.column - b.column);
}

export function auditSource(source) {
  const program = parse(tokenize(source));
  const findings = [];
  let hasManifest = false;
  walk(program, node => {
    if (node.kind === "permissions") {
      hasManifest = true;
      for (const [cap, req] of Object.entries(node.manifest)) {
        if (req.level !== "none") {
          findings.push({
            code: "S001", severity: "info",
            message: `Declares ${cap} permission (${req.level}${req.scope ? ` ${req.scope}` : ""}) — host approval required`,
            line: node.line, column: node.column,
          });
        }
      }
    }
    if (node.kind === "call" && node.callee.kind === "variable" &&
        node.callee.name in CAPABILITY_BUILTINS) {
      const cap = CAPABILITY_BUILTINS[node.callee.name];
      findings.push({
        code: "S002", severity: cap === "system" ? "high" : "medium",
        message: `Uses ${node.callee.name}() — needs scoped ${cap} permission, denied by default`,
        line: node.line, column: node.column,
      });
    }
    if (node.kind === "import") {
      findings.push({
        code: "S003", severity: "info",
        message: `Imports module '${node.path}' — verify its integrity before trusting it`,
        line: node.line, column: node.column,
      });
    }
  });
  if (!hasManifest && findings.some(f => f.code === "S002")) {
    findings.push({
      code: "S004", severity: "low",
      message: "Program uses capabilities but declares no permission manifest",
      line: 1, column: 1,
    });
  }
  return findings.sort((a, b) => a.line - b.line || a.column - b.column);
}

function warn(code, message, node) {
  return { code, message, line: node.line ?? 1, column: node.column ?? 1 };
}
