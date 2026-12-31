const KEYWORDS = new Set(["let","fn","if","else","while","return","true","false","null","print"]);
export function tokenize(source) {
  const tokens = []; let i = 0, line = 1;
  const isDigit = c => c >= "0" && c <= "9";
  const isAlpha = c => /[A-Za-z_]/.test(c);
  while (i < source.length) {
    const c = source[i];
    if (c === "\n") { line++; i++; continue; }
    if (" \t\r".includes(c)) { i++; continue; }
    if (c === "/" && source[i+1] === "/") { while (i < source.length && source[i] !== "\n") i++; continue; }
    if (isDigit(c)) {
      let text = "";
      while (i < source.length && (isDigit(source[i]) || source[i] === ".")) text += source[i++];
      tokens.push({ type: "number", value: Number(text), line }); continue;
    }
    if (c === '"') {
      let text = ""; i++;
      while (i < source.length && source[i] !== '"') {
        if (source[i] === "\\" && source[i+1] === "n") { text += "\n"; i += 2; }
        else text += source[i++];
      }
      if (i >= source.length) throw new Error(`Unterminated string at line ${line}`);
      i++; tokens.push({ type: "string", value: text, line }); continue;
    }
    if (isAlpha(c)) {
      let text = "";
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) text += source[i++];
      tokens.push({ type: KEYWORDS.has(text) ? text : "ident", value: text, line }); continue;
    }
    const two = source.slice(i, i + 2);
    if (["==","!=","<=",">=","&&","||"].includes(two)) { tokens.push({ type: two, value: two, line }); i += 2; continue; }
    if ("+-*/%(){}[],;=<>!".includes(c)) { tokens.push({ type: c, value: c, line }); i++; continue; }
    throw new Error(`Unexpected character '${c}' at line ${line}`);
  }
  tokens.push({ type: "eof", value: null, line });
  return tokens;
}
