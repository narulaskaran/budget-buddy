// Runs one gate so that nothing of it outlives it: its own process group, a
// memory-limited systemd scope where there is one, and its own temporary folder.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
} from "node:fs";
import path from "node:path";

export type Scope = { expandFlag: string[] };

const GRACE_MS = 30_000;

export function detectScope(): Scope | null {
  // systemd 254 and later rewrite "$" in the command unless told not to.
  for (const expandFlag of [["--expand-environment=no"], []]) {
    const probe = spawnSync(
      "systemd-run",
      ["--user", "--scope", "-q", "--collect", ...expandFlag, "true"],
      { stdio: "ignore", timeout: 10_000 },
    );
    if (probe.status === 0) return { expandFlag };
  }
  return null;
}

export function stopUnit(unit: string): void {
  // Kill first: a plain stop waits 90 s on a process that ignores SIGTERM.
  for (const args of [["kill", "--signal=SIGKILL"], ["stop"]]) {
    spawnSync("systemctl", ["--user", ...args, unit], {
      stdio: "ignore",
      timeout: 30_000,
    });
  }
}

function procLink(pid: string, name: string): string | null {
  try {
    return readlinkSync(`/proc/${pid}/${name}`);
  } catch {
    return null;
  }
}

function procText(pid: string, name: string): string {
  try {
    return readFileSync(`/proc/${pid}/${name}`, "utf8");
  } catch {
    return "";
  }
}

export function processIds(): string[] {
  try {
    return readdirSync("/proc").filter(
      (pid) => /^\d+$/.test(pid) && Number(pid) !== process.pid,
    );
  } catch {
    return [];
  }
}

const within = (value: string, dir: string) =>
  value === dir || value.startsWith(`${dir}/`);

// Whether a process stands in, holds open, or was told about a path below `dir`.
export function usesDir(pid: string, dir: string): boolean {
  for (const name of ["cwd", "exe"]) {
    const target = procLink(pid, name);
    if (target && within(target, dir)) return true;
  }
  let fds: string[] = [];
  try {
    fds = readdirSync(`/proc/${pid}/fd`);
  } catch {
    // Another user's process.
  }
  for (const fd of fds) {
    const target = procLink(pid, `fd/${fd}`);
    if (target && within(target, dir)) return true;
  }
  return ["cmdline", "environ"].some((name) =>
    procText(pid, name)
      .split("\0")
      .some((part) => {
        const value = part.slice(part.indexOf("=") + 1);
        return within(part, dir) || within(value, dir);
      }),
  );
}

// For strays outside the group and scope. Narrower than usesDir: only what a
// gate spawned stands in these folders or has them as its TMPDIR, so an editor
// or indexer that happens to open a file there is left alone.
export function killStrays(dirs: string[]): void {
  const roots = dirs.map((dir) => path.resolve(dir));
  for (const pid of processIds()) {
    const cwd = procLink(pid, "cwd") ?? "";
    const tmp =
      procText(pid, "environ")
        .split("\0")
        .find((part) => part.startsWith("TMPDIR="))
        ?.slice("TMPDIR=".length) ?? "";
    if (!roots.some((dir) => within(cwd, dir) || within(tmp, dir))) continue;
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

export type Running = {
  exit: Promise<number>;
  // SIGTERM so the gate can clean up, SIGKILL if it doesn't.
  stop: () => Promise<void>;
  kill: () => void;
};

export function startGate(args: {
  command: string;
  cwd: string;
  log: string;
  tmp: string;
  scope: Scope | null;
  unit: string;
  memory: string;
}): Running {
  const fd = openSync(args.log, "w");
  const env = { ...process.env, TMPDIR: args.tmp };
  const [file, argv] = args.scope
    ? [
        "systemd-run",
        [
          "--user",
          "--scope",
          "-q",
          "--collect",
          ...args.scope.expandFlag,
          `--unit=${args.unit}`,
          "-p",
          `MemoryMax=${args.memory}`,
          "-p",
          "MemorySwapMax=0",
          "/bin/sh",
          "-c",
          args.command,
        ],
      ]
    : ["/bin/sh", ["-c", args.command]];
  const child: ChildProcess = spawn(file, argv, {
    cwd: args.cwd,
    detached: true,
    stdio: ["ignore", fd, fd],
    env,
  });
  const exit = new Promise<number>((resolve) => {
    let done = false;
    const finish = (code: number) => {
      if (done) return;
      done = true;
      closeSync(fd);
      resolve(code);
    };
    child.on("exit", (code, signal) => finish(signal ? 1 : (code ?? 1)));
    child.on("error", () => finish(1));
  });
  const signalGroup = (signal: NodeJS.Signals | 0): boolean => {
    if (!child.pid) return false;
    try {
      process.kill(-child.pid, signal);
      return true;
    } catch {
      return false;
    }
  };
  const kill = () => {
    signalGroup("SIGKILL");
    if (args.scope) stopUnit(`${args.unit}.scope`);
    killStrays([args.cwd, args.tmp]);
  };
  const stop = async () => {
    signalGroup("SIGTERM");
    const end = Date.now() + GRACE_MS;
    while (signalGroup(0) && Date.now() < end)
      await new Promise((resolve) => setTimeout(resolve, 20));
    kill();
  };
  return { exit, stop, kill };
}
