# CircleCI Workflows (Orca plugin)

A sidebar panel and status bar item for CircleCI in the focused Orca workspace.

- **Workflows**: the workflows of the last 15 pipelines (optionally only the current branch),
  with passed / failed / active / on-hold counts.
- **Insights**: success rate, median and p95 duration, runs per day and the last results per workflow.
- **Workflow detail**: job timeline, jobs table, re-run from failed / re-run all / cancel, and
  Approve for held approval jobs.
- **Status bar**: `CircleCI passing` / `N failing` / `N running` / `on hold` for the current
  branch's newest pipeline; optional notification when a workflow finishes or waits for approval.

Auth: a CircleCI personal API token, pasted into the panel and kept in Orca's encrypted plugin
secrets. `CIRCLECI_TOKEN` or the `token:` in `~/.circleci/cli.yml` also work.
The project slug comes from the workspace's `origin` remote (`gh/…`, `bb/…`), or the
"Project slug override" setting (needed for `circleci/<org>/<project>` GitHub App / GitLab projects).
