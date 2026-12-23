import { globSync } from "node:fs";
import { execFileSync } from "node:child_process";

const files = globSync("tools/**/*.test.{ts,mjs}").sort();
if (!files.length) throw Error("No tests found under tools/");
execFileSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
