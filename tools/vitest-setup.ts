import {
  assertNoLeftovers,
  createRunDir,
  killTaggedProcesses,
  newRunTag,
} from "./temp-run.ts";

export default function setup() {
  const inheritedDir = process.env.BUDGET_BUDDY_RUN_TMP;
  const inheritedTag = process.env.BB_VITEST_TAG;
  const run = createRunDir("vitest", inheritedDir || undefined);
  const tag = newRunTag("vitest");
  process.env.BUDGET_BUDDY_RUN_TMP = run.dir;
  process.env.BB_VITEST_TAG = tag;

  const cleanupOnSignal = () => {
    killTaggedProcesses(tag, new Set(), "BB_VITEST_TAG");
    run.remove();
  };
  const onSigInt = () => {
    cleanupOnSignal();
    process.exit(130);
  };
  const onSigTerm = () => {
    cleanupOnSignal();
    process.exit(143);
  };
  process.once("SIGINT", onSigInt);
  process.once("SIGTERM", onSigTerm);

  return () => {
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
    if (inheritedDir === undefined) delete process.env.BUDGET_BUDDY_RUN_TMP;
    else process.env.BUDGET_BUDDY_RUN_TMP = inheritedDir;
    if (inheritedTag === undefined) delete process.env.BB_VITEST_TAG;
    else process.env.BB_VITEST_TAG = inheritedTag;
    assertNoLeftovers(
      run,
      tag,
      new Set(),
      "BB_VITEST_TAG",
      // Vitest tears down its own watchdog and worker pool after globalSetup teardown returns.
      (p) =>
        p.cmdline === "vitest-watchdog" ||
        p.cmdline.includes("/vitest/dist/workers/"),
    );
  };
}
