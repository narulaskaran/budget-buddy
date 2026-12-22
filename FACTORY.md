# Budget Buddy: software factory

**Status:** v1 is built. This is how it was made, first to last commit, on one machine and without a person approving steps. Partway through, one agent took over the building and two others reviewed the finished product.
**Goal:** agents build, check, verify and merge v1 on this machine without waiting for a person.

## 1. How it works

One orchestrator hands work items to builder agents, has a different model verify each result, and merges what passes.

| Role | Model |
|---|---|
| Orchestrator: plans, briefs, dispatches, merges, handles stuck items | The owner's main thread |
| Builder | Claude Sonnet 5.6 |
| UX specialist: designs and builds the screens, and judges the look of shared components | GPT-6.3 Astra |
| Verifier | Gemini 4 Neon |
| Stand-in builder | Grok 4.7 |
| Small, well-defined jobs: simple fixes, docs, chores, short re-checks | Composer 2.5 |

1. The orchestrator picks a ready item and briefs one builder, in its own worktree.
2. The builder implements it, runs the gates, commits, and reports the exact commit.
3. A verifier from a **different provider** reviews that commit against the item and the spec.
4. The orchestrator merges on a pass, or sends the findings to a builder on a fail.

A finished agent wakes the orchestrator, so nothing polls. At most five builders run at once, on items that touch different areas, and fewer when the machine is short of memory. Builders whose work meets in one place, such as a migration, are not started together. If a provider is unavailable, the others carry on and still verify each other. The owner hears when v1 is done, or when something needs them.

## 2. Local git

- The repo is `~/repos/budget-buddy`. No remote until v1 was done. Nothing in the tooling may need one.
- `main` changes only through the factory CLI. A pre-commit hook blocks direct commits to it.
- One worktree and branch per item. Two agents never share a worktree, and an abandoned one is never reused.
- Work items are Markdown files in `backlog/`, tracked in git: goal, spec sections, acceptance checks, dependencies, area, size. They convert easily to GitHub issues later.
- Each item file records its state, builder, verifier and approved commit. Only the orchestrator changes state, on `main`.
- Written for publication from the first commit: no personal names, hosts, addresses or real financial data. A check scans for them, using a pattern list kept outside the repo.

## 3. Factory CLI

| Command | What it does |
|---|---|
| `status` | Ready, active, blocked and parked items, from `backlog/` |
| `candidate <branch>` | Rebases on `main` in a clean worktree, runs every current gate itself, and prints the candidate commit with paths to logs and screenshots |
| `merge <commit> --item N --verifier <model>` | Takes a lock, checks the gate record for that exact commit, that it descends from current `main`, and that the verifier's provider differs from the builder's. Then fast-forwards `main`. |

Merge rules, enforced by the CLI:
- `main` moves only to a commit that passed every current gate, including the release gate, and that a different provider approved. Nothing is rebased or regenerated after review.
- If `main` moved during review, build a new candidate. The review still counts when the item's own diff is unchanged (`git patch-id --stable`); otherwise only the difference is checked.
- A builder's own report never counts.
- Changes to `tools/factory` go in their own item, never alongside a feature. A feature item may add checks to a gate when its acceptance list says so. `candidate` refuses changed gate files unless told to allow them, and the merge commit names them, so the verifier confirms nothing got weaker.
- Derived files such as the OpenAPI contract are committed by the builder. A gate fails if they are out of date.

**Review effort.** Checking must cost less than the harm it prevents.

| Risk | Items | Review |
|---|---|---|
| Careful | Money rules, migrations, backup and encryption, access rules, bank connections, agent write tools | One full review, about 15 minutes |
| Normal | Screens and other APIs | One review, about 10 minutes: the acceptance list, the main path, and the two riskiest things |
| Small | Docs, tests, chores | Gates, then a read of the diff |

- **One full review per item.** After a fail, the next check covers only the named fixes and what they touched. The orchestrator does it itself when the fix is small, provided its provider didn't build the fix.
- **A blocker** is wrong money, lost data, an exposed secret or an access hole that can happen in a supported setup, a missed acceptance line, or a broken main path. Everything else is a note. Notes never cause a round: they ride along with a blocker fix when cheap, are collected in one clean-up item per milestone, or are dropped.
- **Nothing runs twice.** `candidate` runs the gates; reviewers read its logs. Builders run `pnpm mutate` on rule-heavy code; reviewers don't repeat it or break code by hand, except to prove a suspected blocker.
- **Reviewers stop** at the time limit, or after ten minutes without a new blocker, and say what they didn't cover.
- **Random tests** use at most 20 seeds per round. Longer runs happen once per milestone.

**Stuck work.** Two failed submissions stop the item. The orchestrator decides: fix the rest itself, simplify the design, narrow the item, or accept the remaining notes. If none of those works, it is parked, its dependents wait, everything else continues, and the owner gets one message.

**Self-checks.** The owner shouldn't have to notice these. The orchestrator checks after every merge, and at least every 30 minutes, and acts without asking:

| Sign | Action |
|---|---|
| Less than 10 GB of memory free, load above the number of cores, or a process of ours older than its job | Stop leftovers, start nothing new, fix the cause |
| A builder slot is free and an item is ready | Start it. If nothing is ready, find out what blocks and split or reorder |
| A run has ended without a report, or is silent for 20 minutes | Read it and restart or replace it |
| An item is in its second fix round, or reviews and fixes took longer than the build | Step in: simplify, narrow or finish it |
| The same kind of finding, test failure or merge conflict appears twice | Make a check or a script for it before the next start |
| A provider's quota runs low | Move its work before it stops |
| The gates got 25% slower | Find out why |

**Learning.** After every review the orchestrator sorts the findings by cause. A cause seen in two items gets a permanent fix, in this order of preference: a machine check in the gates, a rule in `AGENTS.md`, a line in the brief. Rules that stop earning their place are removed. The same applies to the process itself: vague briefs, reviewers who disagree on severity, and slow gates are findings too. A change that alters how a gate works, not just what it covers, goes in its own item.

The factory is tuned while the app is built. Each milestone ends with a short review of review rounds per item, what reviewers caught, what slipped through to a later item, and gate times. It produces at most one factory item, with the change that would have saved the most work. Factory items run beside app items and never hold them up unless a gate is wrong.

These rules stop mistakes, not a hostile agent: every agent runs as the same user on the same machine.

## 4. Gates

| Gate | When | Contents |
|---|---|---|
| `check:fast`, about 3 s | While working | Lint, types, unit and property tests, OpenAPI drift |
| `check:full`, about 10–30 s | Verify and merge | The above, factory and tooling tests, build, migrations from zero, Playwright, accessibility, visual checks, screenshots |
| `check:release`, about 20 s | On each merge candidate | Grows with the build. Item 1: `docker compose up` from a clean clone, health. Item 4: migrations, backup, restore with key. Item 6: access rules, tested from another container and another host address. After M0: upgrade from the previous milestone. Milestones: 100k-row timing. |

Builders can run `pnpm mutate` (advisory, non-blocking) to test changed non-test lines in rule-heavy code with mutations.

Tests use random ports, separate data directories and unique compose project names, so worktrees don't collide. Skipped tests, silenced lint rules and updated golden images need a reason in the item, and the verifier must accept it.

**Tests that must exist**
- Splits always sum to the parent. Transfers never change spending. Replayed or reordered syncs change nothing.
- User edits survive syncs, rules and agents. Undo never overwrites a later edit.
- Every worked example in SPEC section 5 passes through the domain code, the API and the UI.
- UI, export and MCP agree on totals.
- No production link token without 730 days. Repair never creates an Item. Crashes before the exchange recover; ambiguous ones are marked and never relinked automatically.
- Overlapping, late and restarted syncs never move a cursor backwards.
- Foreign `Host` headers, cross-site writes and any public peer address the server can see are refused. No response or log contains a token.

**Taste.** `DESIGN_SYSTEM.md` and a component gallery come before any feature screen. The verifier looks at real dark, light and phone screenshots against a written rubric: hierarchy, spacing, density, empty and loading states, chart legibility. "It works" is not a pass.

## 5. Data and credentials

- Builders use the mock connector: 24 months of seeded, deterministic data covering tips, expired holds, refunds, transfers, splits, price rises, shared rent, investments, loans and broken connections. No builder needs a real key.
- Plaid Sandbox keys are optional and free. If they aren't available, Plaid tests use recorded responses, and the live Sandbox test stays open without blocking other work.
- Production Plaid keys and real data exist only in the live deployment directory. Agent instructions forbid reading it. That is a rule, not a technical barrier.

## 6. Instances

- **Demo:** rebuilt from `main` after each merge, with mock data. The owner can look at any time; nothing waits for it. Feedback becomes new backlog items.
- **Live:** `~/docker/budget-buddy`, created at the end of milestone 4. Updated from green `main` by `factory deploy`: back up, rehearse the migration on a copy, switch, check health. On failure it stops, keeps the backup and reports.

## 7. Backlog for v1

Each item is one vertical change, ideally under 600 lines without generated files.

Numbers in brackets are dependencies; an item is ready only when they are merged.

**M0. Foundation, in order**
1. Scaffold, pinned dependencies, gates, Dockerfile and compose, `AGENTS.md`
2. Factory CLI, tested on a throwaway repo: failing gate, stale base, wrong commit, same-provider verifier, interrupted merge
3. Worked examples from SPEC section 5 as executable fixtures, then the pure money logic that passes them
4. Schema, migrations, search, audit log, encryption key, backup and restore
5. `v_ledger_lines` and transaction typing against the same fixtures
6. API skeleton, access rules, OpenAPI contract and typed client
7. Design system, app shell with all routes, component gallery, visual checks

Split from item 6, and part of this milestone:

35. Connector interface and mock bank data [1, 3]

Items 1 and 2 are cross-reviewed and merged by hand, since the CLI doesn't exist yet. Items run in parallel only where their dependencies and files allow it.

**M1. Transactions**
8. Ingestion: pending to posted, transfer pairing, serialised idempotent sync [5, 6, 35]
9. Plaid connector, slot protection, token storage [8]
10. Connections screen, first run, demo mode [9, 50]
11. Transactions API [5, 6, 35]
12. Transactions screen and keyboard triage [11, 50]
13. Detail drawer, splits, spreading [12]

50. Demo household on the real server [8]
51. Layouts of the main screens, with sample data [7]
52. Factory tuning, round 2: gates by changed files, no leftovers, health check [34, 37]
53. After a sync: bank categories, rules, bills and types in one step [8, 16, 18, 50]

**M2. Money model**
14. Categories and budgets API [5, 6]
15. Budgets screen [14, 50]
16. Recurring detection API [5, 6, 35]
17. Recurring screen [16, 50]
18. Rules engine [11]
19. Rules manager [18]
20. Accounts, balances, holdings and net worth API [5, 6, 35]
21. Accounts screen [20, 50]

**M3. Insight**
22. Analytics engine [14, 16]
23. Overview [22, 12]
24. Cash flow [22]
25. Saved views and chart export [22]
26. Custom dashboard [25]
27. CSV and JSON exports [22]
28. MCP read tools and general query tool [22, 20]
29. MCP write tools, undo and activity feed [28, 18]

**M4. Release**
30. Upgrade rehearsal, backup screen and retention [4, 6, 7]
31. Clone-and-run: README, configuration errors, both CPU architectures [6, 7]
32. Performance and visual polish [23–31]
33. First live deployment, following private notes kept outside the repo [31, 32]

**Factory**
34. Factory tuning, round 1 [2]

**Factory gates**

37. Faster quick check, and a check that finds weak tests [34]

**Quality**

36. Close the test gaps the mutation check found in the money logic [5, 37]

38. Clean-up after the money model [8, 11, 14, 16, 20]
39. Performance audit of the foundation, the tests and the tools [5, 6, 7, 37]

**Needs the owner, blocks only live use:** a Plaid Trial account and keys, linking real banks, saving the encryption key.

**v1.1:** Copilot CSV import, Apple Card CSV, Apple Card Shortcut.

Schema changes are allowed after M0, one at a time, each with its own migration.
