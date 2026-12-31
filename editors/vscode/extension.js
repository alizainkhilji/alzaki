// Alzaki VS Code extension: run/check commands + LSP client.
// The language server is the Alzaki CLI itself (`alzaki lsp`), speaking
// JSON-RPC over stdio. No extra dependency is bundled: if the CLI is not
// installed, highlighting and snippets still work and the commands explain
// what to install instead of failing silently.
const vscode = require("vscode");
const { spawn } = require("child_process");

let server = null;
let nextId = 1;
const pending = new Map();
let buffer = Buffer.alloc(0);
let onDiagnostics = null;

function cliPath() {
  return vscode.workspace.getConfiguration("alzaki").get("cliPath") || "alzaki";
}

function runInTerminal(args) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "alzaki") {
    vscode.window.showWarningMessage("Open an .alz file first.");
    return;
  }
  editor.document.save();
  const terminal = vscode.window.createTerminal("Alzaki");
  terminal.show();
  terminal.sendText(`${cliPath()} ${args} "${editor.document.fileName}"`);
}

function send(message) {
  if (!server || server.killed) return;
  const body = JSON.stringify(message);
  server.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
}

function request(method, params) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send({ jsonrpc: "2.0", id, method, params });
    setTimeout(() => {
      if (pending.delete(id)) reject(new Error("Alzaki LSP timed out"));
    }, 5000);
  });
}

function handleData(chunk) {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const headerEnd = buffer.indexOf("\r\n\r\n");
    if (headerEnd < 0) return;
    const header = buffer.slice(0, headerEnd).toString("utf8");
    const match = /Content-Length: (\d+)/i.exec(header);
    if (!match) { buffer = buffer.slice(headerEnd + 4); continue; }
    const length = Number(match[1]);
    if (buffer.length < headerEnd + 4 + length) return;
    const body = buffer.slice(headerEnd + 4, headerEnd + 4 + length).toString("utf8");
    buffer = buffer.slice(headerEnd + 4 + length);
    let message;
    try { message = JSON.parse(body); } catch { continue; }
    if (message.method === "textDocument/publishDiagnostics" && onDiagnostics) {
      onDiagnostics(message.params);
    } else if (message.id !== undefined && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    }
  }
}

function startServer(context) {
  const enabled = vscode.workspace.getConfiguration("alzaki")
    .get("enableLanguageServer");
  if (!enabled) return;
  server = spawn(cliPath(), ["lsp"], { stdio: ["pipe", "pipe", "pipe"] });
  server.stdout.on("data", handleData);
  server.on("error", () => {
    vscode.window.showWarningMessage(
      "Alzaki CLI not found. Install it (npm link in the Alzaki repo) " +
      "or set alzaki.cliPath. Highlighting and snippets still work.");
    server = null;
  });
  request("initialize", { processId: process.pid, capabilities: {} })
    .then(() => send({ jsonrpc: "2.0", method: "initialized", params: {} }))
    .catch(() => {});

  const diagnostics = vscode.languages.createDiagnosticCollection("alzaki");
  context.subscriptions.push(diagnostics);

  onDiagnostics = params => {
    const uri = vscode.Uri.parse(params.uri);
    const items = (params.diagnostics ?? []).map(d => {
      const range = new vscode.Range(
        d.range.start.line, d.range.start.character,
        d.range.end.line, d.range.end.character);
      const diag = new vscode.Diagnostic(
        range, d.message, vscode.DiagnosticSeverity.Error);
      diag.source = "alzaki";
      return diag;
    });
    diagnostics.set(uri, items);
  };
  const opened = new Set();
  function refresh(document) {
    if (document.languageId !== "alzaki" || !server) return;
    const uri = document.uri.toString();
    if (!opened.has(uri)) {
      opened.add(uri);
      send({ jsonrpc: "2.0", method: "textDocument/didOpen", params: {
        textDocument: { uri, languageId: "alzaki", version: 1, text: document.getText() },
      }});
    } else {
      send({ jsonrpc: "2.0", method: "textDocument/didChange", params: {
        textDocument: { uri },
        contentChanges: [{ text: document.getText() }],
      }});
    }
  }

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidSaveTextDocument(refresh),
    vscode.workspace.onDidChangeTextDocument(e => refresh(e.document)),
    vscode.languages.registerHoverProvider("alzaki", {
      async provideHover(document, position) {
        if (!server) return null;
        try {
          const result = await request("textDocument/hover", {
            textDocument: { uri: document.uri.toString() },
            position: { line: position.line, character: position.character },
          });
          const value = result?.contents?.value;
          return value ? new vscode.Hover(new vscode.MarkdownString(value)) : null;
        } catch { return null; }
      },
    }),
    vscode.languages.registerCompletionItemProvider("alzaki", {
      async provideCompletionItems() {
        if (!server) return [];
        try {
          const result = await request("textDocument/completion", {});
          return (result ?? []).map(item => {
            const completion = new vscode.CompletionItem(
              item.label, vscode.CompletionItemKind.Function);
            completion.detail = item.detail;
            return completion;
          });
        } catch { return []; }
      },
    }),
  );
  vscode.workspace.textDocuments.forEach(refresh);
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand("alzaki.runFile", () => runInTerminal("run")),
    vscode.commands.registerCommand("alzaki.checkFile", () => runInTerminal("check")),
  );
  startServer(context);
}

function deactivate() {
  if (server && !server.killed) {
    send({ jsonrpc: "2.0", method: "shutdown", params: null });
    server.kill();
    server = null;
  }
}

module.exports = { activate, deactivate };
