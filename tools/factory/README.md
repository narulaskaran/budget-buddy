# Factory CLI

Run with Node 24. There are no npm dependencies.

```sh
node tools/factory/cli.ts status
node tools/factory/cli.ts candidate <branch> --builder <model> --item <n>
node tools/factory/cli.ts merge <full-commit> --item <n> --verifier <model>
```

Gate commands are read from the committed file `main:tools/factory/gates.json`. If `main` does not have that file yet, pass `--config <file>`. There is no environment override. The default gates are `corepack pnpm install --frozen-lockfile`, `corepack pnpm check:full` and `corepack pnpm check:release`. `regenerate` is optional.

`candidate` refuses `main`, rebases the branch onto `main` in a temporary detached worktree, runs `regenerate` when set, then runs every gate. After each command, `HEAD` must still be the candidate and the tree must be unchanged. A failed gate deletes the record. The source branch is not moved. The candidate commit is printed and kept at `refs/factory/candidates/<sha>`. `--builder` and `--item` are required. One candidate runs at a time.

A branch that changes `tools/factory/` and anything outside it is refused. If the branch changes other gate-related files, `candidate` prints a note so the verifier looks at them.

`merge` requires the full 40-character commit id. The item must be `active` on `main`, with every dependency merged. The record must match the commit, the current gate config, and a zero exit for every gate. The verifier's provider must differ from the builder's. Model names are matched from the start: Claude, Sonnet and Opus are anthropic, GPT is openai, and Grok is xai.

The candidate must not touch `backlog/`. If `main` moved, every intervening commit, including merges, may change only paths that start with `backlog/`. Merge then builds one commit whose parents are current `main` and the candidate. Its tree is the candidate tree with `main`'s `backlog/` and the item file marked merged. Paths outside `backlog/` must match the candidate, including mode. The commit carries `Factory-Item`, `Factory-Candidate`, `Factory-Builder` and `Factory-Verifier`.

In the checkout that has `main`, the CLI runs `git merge --ff-only --no-overwrite-ignore`. If `main` is checked out nowhere, it updates the ref from the expected old value. A dirty checkout is refused, including untracked files, regardless of `status.showUntrackedFiles`. An ignored file that the merge would overwrite is refused. Git lock files are reported and never deleted.

## Recovery

Records, logs, locks and the candidate ownership file live under the shared git directory in `factory/`.

The lock is a SQLite exclusive transaction. It is released when the process exits, including after `SIGKILL`.

If `merge` is killed, rerun the same command. If `main` already contains a commit with the matching trailers, the CLI prints `already merged` and does not create another commit. A checkout left half-updated is finished only when every differing path already matches `main` or the merge result, so nothing unique is discarded. Otherwise the merge is planned again from current `main`.

If `candidate` is killed, the next `candidate` removes only the worktree named in its ownership file. It does not prune other worktrees. `SIGINT` or `SIGTERM` stops the running gate's process group and removes the temporary worktree.
