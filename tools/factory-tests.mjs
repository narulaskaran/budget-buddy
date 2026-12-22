import { existsSync, globSync } from "node:fs";
import { execFileSync } from "node:child_process";

if (existsSync("tools/factory")) {
  const files = globSync("tools/factory/**/*.test.{ts,mjs}");
  if (!files.length) throw Error("No factory tests found");
  execFileSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
}
