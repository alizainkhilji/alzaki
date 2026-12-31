import { fail } from "./errors.js";

const KEYWORDS = new Set([
  "let", "const", "fn", "if", "else", "while", "return",
  "true", "false", "null", "print",
  "struct", "enum", "match", "import", "export", "as", "from",
  "async", "await", "for", "in", "break", "continue", "permissions",
]);

// Source text -> tokens. Every token carries line AND column so diagnostics
// can underline the exact character that caused a problem.
export function tokenize(source) {
  const tokens = [];
  let i = 0, line = 1, column = 1;
  const isDigit = c => c >= "0" && c <= "9";
  const isAlpha = c => /[A-Za-z_]/.test(c);
  const pos = () => ({ line, column });
  const advance = (n = 1) => {
    for (let k = 0; k < n; k++) {
      if (source[i] === "\n") { line++; column = 1; } else column++;
      i++;
    }
  };

  while (i < source.length) {
    const c = source[i];
    if (c === "\n" || c === " " || c === "\t" || c === "\r") { advance(); continue; }

    if (c === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") advance();
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      const start = pos();
      advance(2);
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) advance();
      if (i >= source.length) fail("A1001", "Unterminated block comment", start, "Close the comment with */");
      advance(2);
      continue;
    }

    if (isDigit(c)) {
      const start = pos();
      let text = "", dots = 0;
      while (i < source.length && (isDigit(source[i]) ||
          (source[i] === "." && isDigit(source[i + 1])))) {
        if (source[i] === ".") dots++;
        text += source[i]; advance();
      }
      if (dots > 1) fail("A1002", `Invalid number '${text}'`, start, "A number may contain at most one decimal point");
      tokens.push({ type: "number", value: Number(text), ...start });
      continue;
    }

    if (c === '"') {
      const start = pos();
      let text = "";
      advance();
      while (i < source.length && source[i] !== '"') {
        if (source[i] === "\n") fail("A1003", "Unterminated string", start, "Close the string with a double quote on the same line");
        if (source[i] === "\\") {
          const esc = source[i + 1];
          const map = { n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\" };
          if (!(esc in map)) fail("A1004", `Unknown escape sequence '\\${esc ?? ""}'`, pos(), "Supported escapes: \\n \\t \\r \\\" \\\\");
          text += map[esc]; advance(2);
        } else { text += source[i]; advance(); }
      }
      if (i >= source.length) fail("A1003", "Unterminated string", start, "Close the string with a double quote");
      advance();
      tokens.push({ type: "string", value: text, ...start });
      continue;
    }

    if (isAlpha(c)) {
      const start = pos();
      let text = "";
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) { text += source[i]; advance(); }
      tokens.push({ type: KEYWORDS.has(text) ? text : "ident", value: text, ...start });
      continue;
    }

    const two = source.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||", "->", "=>", "+=", "-=", "*=", "/="].includes(two)) {
      tokens.push({ type: two, value: two, ...pos() }); advance(2); continue;
    }
    if ("+-*/%(){}[],;=<>!:.?".includes(c)) {
      tokens.push({ type: c, value: c, ...pos() }); advance(); continue;
    }
    fail("A1005", `Unexpected character '${c}'`, pos());
  }
  tokens.push({ type: "eof", value: null, line, column });
  return tokens;
}

// Extract comments with positions, respecting string literals, so the
// formatter can preserve them.
export function collectComments(source) {
  const comments = [];
  let i = 0, line = 1, column = 1;
  const adv = (n = 1) => { for (let k = 0; k < n; k++) {
    if (source[i] === "\n") { line++; column = 1; } else column++; i++; } };
  while (i < source.length) {
    const c = source[i];
    if (c === '"') { adv(); while (i < source.length && source[i] !== '"') {
      if (source[i] === "\\") adv(2); else adv(); } if (i < source.length) adv(); continue; }
    if (c === "/" && source[i + 1] === "/") {
      const start = { line, column }; let text = "";
      while (i < source.length && source[i] !== "\n") { text += source[i]; adv(); }
      comments.push({ text: text.trimEnd(), ...start, endLine: line }); continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      const start = { line, column }; let text = "";
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        text += source[i]; adv(); }
      if (i < source.length) { text += "*/"; adv(2); }
      comments.push({ text, ...start, endLine: line }); continue;
    }
    adv();
  }
  return comments;
}
