// Alzaki parallel threads: real OS threads via Node worker_threads.
// Each thread runs an Alzaki program in its own interpreter with its own
// secure-by-default permissions; results and printed output come back as
// plain data. Threads share no mutable Alzaki state (no data races by
// construction); communicate by passing source + JSON input and reading
// the result/output.
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const interpreterUrl = new URL("./interpreter.js", import.meta.url).href;

const WORKER_CODE = `
import { parentPort, workerData, threadId } from "node:worker_threads";
const { run } = await import(workerData.interpreterUrl);
const outputs = [];
try {
  const result = run(workerData.source, {
    ...workerData.options,
    output: v => outputs.push(String(v)),
  });
  parentPort.postMessage({ ok: true, threadId, outputs,
    result: result === undefined ? null : result });
} catch (e) {
  parentPort.postMessage({ ok: false, threadId, outputs,
    error: e.message, code: e.code ?? null });
}
`;

function serializableOptions(options = {}) {
  const { output, modules, moduleResolver, onStatement, ...rest } = options;
  return rest;
}

export function runInThread(source, options = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_CODE, {
      eval: true, type: "module",
      workerData: { source, options: serializableOptions(options), interpreterUrl },
    });
    const timeout = options.timeoutMs ?? 30000;
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error(`Alzaki thread timed out after ${timeout} ms`));
    }, timeout);
    worker.once("message", msg => {
      clearTimeout(timer);
      worker.terminate();
      if (msg.ok) resolve(msg);
      else reject(Object.assign(new Error(msg.error), { code: msg.code, outputs: msg.outputs }));
    });
    worker.once("error", e => { clearTimeout(timer); reject(e); });
  });
}

// Run many programs truly in parallel, one OS thread each.
export function runParallel(sources, options = {}) {
  return Promise.all(sources.map(s =>
    typeof s === "string" ? runInThread(s, options) : runInThread(s.source, { ...options, ...s.options })));
}

// Synchronous variant for use inside Alzaki programs (threadRun builtin):
// starts a worker and waits on a SharedArrayBuffer flag. The worker writes
// its JSON result into shared memory before signalling.
export function runInThreadSync(source, options = {}) {
  const sab = new SharedArrayBuffer(1024 * 1024);
  const flag = new Int32Array(sab, 0, 1);
  const worker = new Worker(`
    import { workerData, threadId } from "node:worker_threads";
    const { run } = await import(workerData.interpreterUrl);
    const outputs = [];
    let payload;
    try {
      const result = run(workerData.source, { ...workerData.options,
        output: v => outputs.push(String(v)) });
      payload = { ok: true, threadId, outputs, result: result ?? null };
    } catch (e) {
      payload = { ok: false, threadId, outputs, error: e.message, code: e.code ?? null };
    }
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    const view = new Uint8Array(workerData.sab);
    new DataView(workerData.sab).setInt32(4, bytes.length);
    view.set(bytes.subarray(0, view.length - 8), 8);
    const flag = new Int32Array(workerData.sab, 0, 1);
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  `, { eval: true, type: "module",
    workerData: { source, options: serializableOptions(options), interpreterUrl, sab } });
  const timeout = options.timeoutMs ?? 30000;
  const waited = Atomics.wait(flag, 0, 0, timeout);
  worker.terminate();
  if (waited === "timed-out") throw new Error(`Alzaki thread timed out after ${timeout} ms`);
  const length = new DataView(sab).getInt32(4);
  const text = new TextDecoder().decode(new Uint8Array(sab, 8, length));
  const msg = JSON.parse(text);
  if (!msg.ok) throw Object.assign(new Error(msg.error), { code: msg.code, outputs: msg.outputs });
  return msg;
}
