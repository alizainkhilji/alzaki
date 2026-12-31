// Alzaki formatter (Phase 6): AST -> canonical source.
// Formatting is idempotent, preserves program meaning, and preserves
// comments (standalone comments keep their place before the next
// statement; trailing comments stay on their statement's line).
import { tokenize, collectComments } from "./lexer.js";
import { parse } from "./parser.js";
import { typeName } from "./types.js";

export function formatSource(source) {
  const program = parse(tokenize(source));
  return formatProgram(program, collectComments(source));
}
export function formatProgram(program, comments = []) {
  const state = { comments: [...comments], index: 0 };
  const parts = program.body.map(stmt => formatStatement(stmt, 0, state));
  const rest = state.comments.slice(state.index).map(c => c.text);
  return [...parts, ...rest].join("\n") + "\n";
}
function takeCommentsBefore(state, line, depth) {
  if (!state) return [];
  const out = [];
  while (state.index < state.comments.length &&
         state.comments[state.index].line < line) {
    const c = state.comments[state.index++];
    out.push(ind(depth) + c.text.split("\n").join("\n" + ind(depth)));
  }
  return out;
}
function takeTrailingComment(state, line) {
  if (!state) return "";
  const c = state.comments[state.index];
  if (c && c.line === line) { state.index++; return "  " + c.text; }
  return "";
}
const ind = n => "  ".repeat(n);

function formatBlock(block, depth, state) {
  if (!block.body.length) return "{}";
  const inner = block.body.map(s => formatStatement(s, depth + 1, state)).join("\n");
  return `{\n${inner}\n${ind(depth)}}`;
}
function typeParams(tp) { return tp?.length ? `<${tp.join(", ")}>` : ""; }
function params(ps) {
  return ps.map(p => p.type ? `${p.name}: ${typeName(p.type)}` : p.name).join(", ");
}

export function formatStatement(node, depth = 0, state = null) {
  const before = takeCommentsBefore(state, node.line ?? Infinity, depth);
  const body = formatStatementInner(node, depth, state);
  const trailing = takeTrailingComment(state, node.line);
  return [...before, body + trailing].join("\n");
}
function formatStatementInner(node, depth = 0, state = null) {
  const pad = ind(depth);
  const exp = node.exported ? "export " : "";
  switch (node.kind) {
    case "permissions": {
      const lines = Object.entries(node.manifest).map(([cap, req]) =>
        `${ind(depth + 1)}${cap}: ${req.level}${req.scope ? `(${JSON.stringify(req.scope)})` : ""};`);
      return `${pad}permissions {\n${lines.join("\n")}\n${pad}}`;
    }
    case "import":
      return node.alias
        ? `${pad}import ${JSON.stringify(node.path)} as ${node.alias};`
        : `${pad}import { ${node.names.map(n =>
            n.alias === n.name ? n.name : `${n.name} as ${n.alias}`).join(", ")} } from ${JSON.stringify(node.path)};`;
    case "struct":
      return `${pad}${exp}struct ${node.name}${typeParams(node.typeParams)} {\n${
        node.fields.map(f => `${ind(depth + 1)}${f.name}${f.type ? `: ${typeName(f.type)}` : ""}`).join(",\n")
      }\n${pad}}`;
    case "enum":
      return `${pad}${exp}enum ${node.name}${typeParams(node.typeParams)} {\n${
        node.variants.map(v => `${ind(depth + 1)}${v.name}${
          v.types.length ? `(${v.types.map(typeName).join(", ")})` : ""}`).join(",\n")
      }\n${pad}}`;
    case "let": {
      if (node.value.kind === "function" && !node.mutable) {
        return `${pad}${exp}${formatFunction(node.value, node.name, depth, state)}`;
      }
      return `${pad}${exp}${node.mutable ? "let" : "const"} ${node.name}${
        node.type ? `: ${typeName(node.type)}` : ""} = ${formatExpression(node.value, depth)};`;
    }
    case "assign":
      return `${pad}${formatExpression(node.target, depth)} = ${formatExpression(node.value, depth)};`;
    case "if": {
      let out = `${pad}if (${formatExpression(node.cond, depth)}) ${formatBlock(node.thenBranch, depth, state)}`;
      if (node.elseBranch) out += ` else ${formatBlock(node.elseBranch, depth, state)}`;
      return out;
    }
    case "while":
      return `${pad}while (${formatExpression(node.cond, depth)}) ${formatBlock(node.body, depth, state)}`;
    case "for":
      return `${pad}for ${node.name} in ${formatExpression(node.iterable, depth)} ${formatBlock(node.body, depth, state)}`;
    case "break": case "continue": return `${pad}${node.kind};`;
    case "return":
      return `${pad}return${node.value ? ` ${formatExpression(node.value, depth)}` : ""};`;
    case "print":
      return `${pad}print(${formatExpression(node.value, depth)});`;
    case "expr":
      return `${pad}${formatExpression(node.value, depth)};`;
    case "block":
      return `${pad}${formatBlock(node, depth, state)}`;
    default:
      return `${pad}/* ${node.kind} */`;
  }
}

function formatFunction(fn, name, depth, state = null) {
  const head = `${fn.async ? "async " : ""}fn${name ? ` ${name}` : ""}${
    typeParams(fn.typeParams)}(${params(fn.params)})${
    fn.returnType ? ` -> ${typeName(fn.returnType)}` : ""}`;
  return `${head} ${formatBlock(fn.body, depth, state)}`;
}

const PRECEDENCE = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, ">": 4,
  "<=": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6 };

export function formatExpression(node, depth = 0, parentPrec = 0) {
  switch (node.kind) {
    case "literal":
      return typeof node.value === "string" ? JSON.stringify(node.value)
        : node.value === null ? "null" : String(node.value);
    case "variable": return node.name;
    case "array": return `[${node.items.map(i => formatExpression(i, depth)).join(", ")}]`;
    case "map":
      return `{${node.entries.map(e =>
        `${JSON.stringify(e.key)}: ${formatExpression(e.value, depth)}`).join(", ")}}`;
    case "structLiteral":
      return `${node.name} { ${node.fields.map(f =>
        `${f.name}: ${formatExpression(f.value, depth)}`).join(", ")} }`;
    case "member": return `${formatExpression(node.object, depth, 8)}.${node.name}`;
    case "index":
      return `${formatExpression(node.object, depth, 8)}[${formatExpression(node.index, depth)}]`;
    case "call":
      return `${formatExpression(node.callee, depth, 8)}(${
        node.args.map(a => formatExpression(a, depth)).join(", ")})`;
    case "function": return formatFunction(node, null, depth);
    case "unary": return `${node.op}${formatExpression(node.value, depth, 7)}`;
    case "await": return `await ${formatExpression(node.value, depth, 7)}`;
    case "propagate": return `${formatExpression(node.value, depth, 8)}?`;
    case "binary": {
      const prec = PRECEDENCE[node.op] ?? 0;
      const text = `${formatExpression(node.left, depth, prec)} ${node.op} ${
        formatExpression(node.right, depth, prec + 1)}`;
      return prec < parentPrec ? `(${text})` : text;
    }
    case "match": {
      const arms = node.arms.map(arm => {
        const body = arm.body.expression
          ? formatExpression(arm.body.expression, depth + 1)
          : formatBlock(arm.body, depth + 1);
        return `${ind(depth + 1)}${formatPattern(arm.pattern)} => ${body}`;
      }).join(",\n");
      return `match ${formatExpression(node.subject, depth)} {\n${arms}\n${ind(depth)}}`;
    }
    default: return `/* ${node.kind} */`;
  }
}
function formatPattern(pattern) {
  switch (pattern.kind) {
    case "patternWildcard": return "_";
    case "patternLiteral":
      return typeof pattern.value === "string" ? JSON.stringify(pattern.value)
        : pattern.value === null ? "null" : String(pattern.value);
    case "patternBind": return pattern.name;
    case "patternVariant": {
      const name = pattern.enumName ? `${pattern.enumName}.${pattern.variant}` : pattern.variant;
      return pattern.bindings.length
        ? `${name}(${pattern.bindings.map(formatPattern).join(", ")})` : name;
    }
    default: return "_";
  }
}
