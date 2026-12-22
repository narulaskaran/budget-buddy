import {
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  linkSync,
  unlinkSync,
} from "node:fs";
import { durable, type Db, write } from "./database.ts";
import { flush } from "./files.ts";
import { dirname } from "node:path";

export function parseKey(value: string) {
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value)
    throw Error(
      "SECRET_KEY must be 32 bytes encoded as standard base64. Use the saved key.",
    );
  return key;
}
export function loadKey(
  path: string,
  provided: string | undefined,
  create = false,
) {
  if (provided) {
    const key = parseKey(provided);
    if (existsSync(path) && readFileSync(path, "utf8").trim() !== provided)
      console.warn("SECRET_KEY differs from secret.key. Using SECRET_KEY.");
    return key;
  }
  if (existsSync(path)) return parseKey(readFileSync(path, "utf8").trim());
  if (!create)
    throw Error(
      "Missing encryption key. Restore secret.key or set SECRET_KEY to your saved key.",
    );
  const temp = path + ".new-" + randomBytes(12).toString("hex");
  const key = randomBytes(32);
  // Caller owns the database lock. Never overwrite an existing key.
  try {
    writeFileSync(temp, key.toString("base64") + "\n", {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
    linkSync(temp, path);
    flush(dirname(path));
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
  return key;
}
export const digest = (key: Buffer) =>
  createHmac("sha256", key).update("Budget Buddy database key").digest("hex");
export const checkCode = (key: Buffer) =>
  createHmac("sha256", key)
    .update("Budget Buddy saved key confirmation")
    .digest("hex")
    .slice(0, 8);
export const matchesCode = (key: Buffer, code: string) =>
  checkCode(key) === code;
export function verifyKey(db: Db, key: Buffer) {
  if (db.prepare("SELECT digest FROM key_check").pluck().get() !== digest(key))
    throw Error(
      "Wrong encryption key. Use the saved SECRET_KEY for this database.",
    );
}
function seal(key: Buffer, row: string, value: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(row));
  return Buffer.concat([
    nonce,
    cipher.update(value, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}
function unseal(key: Buffer, row: string, value: string) {
  const bytes = Buffer.from(value, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), {
    authTagLength: 16,
  });
  cipher.setAAD(Buffer.from(row));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([
    cipher.update(bytes.subarray(12, -16)),
    cipher.final(),
  ]).toString();
}
export function credentials(db: Db, key: Buffer) {
  verifyKey(db, key);
  return {
    /** `before` shares the transaction, so both happen or neither. */
    intent(session: string, token: string, before?: () => void) {
      durable(db, () => {
        before?.();
        db.prepare(
          "INSERT INTO exchange_intents VALUES(?,?,datetime('now'))",
        ).run(session, seal(key, "intent:" + session, token));
      });
    },
    publicToken(session: string) {
      const value = db
        .prepare("SELECT ciphertext FROM exchange_intents WHERE session_id=?")
        .pluck()
        .get(session);
      return typeof value === "string"
        ? unseal(key, "intent:" + session, value)
        : null;
    },
    commit(
      connection: string,
      token: string,
      session?: string,
      before?: () => void,
    ) {
      durable(db, () => {
        before?.();
        db.prepare(
          "INSERT INTO access_tokens VALUES(?,?) ON CONFLICT(connection_id) DO UPDATE SET ciphertext=excluded.ciphertext",
        ).run(connection, seal(key, "access:" + connection, token));
        if (session)
          db.prepare("DELETE FROM exchange_intents WHERE session_id=?").run(
            session,
          );
      });
    },
    accessToken(connection: string) {
      const value = db
        .prepare("SELECT ciphertext FROM access_tokens WHERE connection_id=?")
        .pluck()
        .get(connection);
      return typeof value === "string"
        ? unseal(key, "access:" + connection, value)
        : null;
    },
    issue(scope: "read" | "suggest" | "write", label: string) {
      const token = randomBytes(32).toString("base64url");
      write(db, () =>
        db
          .prepare("INSERT INTO mcp_tokens(hash,scope,label) VALUES(?,?,?)")
          .run(hash(token), scope, label),
      );
      return token;
    },
    authenticate(token: string) {
      return write(db, () =>
        db
          .prepare(
            "UPDATE mcp_tokens SET last_used=datetime('now') WHERE hash=? RETURNING id,scope",
          )
          .get(hash(token)),
      );
    },
  };
}
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
