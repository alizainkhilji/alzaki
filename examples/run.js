import { readFileSync } from "node:fs";
import { run } from "../src/index.js";
run(readFileSync(new URL("./fib.alz", import.meta.url), "utf8"));
