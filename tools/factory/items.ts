import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  FactoryError,
  catFileBatch,
  treeEntries,
  type TreeEntry,
} from "./gitutil.ts";

export type Item = {
  id: number;
  title: string;
  state: string;
  depends: number[];
  builder: string;
  verifier: string;
  commit: string;
  file: string;
};

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseDepends(raw: string): number[] {
  const match = /^\[(.*)\]$/.exec(raw.trim());
  if (!match) throw new FactoryError(`bad depends value: ${raw}`);
  const inner = match[1]?.trim() ?? "";
  if (!inner) return [];
  return inner.split(",").map((part) => {
    const id = Number(part.trim());
    if (!Number.isInteger(id) || id < 1)
      throw new FactoryError(`bad dependency id: ${part.trim()}`);
    return id;
  });
}

export function parseItem(text: string, file: string): Item | null {
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") return null;
  const end = lines.findIndex(
    (line, index) => index > 0 && line.trim() === "---",
  );
  if (end < 0) return null;
  const fields = new Map<string, string>();
  for (let i = 1; i < end; i++) {
    const line = (lines[i] ?? "").replace(/\r$/, "");
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    fields.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  const idRaw = fields.get("id");
  if (!idRaw) return null;
  const id = Number(idRaw);
  if (!Number.isInteger(id) || id < 1)
    throw new FactoryError(`bad item id in ${file}`);
  return {
    id,
    title: unquote(fields.get("title") ?? ""),
    state: unquote(fields.get("state") ?? ""),
    depends: fields.has("depends")
      ? parseDepends(fields.get("depends") ?? "[]")
      : [],
    builder: unquote(fields.get("builder") ?? ""),
    verifier: unquote(fields.get("verifier") ?? ""),
    commit: unquote(fields.get("commit") ?? ""),
    file,
  };
}

export function setFrontmatter(
  text: string,
  updates: Record<string, string>,
): string {
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---")
    throw new FactoryError("item file has no frontmatter");
  const end = lines.findIndex(
    (line, index) => index > 0 && line.trim() === "---",
  );
  if (end < 0) throw new FactoryError("item file has no frontmatter");
  const remaining = new Set(Object.keys(updates));
  for (let i = 1; i < end; i++) {
    const raw = lines[i] ?? "";
    const cr = raw.endsWith("\r") ? "\r" : "";
    const line = cr ? raw.slice(0, -1) : raw;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    if (key in updates) {
      lines[i] = `${key}: ${updates[key]}${cr}`;
      remaining.delete(key);
    }
  }
  if (remaining.size > 0) {
    lines.splice(
      end,
      0,
      ...[...remaining].map((key) => `${key}: ${updates[key]}`),
    );
  }
  return lines.join("\n");
}

function isBacklogMarkdown(file: string): boolean {
  return (
    file.startsWith("backlog/") &&
    file.endsWith(".md") &&
    !file.slice("backlog/".length).includes("/")
  );
}

export function readWorkingItems(repo: string): Item[] {
  const dir = path.join(repo, "backlog");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    throw new FactoryError("no backlog directory");
  }
  const items: Item[] = [];
  const seen = new Set<number>();
  for (const name of names.sort()) {
    if (!name.endsWith(".md")) continue;
    const file = path.join("backlog", name);
    const item = parseItem(readFileSync(path.join(repo, file), "utf8"), file);
    if (!item) continue;
    if (seen.has(item.id))
      throw new FactoryError(`duplicate item id ${item.id}`);
    seen.add(item.id);
    items.push(item);
  }
  items.sort((a, b) => a.id - b.id);
  return items;
}

export function readTreeItems(
  repo: string,
  treeish: string,
  entries?: Map<string, TreeEntry>,
): { items: Item[]; texts: Map<string, string> } {
  const map = entries ?? treeEntries(repo, treeish);
  const files: TreeEntry[] = [];
  for (const entry of map.values()) {
    if (entry.type === "blob" && isBacklogMarkdown(entry.path))
      files.push(entry);
  }
  const contents = catFileBatch(
    repo,
    files.map((entry) => entry.blob),
  );
  const items: Item[] = [];
  const texts = new Map<string, string>();
  const seen = new Set<number>();
  for (const entry of files) {
    const text = contents.get(entry.blob);
    if (text == null) continue;
    const item = parseItem(text, entry.path);
    if (!item) continue;
    if (seen.has(item.id))
      throw new FactoryError(`duplicate item id ${item.id}`);
    seen.add(item.id);
    items.push(item);
    texts.set(entry.path, text);
  }
  return { items, texts };
}

export function findItemInTree(
  repo: string,
  treeish: string,
  id: number,
  entries?: Map<string, TreeEntry>,
): { item: Item; text: string } {
  const { items, texts } = readTreeItems(repo, treeish, entries);
  const item = items.find((entry) => entry.id === id);
  const text = item ? texts.get(item.file) : undefined;
  if (!item || text == null)
    throw new FactoryError(`item ${id} not found in backlog`);
  return { item, text };
}

export function unmetDependencies(item: Item, items: Item[]): number[] {
  const byId = new Map(items.map((entry) => [entry.id, entry]));
  return item.depends.filter((dep) => byId.get(dep)?.state !== "merged");
}

export function classify(
  item: Item,
  items: Item[],
): "ready" | "active" | "blocked" | "parked" | "merged" {
  if (item.state === "merged") return "merged";
  if (item.state === "parked") return "parked";
  if (item.state === "active") return "active";
  if (item.state === "blocked" || unmetDependencies(item, items).length > 0)
    return "blocked";
  return "ready";
}
