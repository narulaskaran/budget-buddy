# Factory CLI

Run with Node 24. There are no npm dependencies.

```sh
node tools/factory/cli.ts status
node tools/factory/cli.ts candidate <branch> --builder <model> --item <n> [--allow-gate-changes]
node tools/factory/cli.ts merge <full-commit> --item <n> --verifier <model>
```

Gate commands, model providers, extra gate files, artifacts and mutation settings are read from the committed file `main:tools/factory/gates.json`. `--config <file>` is accepted only when that file does not exist on `main`.

`candidate` takes the name of an existing local branch with at least one commit beyond `main`. It rebases that branch onto `main` in a temporary detached worktree with `--no-update-refs`, then runs every gate, recording and printing each gate's duration. After each gate, `HEAD` must still be the candidate and the tree must be unchanged. The source branch is not moved. The candidate commit is printed and kept at `refs/factory/candidates/<sha>`. `--builder` and `--item` are required.

A branch that changes `tools/factory/` and anything outside it is refused. A branch that changes gate files is refused unless `--allow-gate-changes` is given. Built-in gate files are `tools/factory/gates.json`, `scripts` and `devDependencies` in every `package.json`, `tools/` outside `tools/factory/`, `pnpm-workspace.yaml`, test, lint, type and Playwright configs, the Dockerfile and compose files, plus any extra paths listed in `gateFiles` in config. Allowed gate-file changes are listed in the candidate output, the record, and a `Factory-Gate-Files` trailer on the merge commit. Diffs use `--no-renames`.

`merge` requires the full 40-character commit id. The item must be `active` on `main`, with every dependency merged. The record must match the commit, the item, the current gate config, and a zero exit for every gate. Model providers are matched from `providers` in config; unknown models or models matching more than one provider are refused, and the verifier's provider must differ from the builder's.

The candidate must not touch `backlog/`. If `main` moved, every intervening commit may change only paths that start with `backlog/`. Merge builds one commit whose parents are current `main` and the candidate. Its tree is the candidate tree with `main`'s `backlog/` and the item file marked merged. The commit carries `Factory-Item`, `Factory-Candidate`, `Factory-Builder` and `Factory-Verifier`.

A dirty checkout is refused, including untracked files, and so is a merge that would overwrite an ignored file, an ignored broken symlink, or an ignored file sitting where an incoming folder must go. Moving the `main` ref is one atomic step, and that is the merge. The checkout that has `main` is updated afterwards with a two-way `git read-tree -m -u`, which keeps local edits or refuses.

## Recovery

Records, builder notes, logs, locks and the candidate ownership file live under the shared git directory in `factory/`.

The lock is a SQLite exclusive transaction. It is released when the process exits, including after `SIGKILL`.

If `merge` is killed, rerun the same command. Before the ref moved, nothing has happened and the merge runs again. After it, the CLI finishes updating the checkout and prints `already merged`. If the checkout was caught halfway or holds edits, the CLI changes nothing and prints shell-quoted commands to look at it and finish with `git reset --hard main`. That command discards uncommitted edits, so copy yours first.

If a git lock file such as `index.lock` or `refs/heads/main.lock` exists, merge refuses and leaves the lock in place. Remove it only after confirming that no git process is using the repository.

If `candidate` is killed, the next `candidate` stops processes whose working directory is inside the recorded worktree, then removes that worktree. `SIGINT` or `SIGTERM` stops the running gate's process group.

The default test run samples crash points. Run the full crash matrix with `FACTORY_FULL_CRASH=1 node --test tools/factory/crash.test.ts`.
