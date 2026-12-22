# Factory CLI

Run with Node 24. There are no npm dependencies.

```sh
node tools/factory/cli.ts status
node tools/factory/cli.ts candidate <branch> --builder <model> --item <n> [--allow-gate-changes]
node tools/factory/cli.ts merge <full-commit> --item <n> --verifier <model>
```

Gate commands are read from the committed file `main:tools/factory/gates.json`. `--config <file>` is accepted only when that file does not exist on `main`. The default gates are `corepack pnpm install --frozen-lockfile`, `corepack pnpm check:full` and `corepack pnpm check:release`.

`candidate` takes the name of an existing local branch with at least one commit beyond `main`. It rebases that branch onto `main` in a temporary detached worktree with `--no-update-refs`, then runs every gate. After each gate, `HEAD` must still be the candidate and the tree must be unchanged. The source branch is not moved. The candidate commit is printed and kept at `refs/factory/candidates/<sha>`. `--builder` and `--item` are required.

A branch that changes `tools/factory/` and anything outside it is refused. A branch that changes gate files is refused unless `--allow-gate-changes` is given. Gate files are check scripts and devDependencies in `package.json`, `tools/` outside `tools/factory/`, test, lint, type and Playwright configs, the Dockerfile and the compose file. Allowed gate-file changes are listed in the candidate output, the record, and a `Factory-Gate-Files` trailer on the merge commit. Diffs use `--no-renames`.

`merge` requires the full 40-character commit id. The item must be `active` on `main`, with every dependency merged. The record must match the commit, the item, the current gate config, and a zero exit for every gate. The verifier's provider must differ from the builder's. Model names are matched from the start: Claude, Sonnet and Opus are anthropic, GPT is openai, Grok is xai, Gemini is google, and Composer is cursor.

The candidate must not touch `backlog/`. If `main` moved, every intervening commit may change only paths that start with `backlog/`. Merge builds one commit whose parents are current `main` and the candidate. Its tree is the candidate tree with `main`'s `backlog/` and the item file marked merged. The commit carries `Factory-Item`, `Factory-Candidate`, `Factory-Builder` and `Factory-Verifier`.

In the checkout that has `main`, the CLI runs `git merge --ff-only --no-overwrite-ignore`. If `main` is checked out nowhere, it updates the ref from the expected old value. A dirty checkout is refused, including untracked files. An ignored file that the merge would overwrite is refused. The merge never discards checkout content.

## Recovery

Records, builder notes, logs, locks and the candidate ownership file live under the shared git directory in `factory/`.

The lock is a SQLite exclusive transaction. It is released when the process exits, including after `SIGKILL`.

If `merge` is killed, rerun the same command. If `main` already contains the merge and the item file says `merged` with that candidate, and the checkout is clean, the CLI prints `already merged`. If `main` is already at the merge, or the index already matches the merge an interrupted run was making, but the checkout is dirty, the CLI refuses and prints commands to inspect the checkout. It does not reset or delete files. After you confirm the checkout has no edits of its own, finish with the `git merge --ff-only` command printed in that message.

If a git lock file such as `index.lock` or `refs/heads/main.lock` exists, merge refuses and leaves the lock in place. Remove it only after confirming that no git process is using the repository.

If `candidate` is killed, the next `candidate` stops processes whose working directory is inside the recorded worktree, then removes that worktree. `SIGINT` or `SIGTERM` stops the running gate's process group.

The default test run samples crash points. Run the full crash matrix with `FACTORY_FULL_CRASH=1 node --test tools/factory/cli.test.ts`.
