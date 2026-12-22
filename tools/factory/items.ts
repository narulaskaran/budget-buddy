import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { FactoryError, listTree, showFile } from "./gitutil.ts";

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
  const inner = match[1].trim();
  if (!inner) return [];
  return inner.split(",").map((part) => {
    const id = Number(part.trim());
    if (!Number.isInteger(id) || id < 1) {
      throw new FactoryError(`bad dependency id: ${part.trim()}`);
    }
    return id;
  });
}

export function parseItem(text: string, file: string): Item | null {
  if (!text.startsWith("---\n") && text !== "---" && !text.startsWith("---\r\n")) {
    return null;
  }
  const lines = text.split("\n");
  if (lines[0].trim() !== "---") return null;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end < 0) return null;

  const fields = new Map<string, string>();
  for (let i = 1; i < end; i++) {
    const line = lines[i].replace(/\r$/, "");
    if (!line.trim()) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    fields.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }

  const idRaw = fields.get("id");
  if (!idRaw) return null;
  const id = Number(idRaw);
  if (!Number.isInteger(id) || id < 1) {
    throw new FactoryError(`bad item id in ${file}`);
  }

  return {
    id,
    title: unquote(fields.get("title") ?? ""),
    state: unquote(fields.get("state") ?? ""),
    depends: fields.has("depends") ? parseDepends(fields.get("depends") ?? "[]") : [],
    builder: unquote(fields.get("builder") ?? ""),
    verifier: unquote(fields.get("verifier") ?? ""),
    commit: unquote(fields.get("commit") ?? ""),
    file,
  };
}

export function setFrontmatter(text: string, updates: Record<string, string>): string {
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") {
    throw new FactoryError("item file has no frontmatter");
  }
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end < 0) throw new FactoryError("item file has no frontmatter");

  const remaining = new Set(Object.keys(updates));
  for (let i = 1; i < end; i++) {
    const raw = lines[i];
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
    const insert = [...remaining].map((key) => `${key}: ${updates[key]}`);
    lines.splice(end, 0, ...insert);
  }
  return lines.join("\n");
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
    const text = readFileSync(path.join(repo, file), "utf8");
    const item = parseItem(text, file);
    if (!item) continue;
    if (seen.has(item.id)) throw new FactoryError(`duplicate item id ${item.id}`);
    seen.add(item.id);
    items.push(item);
  }
  items.sort((a, b) => a.id - b.id);
  return items;
}

export function findItemInTree(repo: string, treeish: string, id: number): { item: Item; text: string } {
  const files = listTree(repo, treeish).filter(
    (file) => file.startsWith("backlog/") && file.endsWith(".md") && !file.slice("backlog/".length).includes("/"),
  );
  const matches: { item: Item; text: string }[] = [];
  for (const file of files) {
    const text = showFile(repo, treeish, file);
    if (text == null) continue;
    const item = parseItem(text, file);
    if (item && item.id === id) matches.push({ item, text });
  }
  if (matches.length === 0) throw new FactoryError(`item ${id} not found in backlog`);
  if (matches.length > 1) throw new FactoryError(`duplicate item id ${id}`);
  return matches[0];
}

export function itemsInTree(repo: string, treeish: string): Item[] {
  const files = listTree(repo, treeish).filter(
    (file) => file.startsWith("backlog/") && file.endsWith(".md") && !file.slice("backlog/".length).includes("/"),
  );
  const items: Item[] = [];
  const seen = new Set<number>();
  for (const file of files) {
    const text = showFile(repo, treeish, file);
    if (text == null) continue;
    const item = parseItem(text, file);
    if (!item) continue;
    if (seen.has(item.id)) throw new FactoryError(`duplicate item id ${item.id}`);
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

export function unmetDependencies(item: Item, items: Item[]): number[] {
  const byId = new Map(items.map((entry) => [entry.id, entry]));
  return item.depends.filter((dep) => byId.get(dep)?.state !== "merged");
}

export function classify(item: Item, items: Item[]): "ready" | "active" | "blocked" | "parked" | "merged" {
  if (item.state === "merged") return "merged";
  if (item.state === "parked") return "parked";
  if (item.state === "active") return "active";
  if (item.state === "blocked" || unmetDependencies(item, items).length > 0) return "blocked";
  return "ready";
}
