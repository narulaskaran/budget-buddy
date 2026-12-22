import { openSync, closeSync, fsyncSync, rmSync } from "node:fs";
export function flush(path: string) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
export function clearStage(path: string) {
  for (const suffix of ["", "-shm", "-wal", "-journal"])
    rmSync(path + suffix, { force: true });
}
