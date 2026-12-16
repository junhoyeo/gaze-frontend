# CLA check: maintainer setup

This repository uses the CLA check from Tokscale ([junhoyeo/tokscale](https://github.com/junhoyeo/tokscale), squash commit `1df80318`), adapted for a repository that is entirely in scope:

- Every pull request needs signatures. There is no path filter and no scope check.
- The repository owner is not exempt. Junho Yeo signs once, like every other contributor. Only GitHub bot accounts are skipped.
- The storage starts empty. No signatures are imported from Tokscale or any other project.

The check records consent. It does not decide legal questions or grant rights by itself.

## Who signs

- The pull request author, and every commit author and co-author (`Co-authored-by` trailer) that GitHub links to an account. Contributors are matched by numeric GitHub account ID, not by login or email.
- A renamed account keeps its signature. A new account that reuses a signed login does not inherit it.
- A commit author that GitHub cannot link to an account fails the check. A signed committer or pull request author does not replace the unidentified author.
- GitHub bot accounts (type `Bot`, or the reserved `[bot]` login suffix) are skipped. A git author name alone never makes someone a bot.
- Consent is only an entire comment equal to `I have read the CLA Document and I hereby sign the CLA`, posted on the pull request by the person who signs. Quotes, blockquotes, refusals, added lines, other casing and other whitespace do not count. Trailing line breaks are ignored when matching and preserved in the stored comment body. `recheck` asks for a new evaluation; it is not consent.
- The workflow never signs for anyone. It comments only to ask for missing signatures and later edits that same comment. Its own comment is never counted as consent.

## Rollout

Nothing is live until `.github/workflows/cla.yml` is on the default branch. GitHub runs `pull_request_target` and `issue_comment` workflows from the default branch, so the pull request that adds the workflow is not checked itself. From the moment it is merged, the check runs on the next event of every open pull request. Follow this order.

### 1. Approve the documents

The owner reviews and approves `CLA.md`, `LICENSING.md` and `LICENSE`. A legal review is recommended.

### 2. Verify the signature storage before merging the workflow

The check stores signatures in `signatures/cla.json` on the `cla-signatures` branch. Both the branch and the file must exist. The workflow never creates or replaces them. This repository already has an [empty initial ledger at `c89363a5`](https://github.com/junhoyeo/gazeprotocol-frontend/blob/c89363a560d0538907290168be4392609469a504/signatures/cla.json). Inspect the current branch and preserve all entries. Do **not** repeat initialization for an existing ledger.

The steps below document first-time setup:

1. Check the identity and the remote: `git config user.name` and `git config user.email` must give `Junho Yeo <i@junho.io>`; `git remote -v` must point at `junhoyeo/gazeprotocol-frontend`.
2. Check that the branch does not exist yet: `git ls-remote --heads origin cla-signatures` prints nothing. If it exists, stop. Inspect its JSON and keep every signature in it.
3. Create a new worktree instead of switching a shared checkout: `git fetch origin main`, then `git worktree add -b cla-signatures ../gazeprotocol-frontend-cla-signatures origin/main`.
4. From the reviewed checkout of this change, create the seed: `bun .github/scripts/cla/initialize.mjs ../gazeprotocol-frontend-cla-signatures/signatures/cla.json`. The initializer only writes a new local file. It refuses to overwrite one, and never creates a branch, contacts GitHub, commits or pushes. The seed is `{ "signedContributors": [] }`.
5. In the new worktree, stage only `signatures/cla.json` and commit it as `docs(cla): initialize signature storage`. Check the author with `git log -1 --format='%an <%ae> | %cn <%ce>'`. Push only that branch: `git push origin cla-signatures`.
6. Confirm the remote file: `gh api 'repos/junhoyeo/gazeprotocol-frontend/contents/signatures/cla.json?ref=cla-signatures' --jq .content | base64 --decode`.
7. Optionally protect the branch against deletion and force pushes. Do not add a rule that stops this repository's `GITHUB_TOKEN` from updating the file.

The workflow records each new signature through the Contents API as a commit by `github-actions[bot]`, titled `docs(cla): record signatures for #<number>`. Treat the branch as public evidence and keep its history. Do not rewrite, squash or re-author these commits, and never add or edit a signature by hand.

### 3. Merge the workflow

Merge the pull request that adds the workflow after steps 1 and 2. If the storage is missing, the `CLA` status reports an error and the job log says `CLA storage is not initialized`. Create the storage, then post `recheck`.

### 4. Test with the unsigned owner in a second pull request

The workflow cannot check its own introduction. [Draft PR #19](https://github.com/junhoyeo/gazeprotocol-frontend/pull/19) is the owner test. A local dry run using the pull request’s real metadata found one unsigned account, `junhoyeo`. It did not write a signature or publish a status.

1. After step 3, mark the draft ready for review or post `recheck` on it. If the draft has already closed, open a new owner-authored pull request.
2. Expected: the `CLA` status fails, and the check comments `Awaiting a signature from: @junhoyeo.`
3. The owner posts `recheck`. Expected: the status still fails and nothing is recorded.
4. The owner reviews `CLA.md` and, if he agrees, posts the exact sentence himself as the whole comment.
5. Expected: `signatures/cla.json` on `cla-signatures` gains one entry with the owner's numeric account ID, the comment ID and URL, the time, the repository ID and the pull request number. The status passes, and the check edits its comment to say that all identified human contributors have signed.
6. Post `recheck` again. Expected: the status still passes and the file still has one entry for the owner.
7. On the other open pull requests, post `recheck` or push to refresh their status.

Nobody else may post the sentence for the owner, and a pull request description is never a signature.

### 5. Require the status after step 4

The commit status context is `CLA`. The job names, `Resolve trusted PR head` and `CLA metadata check`, are not the result. After step 4, require `CLA` on `main` without administrator or other bypasses. Until the repository rule is enabled, a failed status does not by itself block a merge.

## Workflow behavior and trust boundary

- The workflow has no permissions at the top level. The `resolve` job only reads (`contents: read`, `pull-requests: read`) and outputs a validated head SHA. The `cla` job has `contents: write` for the signature file, `pull-requests: write` for its comment and `statuses: write`. GitHub cannot narrow `contents: write` to one branch or path, so the trusted default-branch code is part of this boundary.
- Both jobs check out only `.github/scripts/cla` from `refs/heads/<default branch>`, with a pinned `actions/checkout` and no persisted credentials. They never check out, install or import pull request code, and comment text never reaches a shell. The scripts use only Node built-ins and run on the runner's preinstalled `node`, so the job installs nothing.
- The tests run with `bun test` in the unprivileged `Frontend validation` workflow, which has a read-only token. That job may run proposed code; the privileged job never does.
- The check reads every page of commits, commit authors, comments and open pull requests. Incomplete or inconsistent GitHub responses fail closed.
- Runs for the same head SHA are serialized, and the privileged job checks that the head still matches before it writes. Storage writes use the file SHA as a compare-and-swap and retry HTTP 409 conflicts up to three times. Any other write error fails the check, so a signature is never reported as recorded unless it was written.
- A missing branch or file (HTTP 404) fails with setup instructions. 401, 403, rate limits and other errors are never treated as an empty signature list.
- Closed pull requests are skipped. Reopening, retargeting, new commits, ready-for-review and `recheck` evaluate the current state. A draft is checked like any other pull request.

## Limits

- Commit statuses belong to a commit, not a pull request. The check fails when two open pull requests share the same head commit. Use distinct head commits, then post `recheck`.
- A push to the base branch does not trigger the check. If a pull request's base moved since its last result, post `recheck` and wait for a new result before merging.
- The tests use mocked GitHub responses and fictional accounts. Step 4 checks live permissions. Neither test establishes legal validity.

## Local commands

```sh
bun test tests/cla.test.mjs
```

For a read-only diagnostic, `bun .github/scripts/cla/check.mjs --dry-run` reads the GitHub Actions inputs (`GITHUB_EVENT_PATH`, `GITHUB_EVENT_NAME`, `GITHUB_REPOSITORY` and `GITHUB_TOKEN`). It reads metadata and storage and writes nothing. Never run pull request code with a token that can write.
