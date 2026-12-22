// The pre-commit hook: code reaches main only through `merge`.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, matchesAny } from "./config.ts";
import {
  FactoryError,
  commonDir,
  gitNul,
  gitRaw,
  mainWorktree,
  shellQuote,
} from "./gitutil.ts";

export function runHook(args: {
  repo: string;
  configPath: string | null;
}): void {
  const head = gitRaw(args.repo, ["symbolic-ref", "-q", "HEAD"]);
  if (head.stdout.toString("utf8").trim() !== "refs/heads/main") return;
  const { mainPaths } = loadConfig(args.repo, args.configPath);
  const blocked = gitNul(args.repo, [
    "diff",
    "--cached",
    "-z",
    "--no-renames",
    "--name-only",
  ]).filter((file) => !matchesAny(file, mainPaths));
  if (blocked.length > 0) {
    throw new FactoryError(
      `commits on main may only change ${mainPaths.join(", ")}. Merge these through the factory: ${blocked.join(", ")}`,
    );
  }
}

export function runSetup(repo: string): void {
  const custom = gitRaw(repo, ["config", "core.hooksPath"]);
  if (custom.status === 0) {
    throw new FactoryError(
      `core.hooksPath is set, so git would not run .git/hooks. Add the hook there yourself: ${custom.stdout.toString("utf8").trim()}`,
    );
  }
  // Point at main's checkout, not at a worktree that may be removed later.
  const script = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const relative = path.relative(repo, script);
  const inside = !relative.startsWith("..") && !path.isAbsolute(relative);
  const main = mainWorktree(repo);
  const cli = inside && main ? path.join(main, relative) : script;
  const text = `#!/bin/sh
# Installed by the factory: blocks commits of code on main.
[ "$(git symbolic-ref -q HEAD)" = refs/heads/main ] || exit 0
exec ${shellQuote(process.execPath)} ${shellQuote(cli)} hook
`;
  const hooks = path.join(commonDir(repo), "hooks");
  const file = path.join(hooks, "pre-commit");
  if (existsSync(file)) {
    if (readFileSync(file, "utf8") !== text) {
      throw new FactoryError(
        `${file} already exists and differs; it was left as it is`,
      );
    }
  } else {
    mkdirSync(hooks, { recursive: true });
    writeFileSync(file, text, { flag: "wx" });
  }
  chmodSync(file, 0o755);
  console.log(`hook ${file}`);
}
