import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
if (existsSync("tools/factory")) {
  execFileSync(process.execPath, ["--test"], {
    cwd: "tools/factory",
    stdio: "inherit",
  });
}
