# Required GitHub Repository Settings

Applied on 2026-12-02 by a maintainer using the GitHub API, one reviewed request at a time.

## Checklist (per repository)

1. Require review from Code Owners (branch protection or ruleset)
2. Fork workflow approval for all outside collaborators
3. Default workflow permissions: read-only (contents and packages)
4. "Allow GitHub Actions to create and approve pull requests" unchecked
5. Require 1 approval for PRs (authors cannot approve their own PRs; admins and org owners can bypass when merging)
6. Dismiss stale PR approvals on new commits
7. Ruleset "Require Fork for Contributors" (blocks branch creation; bypass: admins, org admins, Renovate app)

## Tracking

| Repository | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|
| ibutsu-server | [x] | [x] | [x] | [x] | [x] | [x] | [x] |
| ibutsu-client-python | [x] | [x] | [x] | [x] | [x] | [x] | [x] |
| ibutsu-client-javascript | [x] | [x] | [x] | [x] | [x] | [x] | [x] |
| pytest-ibutsu | [x] | [x] | [x] | [x] | [x] | [x] | [x] |
| playwright-ibutsu | [x] | [x] | [x] | [x] | [x] | [x] | [x] |
| ibutsu-utils | [x] | [x] | [x] | [x] | [x] | [x] | [x] |
| mocha-ibutsu-reporter | [x] | [x] | [x] | [x] | [x] | [x] | [x] |

## Where items 1, 5 and 6 live

| Repository | Mechanism | Admin override when merging |
|---|---|---|
| ibutsu-server | Branch protection on `main` | Yes (`enforce_admins` is off) |
| ibutsu-client-javascript, playwright-ibutsu | Existing default-branch ruleset | Yes (admin and org admin, always) |
| ibutsu-client-python, pytest-ibutsu, ibutsu-utils, mocha-ibutsu-reporter | Default-branch ruleset | Yes (admin and org admin, PR merges only) |

## Notes

- The existing `copilot_code_review` rule on ibutsu-client-javascript and playwright-ibutsu was a duplicated pair that GitHub rejected on update. The update replaced it with a single rule.
- The Renovate GitHub app must be enabled on each repo for SHA pinning (IQE-4313).
