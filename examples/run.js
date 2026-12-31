import { readFileSync } from "node:fs";
import { run } from "../src/index.js";
run(readFileSync(new URL("./fib.mini", import.meta.url), "utf8"));
