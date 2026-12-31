// Alzaki type vocabulary, shared by the checker and the runtime.
// A type is a string ("Number", a struct/enum name, generic "T") or:
//   { kind:"function", params, returns, typeParams }
//   { kind:"generic", name, args }   Option<Number>, Box<String>
//   { kind:"array", element }        Array<Number>
export const ANY = "Any";
export function fnType(params, returns, typeParams = []) {
  return { kind: "function", params, returns, typeParams };
}
export function genericType(name, args = []) {
  if (name === "Array" && args.length === 1) return { kind: "array", element: args[0] };
  return { kind: "generic", name, args };
}
export function typeName(type) {
  if (type == null) return ANY;
  if (typeof type === "string") return type;
  if (type.kind === "function") {
    const tp = type.typeParams?.length ? `<${type.typeParams.join(", ")}>` : "";
    return `fn${tp}(${type.params.map(typeName).join(", ")}) -> ${typeName(type.returns)}`;
  }
  if (type.kind === "array") return `Array<${typeName(type.element)}>`;
  if (type.kind === "generic") return type.args.length
    ? `${type.name}<${type.args.map(typeName).join(", ")}>` : type.name;
  return ANY;
}
export function isAssignable(expected, actual) {
  if (expected == null || actual == null) return true;
  if (expected === ANY || actual === ANY) return true;
  if (typeof expected === "string" && typeof actual === "string") return expected === actual;
  if (expected?.kind === "function" && actual?.kind === "function") {
    return expected.params.length === actual.params.length &&
      expected.params.every((p, i) => isAssignable(p, actual.params[i])) &&
      isAssignable(expected.returns, actual.returns);
  }
  if (expected === "Function" && actual?.kind === "function") return true;
  if (expected?.kind === "array") {
    if (actual === "Array") return true;
    return actual?.kind === "array" && isAssignable(expected.element, actual.element);
  }
  if (expected === "Array" && actual?.kind === "array") return true;
  if (expected?.kind === "generic" && actual?.kind === "generic") {
    return expected.name === actual.name && expected.args.length === actual.args.length &&
      expected.args.every((a, i) => isAssignable(a, actual.args[i]));
  }
  if (expected?.kind === "generic" && expected.name === "Option" && actual === "Null") return true;
  if (expected?.kind === "generic" && typeof actual === "string" && expected.name === actual) return true;
  return false;
}
export function substitute(type, map) {
  if (typeof type === "string") return map[type] ?? type;
  if (type?.kind === "function") return fnType(
    type.params.map(p => substitute(p, map)), substitute(type.returns, map), []);
  if (type?.kind === "array") return { kind: "array", element: substitute(type.element, map) };
  if (type?.kind === "generic") return {
    kind: "generic", name: type.name, args: type.args.map(a => substitute(a, map)) };
  return type;
}
export function inferGenerics(pattern, actual, typeParams, map) {
  if (typeof pattern === "string" && typeParams.includes(pattern)) {
    if (actual === ANY || actual == null) return true;
    if (map[pattern] && !isAssignable(map[pattern], actual) &&
        !isAssignable(actual, map[pattern])) return false;
    if (!map[pattern]) map[pattern] = actual;
    return true;
  }
  if (pattern?.kind === "array" && actual?.kind === "array")
    return inferGenerics(pattern.element, actual.element, typeParams, map);
  if (pattern?.kind === "generic" && actual?.kind === "generic" && pattern.name === actual.name)
    return pattern.args.every((a, i) => inferGenerics(a, actual.args[i], typeParams, map));
  return true;
}
export function runtimeType(value) {
  if (value === null || value === undefined) return "Null";
  if (Array.isArray(value)) return "Array";
  if (typeof value === "number") return "Number";
  if (typeof value === "string") return "String";
  if (typeof value === "boolean") return "Bool";
  if (typeof value === "function" || value?.__fn || value?.__builtin) return "Function";
  if (value?.__struct) return value.__struct;
  if (value?.__enum) return value.__enum;
  if (value?.__option) return "Option";
  if (value?.__result) return "Result";
  if (value?.__task) return "Task";
  if (value?.__channel) return "Channel";
  if (value?.__module) return "Module";
  if (typeof value === "object") return "Map";
  return ANY;
}
export function matchesAnnotation(annotation, value) {
  if (!annotation || annotation === ANY) return true;
  if (typeof annotation === "string") {
    if (/^[A-Z]$/.test(annotation)) return true; // generic parameter, checked statically
    return runtimeType(value) === annotation;
  }
  if (annotation.kind === "array") return Array.isArray(value) &&
    value.every(v => matchesAnnotation(annotation.element, v));
  if (annotation.kind === "generic") {
    if (annotation.name === "Option") return !!value?.__option || value === null;
    if (annotation.name === "Result") return !!value?.__result;
    return runtimeType(value) === annotation.name;
  }
  if (annotation.kind === "function") return runtimeType(value) === "Function";
  return true;
}
export function display(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return `[${value.map(display).join(", ")}]`;
  if (value.__option) return value.some ? `Some(${display(value.value)})` : "None";
  if (value.__result) return value.ok ? `Ok(${display(value.value)})` : `Err(${display(value.value)})`;
  if (value.__struct) return `${value.__struct} { ${
    Object.entries(value.fields).map(([k, v]) => `${k}: ${display(v)}`).join(", ")} }`;
  if (value.__enum) return value.args.length
    ? `${value.__enum}.${value.variant}(${value.args.map(display).join(", ")})`
    : `${value.__enum}.${value.variant}`;
  if (value.__task) return `<task ${value.state}>`;
  if (value.__channel) return `<channel ${value.queue.length} queued>`;
  if (value.__module) return `<module ${value.name}>`;
  if (value.__fn || typeof value === "function") return "<function>";
  if (typeof value === "object") return `{${Object.entries(value)
    .map(([k, v]) => `${JSON.stringify(k)}: ${display(v)}`).join(", ")}}`;
  return String(value);
}
export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a == null || b == null) return false;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  if (typeof a === "object") {
    const ka = Object.keys(a).filter(k => !k.startsWith("__") || k === "__struct" || k === "__enum" || k === "__option" || k === "__result");
    const kb = Object.keys(b).filter(k => !k.startsWith("__") || k === "__struct" || k === "__enum" || k === "__option" || k === "__result");
    return ka.length === kb.length && ka.every(k => deepEqual(a[k], b[k]));
  }
  return false;
}
