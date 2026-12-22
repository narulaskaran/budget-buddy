# Factory CLI

Run with Node 24. There are no npm dependencies.

```sh
node tools/factory/cli.ts status
node tools/factory/cli.ts candidate <branch> --builder <model> --item <n>
node tools/factory/cli.ts merge <commit> --item <n> --verifier <model>
```

`--config <file>` overrides `tools/factory/gates.json`. That file lists the gate commands, an optional `regenerate` command, and artifact paths to copy after the gates pass.

`candidate` rebases the branch onto `main` in a temporary worktree, runs `regenerate` when it is set, commits those files if they changed, runs every gate, and writes a record for that exact commit under the shared git directory (`git rev-parse --git-common-dir`). It prints the candidate commit, the record, and the log and artifact paths. `--builder` is required. A rebase conflict or a failed gate exits non-zero and does not write a record that `merge` will accept. If the branch is checked out in a worktree, its ref is left alone; the commit is kept at `refs/factory/candidates/<sha>`.

`merge` takes a lock, then checks the record, the current gates, ancestry, the item and its dependencies, and that the verifier's provider differs from the builder's. Known names map as Claude, Sonnet and Opus to anthropic, GPT to openai, and Grok to xai. Unknown models are refused. `main` is fast-forwarded when it has not moved. If `main` gained only commits that touch `backlog/`, the CLI creates a merge commit whose tree outside `backlog/` matches the candidate, then adds a bookkeeping commit that writes `state`, `builder`, `verifier` and `commit` into the item file. Any other movement of `main` is a stale base. The checkout that has `main` is updated, and a dirty checkout is refused.

## Recovery

Records, logs, the lock and the merge journal live under the shared git directory in `factory/`. Writes use a temporary file and a rename.

The lock is an exclusive SQLite transaction plus an owner file with the holder pid and process start time. A dead holder releases the SQLite lock. A leftover owner file is replaced only by the process that holds that lock, so two waiters cannot both steal it. A recycled pid does not count as the original holder, because the start time differs.

If `merge` is killed, rerun the same command. The journal records the planned commits. A kill before the ref moves, after the ref moves and before the checkout updates, or before the bookkeeping commit is finished by that rerun. A second rerun does nothing further: the bookkeeping commit is created once.

If `candidate` is killed, remove any leftover worktree with `git worktree remove --force <path>` and delete the temporary directory. `main` and the source branch are not moved by a failed candidate.
