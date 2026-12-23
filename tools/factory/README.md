# Factory CLI

Run with Node 24. There are no npm dependencies.

```sh
node tools/factory/cli.ts status
node tools/factory/cli.ts candidate <branch> --builder <model> --item <n> [--allow-gate-changes] [--full]
node tools/factory/cli.ts merge <full-commit> --item <n> --verifier <model|none> [--reviewed <full-commit>]
node tools/factory/cli.ts rebase <branch>
node tools/factory/cli.ts doctor [--clean]
node tools/factory/cli.ts setup
```

Gate commands, model providers, extra gate files, artifacts and mutation settings are read from the committed file `main:tools/factory/gates.json`. `--config <file>` is accepted only when that file does not exist on `main`.

`candidate` takes the name of an existing local branch with at least one commit beyond `main`. It rebases that branch onto `main` in a temporary detached worktree with `--no-update-refs`, then runs every gate, recording and printing each gate's duration. After each gate, `HEAD` must still be the candidate and the tree must be unchanged. The source branch is not moved. The candidate commit is printed and kept at `refs/factory/candidates/<sha>`. `--builder` and `--item` are required.

A branch that changes `tools/factory/` and anything outside it is refused. A branch that changes gate files is refused unless `--allow-gate-changes` is given. Built-in gate files are `tools/factory/gates.json`, `scripts` and `devDependencies` in every `package.json`, `tools/` outside `tools/factory/`, `pnpm-workspace.yaml`, test, lint, type and Playwright configs, the Dockerfile and compose files, plus any extra paths listed in `gateFiles` in config. Allowed gate-file changes are listed in the candidate output, the record, and a `Factory-Gate-Files` trailer on the merge commit. Diffs use `--no-renames`.

`merge` requires the full 40-character commit id. The item must be `active` on `main`, with every dependency merged. The record must match the commit, the item, the current gate config, and a zero exit for every gate the candidate's changes need (worked out again at merge). A changed `providers` list is a config change. Model providers are matched from `providers` in config; unknown models or models matching more than one provider are refused, and the verifier's provider must differ from the builder's. `--verifier none` records that no one reviewed the change and the gates alone vouch for it.

The candidate must not touch `backlog/`. If `main` moved, every intervening commit may change only paths that start with `backlog/`. Merge builds one commit whose parents are current `main` and the candidate. Its tree is the candidate tree with `main`'s `backlog/` and the item file marked merged. The commit carries `Factory-Item`, `Factory-Candidate`, `Factory-Builder` and `Factory-Verifier`.

A dirty checkout is refused, including untracked files, and so is a merge that would overwrite an ignored file, an ignored broken symlink, or an ignored file sitting where an incoming folder must go. Moving the `main` ref is one atomic step, and that is the merge. The checkout that has `main` is updated afterwards with a two-way `git read-tree -m -u`, which keeps local edits or refuses.

## Gates by changed files

A gate is a command, which always runs, or `{"run", "paths", "otherwise"}`: `run` when a changed file matches `paths` (`*` stops at `/`, `**` doesn't), else `otherwise` (another gate) or nothing. Everything runs with `--full`, when a gate file or the config changed, or when a changed file matches neither a gate's `paths` nor `known`. The record lists what was skipped.

## While gates run

Each gate runs in a scope `factory-<project>-<pid>-<start>-<n>` with `memory` as its limit (default 6G) and `TMPDIR` under `~/.cache/<project>-gates/`. It is killed after `timeoutSec` (default 1800). On time-out or a signal the gate gets SIGTERM and 30 s to clean up. Without a systemd user session gates run without a scope or memory limit, and `candidate` says so.

## Rebase, review and doctor

`rebase` rebases a branch on `main` in the worktree that has it (or a temporary one). Files in `rebase.join` keep both sides' lines. Then `rebase.command` runs and the changed `rebase.regenerate` files are committed. Any other conflict is named and the rebase is left open; resolve, `git add`, and run `rebase` again.

`merge --reviewed <sha>` lets a review of `<sha>` stand for a different candidate only if both patches are the same, whitespace included (`git patch-id --verbatim` against each one's merge base with `main`, plus file modes and binary contents).

`doctor` exits non-zero for low memory, high load, a gate over 25% slower than its recent median, or leftovers. It looks for `factory-` scopes whose candidate is gone, and for folders: `factory-` and `doctor.prefixes` in the temporary folder and `doctor.dirs`, and everything in the gates cache and `doctor.caches` (relative to home). `--clean` removes those older than 30 minutes that no process uses; in `doctor.caches`, where agents keep their scratch, 12 hours.

`setup` installs a pre-commit hook that lets commits on `main` change only `mainPaths`. It never replaces a different hook.

## Recovery

Records, builder notes, logs, locks and the candidate ownership file live under the shared git directory in `factory/`.

The lock is a SQLite exclusive transaction. It is released when the process exits, including after `SIGKILL`.

If `merge` is killed, rerun the same command. Before the ref moved, nothing has happened and the merge runs again. After it, the CLI finishes updating the checkout and prints `already merged`. If the checkout was caught halfway or holds edits, the CLI changes nothing and prints shell-quoted commands to look at it and finish with `git reset --hard main`. That command discards uncommitted edits, so copy yours first.

If a git lock file such as `index.lock` or `refs/heads/main.lock` exists, merge refuses and leaves the lock in place. Remove it only after confirming that no git process is using the repository.

If `candidate` is killed, the next `candidate` stops the recorded scope and the processes using its folders, then removes them. `SIGINT`, `SIGTERM` or `SIGHUP` stops the running gate and removes them at once.

The default test run samples crash points. Run the full crash matrix with `FACTORY_FULL_CRASH=1 node --test tools/factory/crash.test.ts`.
