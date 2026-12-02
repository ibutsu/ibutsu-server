GitHub Repository Settings
==========================

Security settings applied to the Ibutsu GitHub repositories. They were applied on
2026-12-02 by a maintainer using the GitHub API, one reviewed request at a time.

Repositories: ``ibutsu-server``, ``ibutsu-client-python``, ``ibutsu-client-javascript``,
``pytest-ibutsu``, ``playwright-ibutsu``, ``ibutsu-utils``, ``mocha-ibutsu-reporter``.

Settings
--------

All settings below are applied on every repository.

#. Require review from Code Owners (branch protection or ruleset).
#. Fork workflow approval for all outside collaborators.
#. Default workflow permissions: read-only (contents and packages).
#. "Allow GitHub Actions to create and approve pull requests" unchecked.
#. Require 1 approval for pull requests. Authors cannot approve their own pull
   requests; admins and org owners can bypass when merging.
#. Dismiss stale pull request approvals on new commits.
#. Ruleset "Require Fork for Contributors": blocks branch creation. Bypass: admins,
   org admins and the Renovate app.

Review rules by repository
--------------------------

.. list-table::
   :header-rows: 1
   :widths: 40 30 30

   * - Repository
     - Mechanism
     - Admin override when merging
   * - ibutsu-server
     - Branch protection on ``main``
     - Yes (``enforce_admins`` is off)
   * - ibutsu-client-javascript, playwright-ibutsu
     - Existing default-branch ruleset
     - Yes (admin and org admin, always)
   * - ibutsu-client-python, pytest-ibutsu, ibutsu-utils, mocha-ibutsu-reporter
     - Default-branch ruleset
     - Yes (admin and org admin, pull request merges only)

Notes
-----

* The existing ``copilot_code_review`` rule on ibutsu-client-javascript and
  playwright-ibutsu was a duplicated pair that GitHub rejected on update. The update
  replaced it with a single rule.
* Code owner review needs the ``CODEOWNERS`` file added to each repository.
* The Renovate GitHub app must be enabled on each repository for SHA pinning of
  GitHub Actions.
