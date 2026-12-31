// Alzaki type vocabulary, shared by the checker and the runtime.
export const ANY = "Any";

export function typeName(type) {
  if (typeof type === "string") return type;
  if (type && type.kind === "function") {
    const params = type.params.map(typeName).join(", ");
    return `fn(${params}) -> ${typeName(type.returns)}`;
  }
  return ANY;
}

export function fnType(params, returns) {
  return { kind: "function", params, returns };
}

// Is a value of type `actual` acceptable where `expected` is required?
// Any is the gradual-typing escape hatch: unannotated code stays dynamic,
// annotated code is checked strictly.
export function isAssignable(expected, actual) {
  if (expected === ANY || actual === ANY) return true;
  if (typeof expected === "string" && typeof actual === "string") {
    return expected === actual;
  }
  if (expected?.kind === "function" && actual?.kind === "function") {
    return expected.params.length === actual.params.length &&
      expected.params.every((p, i) => isAssignable(p, actual.params[i])) &&
      isAssignable(expected.returns, actual.returns);
  }
  if (expected === "Function" && actual?.kind === "function") return true;
  return false;
}

// Runtime type of a live value, in Alzaki terms.
export function runtimeType(value) {
  if (value === null || value === undefined) return "Null";
  if (Array.isArray(value)) return "Array";
  if (typeof value === "number") return "Number";
  if (typeof value === "string") return "String";
  if (typeof value === "boolean") return "Bool";
  if (typeof value === "function" || value?.__fn) return "Function";
  return ANY;
}

export function matchesAnnotation(annotation, value) {
  if (!annotation || annotation === ANY) return true;
  return runtimeType(value) === annotation;
}
