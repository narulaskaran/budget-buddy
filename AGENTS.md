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
