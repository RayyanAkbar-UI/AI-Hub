# ADR-008 — CI checks and founder approval before merge

Date: 2026-12-23
Status: proposed. Rayyan chose "CI plus founder approval" on 2026-12-23.
Owner: Coordinator

## Decision

- `main` and `phase/*` accept changes only through a pull request. Force pushes and deletion are blocked, and nobody can bypass the rules.
- The CI jobs `checks` and `browser` must pass on an up-to-date branch. Their names are fixed, because the ruleset refers to them.
- The `founder-approval` job waits in the protected GitHub environment `founder-approval`, whose only reviewer is Rayyan. A new commit starts a new request, so an approval covers one commit only.
- The job has no `if` condition, because GitHub reports a skipped job as successful.
- Approval does not merge. Merging still needs Rayyan's explicit instruction.

## Limits

- The `founder-approval` check blocks merges only after Rayyan adds it to the ruleset, once this workflow is on `phase/p0`. Until then, it is informational.
- A pull request runs its own version of the workflow. Read the diff of any change under `.github/workflows` before merging.
- Agents work through Rayyan's GitHub account, so GitHub cannot tell their actions from Rayyan's. Agents must never approve, reject or re-run this check. Whether their connection would block an approval is NOT TESTED.
- "Prevent self-review" stays off in the environment, because agents open pull requests under Rayyan's account.

## Evidence

- Waiting: the job stopped for approval on pull requests 1 and 3.
- Rejection: Rayyan rejected [run 51261641272](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51261641272), and the check failed.
- New commit: this record was pushed as a second commit to pull request 3. The checks on that commit show whether a new approval was requested.
- Merge blocked by a missing approval: NOT RUN. It can be tested once the check is required.

## Rollback

Remove `founder-approval` from the ruleset first, then delete the workflow. In the opposite order, the required check never reports and every merge is blocked.
