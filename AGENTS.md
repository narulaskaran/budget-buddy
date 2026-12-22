# Working on Budget Buddy

Read `SPEC.md` (what to build), `FACTORY.md` (how work moves) and your item in `backlog/` first. If the code and the spec disagree, the spec wins; if the spec is wrong or silent, say so in your report instead of guessing on money rules.

- Work only in your own worktree and branch. Never commit to `main`, merge, push, or add a remote.
- Stay inside your item. Report other problems you notice; don't fix them.
- Never read a live deployment's directory, real financial data or production Plaid keys. Use mock data.
- This repo will be public. No personal names, hostnames, private addresses, tailnets or real data in files or commit messages.
- Don't weaken a gate, skip a test or silence a lint rule to pass. If one is wrong, report it.
- Tests use random ports and temporary directories. Stop every process and container you start.
- Money is integer cents. Plaid's signs are converted once, at the connector boundary.
- Finish with a report: commit SHA, what you built, how you checked it with real output, and anything unfinished or uncertain.

## Commands

Use Node 24. Prefix each pnpm command with `corepack` if pnpm is absent from PATH.

- `pnpm install --frozen-lockfile` installs dependencies. Run `pnpm exec playwright install chromium --only-shell` once per browser revision.
- `pnpm format` applies Prettier. `pnpm check:fast` runs Oxlint, formatting checks, strict types, Vitest under apps and packages, and Node tests in tools/factory when present.
- `pnpm check:full` adds the Vite build and Playwright with axe. Screenshots go to test-results/.
- `pnpm check:release` needs Docker Compose. Commit first. It clones HEAD, builds and probes a temporary deployment and removes it.
- `pnpm build` builds the web app. `pnpm start` serves it on loopback port 8420.

## Before you report

Reviews keep finding these. Each has failed an item already.

- **Prove your tests can fail.** Break every rule your item adds, one at a time, and confirm a red test. Untested rules are the most common finding. The same goes for a gate: it must fail when it finds nothing to run.
- **Run it for real once.** Use the default configuration, in a fresh clone, on this machine, not only fakes and fixtures.
- **Reject bad input.** Impossible dates, duplicate IDs, dangling references and fractional cents get a clear error, never a wrong total.
- **Never lose data.** Think through a kill at every step, a second copy running at once, and a rerun. Prefer one atomic step to several steps plus recovery code.
- **Try 100,000 rows,** including awkward shapes: many equal amounts, one very busy merchant. Look for a loop inside a loop.
- **Read your spec sections once more, line by line,** and check that every fact and state in them has a home.
- **Dependencies** must be old enough for pnpm's release-age rule. Never add an exemption.
- **Sample data** uses generic labels such as "roommate", not names that look like real people.
