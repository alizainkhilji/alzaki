// Structured diagnostics for Alzaki.
// Every error carries a stable code plus line/column so editors, the CLI and
// AI assistants can point at the exact source location.
export class AlzakiError extends Error {
  constructor(code, message, pos = {}, hint = null) {
    super(message);
    this.name = "AlzakiError";
    this.code = code;
    this.line = pos.line ?? null;
    this.column = pos.column ?? null;
    this.hint = hint;
  }
  format(source = null, filename = "<alzaki>") {
    const where = this.line != null
      ? `${filename}:${this.line}${this.column != null ? `:${this.column}` : ""}`
      : filename;
    let out = `${where}  error[${this.code}]: ${this.message}`;
    if (source && this.line != null) {
      const text = source.split("\n")[this.line - 1];
      if (text !== undefined) {
        out += `\n  ${text}\n  ${" ".repeat(Math.max(0, (this.column ?? 1) - 1))}^`;
      }
    }
    if (this.hint) out += `\n  hint: ${this.hint}`;
    return out;
  }
}
export function fail(code, message, pos, hint) {
  throw new AlzakiError(code, message, pos, hint);
}
