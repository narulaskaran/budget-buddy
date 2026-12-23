// Finds what must not be published: home folders, email addresses, tailnet
// names, private addresses and bank or agent keys, in the files or, with
// `--history`, in every line and message ever committed.
//
//   node tools/private.ts [--history] [word ...]
//
// Words of your own to look for, such as a name or a host, are never written
// down here: give them as arguments.
import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";

const PATTERNS: [string, RegExp][] = [
  ["a home folder", /(?:\/home|\/Users)\/(?!you\b|user\b|node\b)[\w.-]+/],
  [
    "an email address",
    /\b[\w.+-]+@(?!(?:[\w-]+\.)*(?:example|test|invalid)(?:\.(?:com|org|net))?\b|users\.noreply\.github\.com|anthropic\.com|(?:email\.)?venmo\.com(?![\w.-]*\w))(?:[a-z\d-]+\.)+(?:com|org|net|io|dev|me|co|uk|ca)\b/i,
  ],
  ["a tailnet name", /\b[\w-]+\.(?!example\b)[\w-]+\.ts\.net\b/i],
  [
    "a bank token",
    /\b(?:access|public|link)-(?:sandbox|production|development)-[\da-f]{8}-[\da-f]{4}-/,
  ],
  ["an agent token", /\bbb_[\w-]{30,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

export function findPrivate(line: string, words: readonly string[] = []) {
  for (const [what, pattern] of PATTERNS) if (pattern.test(line)) return what;
  const lower = line.toLowerCase();
  if (words.some((word) => lower.includes(word.toLowerCase())))
    return "one of your words";
  return undefined;
}

/** `path:line` or a commit for each find. The text itself isn't repeated. */
export function inFiles(root: string, words: readonly string[] = []) {
  const files = execFileSync("git", ["grep", "-nI", "", "--", "."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
  const found: string[] = [];
  let lines = 0;
  for (const row of files.split("\n")) {
    const [, where, text] = row.match(/^(.*?:\d+):(.*)$/) ?? [];
    if (!where || text === undefined) continue;
    lines++;
    const what = findPrivate(where + " " + text, words);
    if (what) found.push(`${where} ${what}`);
  }
  return { lines, found };
}

export async function inHistory(root: string, words: readonly string[] = []) {
  const log = spawn(
    "git",
    ["log", "-p", "-m", "--format=commit %h%n%an %ae%n%B"],
    { cwd: root, stdio: ["ignore", "pipe", "inherit"] },
  );
  const found = new Set<string>();
  let lines = 0;
  let commit = "";
  let patch = false;
  for await (const line of createInterface({ input: log.stdout })) {
    const start = line.match(/^commit ([\da-f]{7,})$/);
    if (start) {
      commit = start[1]!;
      patch = false;
      continue;
    }
    if (line.startsWith("diff --git")) patch = true;
    // Taken-out lines were added once, and are looked at there.
    if (patch && !line.startsWith("+")) continue;
    lines++;
    const what = findPrivate(line, words);
    if (what) found.add(`${commit} ${what}`);
  }
  return { lines, found: [...found] };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const words = args.filter((arg) => arg !== "--history");
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();
  const { lines, found } = args.includes("--history")
    ? await inHistory(root, words)
    : inFiles(root, words);
  console.log(found.join("\n") || `Nothing private in ${lines} lines.`);
  if (found.length || !lines) process.exitCode = 1;
}
