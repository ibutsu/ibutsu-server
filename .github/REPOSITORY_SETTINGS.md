# Required GitHub Repository Settings

These settings are applied manually in the GitHub UI by maintainers (not via code or API).

## Checklist (per repository)

1. Require review from Code Owners (branch protection)
2. Fork workflow approval for all outside collaborators
3. Default workflow permissions: read-only (contents and packages)
4. "Allow GitHub Actions to create and approve pull requests" unchecked
5. Require 2 approvals (non-author) for PRs
6. Dismiss stale PR approvals on new commits
7. Ruleset "Require Fork for Contributors" (bypass: admins and bots)

## Tracking

| Repository | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|
| ibutsu-server | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| ibutsu-client-python | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| ibutsu-client-javascript | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| pytest-ibutsu | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| playwright-ibutsu | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| ibutsu-utils | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| mocha-ibutsu-reporter | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
