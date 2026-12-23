# ADR-008 — CI checks and founder approval before merge

Date: 2026-12-23
Status: accepted by Rayyan at G0 on 2026-12-23, including the limits documented here
Owner: Coordinator

## Decision

- `main` and `phase/*` accept changes only through a pull request. Force pushes and deletion are blocked, and nobody can bypass the rules.
- The checks `checks`, `browser` and `founder-approval` must pass on an up-to-date branch. Their names are fixed, because the ruleset refers to them.
- The `founder-approval` job waits in the protected GitHub environment `founder-approval`, whose only reviewer is Rayyan. A new commit starts a new request, so an approval covers one commit only.
- The job has no `if` condition, because GitHub reports a skipped job as successful.
- Approval does not merge. Merging still needs Rayyan's explicit instruction.
- ChatGPT reviews a pull request on GitHub when it is marked ready for review. Its verdict is advisory. It is neither founder approval nor a merge instruction.
- Since G0, Rayyan is asked to authorize a merge only after ChatGPT has posted its final verdict on the exact head commit.

## Limits

- A pull request runs its own version of the workflow. Read the diff of any change under `.github/workflows` before merging.
- Agents work through Rayyan's GitHub account, so GitHub cannot tell their actions from Rayyan's. Agents must never approve, reject or re-run this check. Whether their connection would block an approval is NOT TESTED.
- "Prevent self-review" stays off in the environment, because agents open pull requests under Rayyan's account.
- A merge made under Rayyan's account can publish the account's email address as the commit author. GitHub's email privacy setting must be on, and the author of each merge commit is checked.
- ChatGPT's comments appear under Rayyan's login, as do comments and approvals made by agents. A comment counts as ChatGPT's only if the GitHub API field `performed_via_github_app` names `chatgpt-codex-connector`, owned by `openai`.
- A direct push to a protected branch is NOT RUN as a test. The rules were confirmed through GitHub's API.
- `phase/gate-test` was used for the merge gate test. The rules block its deletion.

## Evidence

- Waiting: the job stopped for approval on pull requests 1, 3 and 5.
- Rejection: Rayyan rejected [run 51261641272](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51261641272), and the check failed.
- New commit: the second commit of pull request 3 started a new request, and Rayyan approved it in [run 51262641942](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51262641942).
- Merge with a pending approval: GitHub refused to merge pull request 5 and named the waiting check.
- Merge after a rejection: Rayyan rejected [run 51264240538](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51264240538), and GitHub refused the merge again.

## Rollback

Remove `founder-approval` from the ruleset first, then delete the workflow. In the opposite order, the required check never reports and every merge is blocked.
