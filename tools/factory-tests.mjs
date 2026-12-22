import { globSync } from "node:fs";
import { execFileSync } from "node:child_process";

const files = globSync("tools/**/*.test.{ts,mjs}").sort();
if (!files.length) throw Error("No factory tests found");
execFileSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
