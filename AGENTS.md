# Working on Budget Buddy

Read the parts of `SPEC.md` that your task touches first. If the code and the spec disagree, the spec wins; if the spec is wrong or silent, say so in your report instead of guessing on money rules.

- Work in your own worktree and branch, and never commit straight to `main`. Bring the branch up to date with `main` and run the checks below before it is merged.
- Stay inside your task. Report other problems you notice; don't fix them.
- Never read a live deployment's directory, real financial data or production Plaid keys. Use mock data.
- This repo is public. No personal names, hostnames, private addresses, tailnets or real data in files or commit messages.
- Don't weaken a check, skip a test or silence a lint rule to pass. If one is wrong, report it.
- Tests use random ports and temporary directories. Stop every process and container you start.
- Money is integer cents. Plaid's signs are converted once, at the connector boundary.
- Finish with a report: commit SHA, what you built, how you checked it with real output, and anything unfinished or uncertain.

## Commands

Use Node 24. Prefix each pnpm command with `corepack` if pnpm is absent from PATH.

- `pnpm install --frozen-lockfile` installs dependencies. Run `pnpm exec playwright install chromium --only-shell` once per browser revision.
- `pnpm format` applies Prettier. `pnpm check:fast` runs Oxlint, formatting checks, strict types, and Vitest under apps and packages.
- `pnpm check:full` adds the Node tests under `tools/` (`pnpm test:tools`), the Vite build, and Playwright with axe. Screenshots go to test-results/.
- `pnpm mutate` runs the advisory mutation check (`tools/mutate.ts`) on changed non-test lines against `main` (or `--files <path>`).
- `pnpm check:release` needs Docker Compose. Commit first. It clones HEAD, builds and probes a temporary deployment and removes it. `pnpm check:arm64` builds the image for arm64 and starts it there.
- `pnpm check:private` looks for home folders, email addresses, keys and the like in the files and the whole history. Run it before publishing.
- `pnpm build` builds the web app. `pnpm start` serves it on loopback port 8420.

## Shared machine

This machine runs other services, and several agents work at once. A test that used 20 GB has already taken it down to its last memory.

- `/tmp` can be held in memory. Give your session its own folder on disk (`export TMPDIR=$(mktemp -d ~/.cache/budget-buddy-tmp/XXXXXX)`), and delete that folder only: others use its neighbours. Before you report, check that no process of yours is still running.
- Put a hard memory limit on every long, random, large or mutation run, so it fails alone. On Linux with systemd: `systemd-run --user --scope -q -p MemoryMax=4G -p MemorySwapMax=0 <command>`.
- Run at most four workers. Run one heavy job at a time.
- Close what each round of a loop opens (databases, servers, browsers) before the next round, not at the end of the test.
- Memory use must stay flat as a random run gets longer. Check that before you make it long.

## Before you report

Spend effort where a mistake would hurt. Run `check:full` once when you think you're done, not after every edit; run `check:release` too if you changed the container, startup, migrations or backups. GitHub Actions runs `check:full` on every pull request to `main` (`.github/workflows/checks.yml`); nothing runs `check:release` for you, so don't skip it. Run everything in the foreground, and don't end your turn before you report.

Reviews keep finding these. Each has failed a change already.

- **Prove your tests can fail.** Run `pnpm mutate` once on rule-heavy code and close the gaps that could cause wrong money, lost data or an access hole. By hand, break only the few most important rules the tool can't reach. Ignore survivors that change nothing a user would notice. The same goes for a check: it must fail when it finds nothing to run.
- **Run it for real once.** Use the default configuration, in a fresh clone, on this machine, not only fakes and fixtures.
- **Reject bad input.** Impossible dates, duplicate IDs, dangling references and fractional cents get a clear error, never a wrong total.
- **Never lose data.** Think through a kill at every step, a second copy running at once, and a rerun. Prefer one atomic step to several steps plus recovery code.
- **Try 100,000 rows,** including awkward shapes: many equal amounts, one very busy merchant. Look for a loop inside a loop.
- **Read your spec sections once more, line by line,** and check that every fact and state in them has a home.
- **Keep these true, with tests:**
  - Splits always sum to the parent. Transfers never change spending. Replayed or reordered syncs change nothing.
  - What the user edited survives syncs, rules and agents. Undo never overwrites a later edit.
  - The UI, exports and MCP agree on totals.
  - A crash while linking a bank recovers, or is marked and never relinked automatically. Repair never creates a Plaid Item.
  - No response or log contains a token. Foreign `Host` headers and cross-site writes are refused.
- **Dependencies** must be old enough for pnpm's release-age rule. Never add an exemption.
- **Sample data** uses generic labels such as "roommate", not names that look like real people.
