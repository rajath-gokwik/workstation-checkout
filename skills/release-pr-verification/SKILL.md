---
name: release-pr-verification
description: The checkout release PR verification for the user. Use when the #checkout-internal release bot asks the user to "fill the PR verification" or they say "PR verification", "release form", "add my PRs to the release doc". Finds the user's tasks in the release, posts their PR table as a Confluence comment, fills the releases/stable → main rows in the release doc, fills the Google Form, and flags anything not merged.
---

# Release PR verification

## 1. Find the release
- Slack #checkout-internal (C05QDAXN7S7): the bot's ":rocket: New Release Initiated" post (release name e.g. `OND S7 R1 27`)
  and the QA's "Release note for todays release" message with the Confluence page link (space TC, "Checkout Release Task : Sprint …").
- Jira fixVersion id is in the page's "Tasks List" link (`/projects/CHECKOUT/versions/<id>/…`): `fixVersion = <id>`.

## 2. The user's tasks = tickets with their PRs, not their assignee
Assignee moves to QA after dev. Match on GitHub instead:
- `gh search prs <KEY> --author=<user's GitHub login> --owner=GoKwik` (the login from `gh api user -q .login`) for every ticket in the version.
- Also `gh search prs --author=<login> --owner=GoKwik --created=">=<last release>"`: list untagged PRs merged to
  `releases/stable` since the last release (they ship too) and ask whether to include them.
- Ignore `[DO NOT MERGE] dev_deploy` PRs.

## 3. Checks per PR
- PR into `releases/stable` merged? If not, tell the user first: that's the main ask.
- Is it already in main? `gh api repos/GoKwik/<repo>/compare/main...<merge_sha> -q .status`: `behind`/`identical` = already
  shipped; `ahead`/`diverged` = goes out in this release.
- The release PR per repo: `gh pr list -R GoKwik/<repo> --base main --head releases/stable --state open`. Note
  `mergeable=CONFLICTING` ones (whoever opened them) for the user to ping.
- DB / ENV / infra / script changes: read the changed files (migrations, `.env*`, config, k8s, scripts). Usually none.

## 4. Show the user one table, get one OK, then do it all
Draft: Confluence comment table, release-doc rows to fill, form values, flags. Post nothing before the user says yes.

- **Confluence comment** (footer comment via Atlassian MCP, HTML): columns Repo | PR | Jira | Env change | DB Change, one row per
  repo with linked PR numbers, plus the release order between repos when a ticket spans several.
- **Release doc, section 2** (Module/Service | PR): add the releases/stable → main PR link for each of the user's repos whose row is empty.
  Edit in **Chrome** (edit-v2 page, click the cell, type the URL + space, click Update), never a whole-page API rewrite:
  other devs edit the page at the same time and rename rows. If the user's repo's row is missing, add a row at the end
  (Tab from the last cell). Re-read the page after publishing.
- **Google Form** "GK Release: Dev PR Details Filling": open it from the Slack bot's "Submit PR verification" button only. That
  link pre-fills TrackerId + Confluence URL. A bare viewform URL leaves them empty, so ask the user to open it from the button into the
  Chrome tab group. Slack web isn't signed in there. Fields: tick record-email; Number of PRs = **number of repos** (field only takes 0–10);
  DB/ENV/Infra/Scripts counts; ENV communicated = "No. There are no ENV changes." unless there are; verifiers blank when 0.
  Submit, then confirm "Your response has been recorded".
