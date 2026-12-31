// Alzaki language server (Phase 6): LSP over stdio.
// Supports initialize, textDocument/didOpen|didChange (diagnostics from the
// real type checker), hover for builtins/keywords, and completion.
import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { checkProgram, BUILTIN_SIGNATURES } from "./checker.js";
import { AlzakiError } from "./errors.js";
import { typeName } from "./types.js";

const KEYWORD_DOCS = {
  let: "Declare a mutable variable", const: "Declare an immutable variable",
  fn: "Declare a function", struct: "Declare a struct type",
  enum: "Declare an enum type", match: "Pattern matching expression",
  import: "Import a module", export: "Export a declaration from a module",
  async: "Async function — returns a Task", await: "Wait for a Task",
  permissions: "Declare the permissions this program needs (host must approve)",
};

export function diagnosticsFor(source) {
  try {
    checkProgram(parse(tokenize(source)));
    return [];
  } catch (e) {
    if (e instanceof AlzakiError) {
      const line = Math.max(0, (e.line ?? 1) - 1);
      const character = Math.max(0, (e.column ?? 1) - 1);
      return [{
        range: { start: { line, character }, end: { line, character: character + 1 } },
        severity: 1, code: e.code, source: "alzaki",
        message: e.hint ? `${e.message}\nHint: ${e.hint}` : e.message,
      }];
    }
    return [{
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      severity: 1, source: "alzaki", message: e.message,
    }];
  }
}

export function completionItems() {
  const items = [];
  for (const keyword of Object.keys(KEYWORD_DOCS)) {
    items.push({ label: keyword, kind: 14, detail: KEYWORD_DOCS[keyword] });
  }
  for (const [name, sig] of Object.entries(BUILTIN_SIGNATURES)) {
    items.push({
      label: name, kind: 3,
      detail: `${name}(${sig.params.map(typeName).join(", ")}) -> ${typeName(sig.returns)}`,
    });
  }
  for (const type of ["Number", "String", "Bool", "Array", "Option", "Result", "Map", "Task"]) {
    items.push({ label: type, kind: 25, detail: "Alzaki type" });
  }
  return items;
}

export function hoverFor(word) {
  if (KEYWORD_DOCS[word]) return `**${word}** — ${KEYWORD_DOCS[word]}`;
  const sig = BUILTIN_SIGNATURES[word];
  if (sig) {
    return `**${word}** \`(${sig.params.map(typeName).join(", ")}) -> ${typeName(sig.returns)}\`` +
      (sig.permission ? `\n\nRequires scoped ${sig.permission} permission (denied by default).` : "");
  }
  return null;
}

export function startLsp(input = process.stdin, output = process.stdout) {
  const documents = new Map();
  let buffer = Buffer.alloc(0);
  const send = message => {
    const body = JSON.stringify(message);
    output.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  const publishDiagnostics = uri => {
    send({
      jsonrpc: "2.0", method: "textDocument/publishDiagnostics",
      params: { uri, diagnostics: diagnosticsFor(documents.get(uri) ?? "") },
    });
  };
  input.on("data", chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const header = buffer.slice(0, headerEnd).toString();
      const length = Number(/Content-Length: (\d+)/i.exec(header)?.[1] ?? 0);
      if (buffer.length < headerEnd + 4 + length) break;
      const body = buffer.slice(headerEnd + 4, headerEnd + 4 + length).toString();
      buffer = buffer.slice(headerEnd + 4 + length);
      let message;
      try { message = JSON.parse(body); } catch { continue; }
      handle(message);
    }
  });
  function handle(message) {
    const { id, method, params } = message;
    if (method === "initialize") {
      send({
        jsonrpc: "2.0", id,
        result: {
          capabilities: {
            textDocumentSync: 1, hoverProvider: true,
            completionProvider: { triggerCharacters: ["."] },
          },
          serverInfo: { name: "alzaki-lsp", version: "0.7.0" },
        },
      });
    } else if (method === "textDocument/didOpen") {
      documents.set(params.textDocument.uri, params.textDocument.text);
      publishDiagnostics(params.textDocument.uri);
    } else if (method === "textDocument/didChange") {
      const text = params.contentChanges[params.contentChanges.length - 1]?.text ?? "";
      documents.set(params.textDocument.uri, text);
      publishDiagnostics(params.textDocument.uri);
    } else if (method === "textDocument/didClose") {
      documents.delete(params.textDocument.uri);
      send({
        jsonrpc: "2.0", method: "textDocument/publishDiagnostics",
        params: { uri: params.textDocument.uri, diagnostics: [] },
      });
    } else if (method === "textDocument/hover") {
      const text = documents.get(params.textDocument.uri) ?? "";
      const line = text.split("\n")[params.position.line] ?? "";
      const word = wordAt(line, params.position.character);
      const hover = word ? hoverFor(word) : null;
      send({
        jsonrpc: "2.0", id,
        result: hover ? { contents: { kind: "markdown", value: hover } } : null,
      });
    } else if (method === "textDocument/completion") {
      send({ jsonrpc: "2.0", id, result: completionItems() });
    } else if (method === "shutdown") {
      send({ jsonrpc: "2.0", id, result: null });
    } else if (method === "exit") {
      process.exit(0);
    } else if (id !== undefined) {
      send({ jsonrpc: "2.0", id, result: null });
    }
  }
  return { documents };
}

function wordAt(line, character) {
  const isWord = c => /[A-Za-z0-9_]/.test(c ?? "");
  let start = character, end = character;
  while (start > 0 && isWord(line[start - 1])) start--;
  while (end < line.length && isWord(line[end])) end++;
  return end > start ? line.slice(start, end) : null;
}
