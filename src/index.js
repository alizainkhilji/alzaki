export { tokenize } from "./lexer.js";
export { parse, Parser } from "./parser.js";
export { checkProgram, BUILTIN_SIGNATURES, createTypeRegistry } from "./checker.js";
export {
  run, check, evaluate, Environment, createGlobalEnv, makeContext,
  DEFAULT_LIMITS, DEFAULT_PERMISSIONS,
} from "./interpreter.js";
export { runVM, compile, disassemble, VM, Op } from "./vm.js";
export { formatSource, formatProgram } from "./format.js";
export { collectComments } from "./lexer.js";
export { runJIT, compileJIT, transpileToJS, JitTier } from "./jit.js";
export { compileToWasm, runWasm } from "./wasm.js";
export { generateC, compileNative } from "./native.js";
export { runInThread, runParallel, runInThreadSync } from "./parallel.js";
export { createDebugger, runDebug, DebugQuit } from "./debugger.js";
export { createRegistryServer, startRegistryServer } from "./registry-server.js";
export { syncHttpRequest, syncHttpGet } from "./http-sync.js";
export { lintSource, auditSource } from "./lint.js";
export {
  initProject, addPackage, installAll, publishPackage, verifyInstalled, registryDir,
  publishRemote, addRemote,
} from "./packages.js";
export {
  sha256, integrityOf, generateSigningKeys, signIntegrity, verifyIntegrity,
} from "./security.js";
export { diagnosticsFor, completionItems, hoverFor } from "./lsp.js";
export { AlzakiError } from "./errors.js";
