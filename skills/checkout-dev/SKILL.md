---
name: checkout-dev
description: The user's dev workflow for CHECKOUT Jira tasks and GitHub security findings (GoKwik/security-vulnerabilities) — how they want tickets read, findings verified, questions asked, branches, commits, tests, reviews and PRs done. Load it at the start of every dev task (Workstation's sessions with a description do this automatically).
---

# checkout-dev

How the user works on dev tasks. Repo knowledge stays in each repo's CLAUDE.md / wiki and their memory; this skill holds
only their preferences, corrections and flows. Workstation updates it after each task; every ~2 weeks it gets the
holistic pass in ~/.claude/skills/checkout-oncall/maintenance.md.

Everything posted or drafted in the user's name follows the writing skill (~/.claude/skills/writing).
Creating or editing Jira tickets (sprint tasks too): ADF with link marks, smart links and mentions, then read back —
see ~/.claude/skills/checkout-oncall/jira.md › "Any Jira text Claude writes: ADF only". Load this skill before any Jira write.

## Workflow

- Read the ticket (when there is one) and the code, decide, build, test. Don't ask before reading or local work; ask only
  for decisions that are really theirs (scope, behaviour changes, which branch to base on).
- Check before you say it: causes from the code or logs; a teammate's PR from its diff, not its title; an undocumented
  type's meaning from whoever owns it, never a guess you build on (2 Dec, `gkp-internal-coupon`).
- One task = its own branch per repo, ideally in a worktree beside the repo (`../.wt-<name>`), so parallel tasks don't collide.
- The Workstation repo (~/oncall-console) is local-only: commit, never push.

## Repos & branches

- Local clones live in ~/Desktop/gokwik_repos/ (e.g. api.getkwik.co, with task copies beside it).
- The default branch comes from `gh repo view <repo> --json defaultBranchRef`, not the clone's `origin/HEAD` (in
  api.getkwik.co it still pointed at `master` while GitHub's default is `main`, 1 Dec). Who consumes a field/API: check
  the newest remote branch (`git fetch`, `releases/stable`), not the local checkout, which can be months old.
- New worktree's node_modules (hooks fail without it) and HTTPS push when SSH times out: dev-env.md › Worktrees. zsh ref
  quoting (`"${B}:path"`): ~/.claude/skills/checkout-oncall/queries.md › Code reading.
- Merge conflicts: resolve only the conflict hunks, never `git checkout --theirs <file>`; test-block conflicts and
  back-merges: dev-env.md › Worktrees.
- "Safe to merge / just additive?" = read the diff and check every consumer (platform-resolver's: dev-env.md › Prod checks).

## Security findings (GitHub issues)

- GitHub issues (e.g. GoKwik/security-vulnerabilities, labelled repo:<name>) are not Jira or oncall tickets: no KwikScout,
  no Jira. Don't comment on or close the GitHub issue unless they ask (30 Nov).
- Before triaging or fixing one, read [security.md](security.md): verifying the claim, triage filter, closing, fix
  priority, competing teammate PRs, env fallbacks, guards after release.

## Cross-team integration reviews

- Another team asks core to change a shared internal API (new fields, new checks): find every caller first
  (`gh search code --owner GoKwik "<route>"`) and their PRs/rollbacks, and check that the IDs they send are the ones
  core stores (CHECKOUT-30708: the thank-you page shares the cancel API; KwikPass sends `gkp_id`, core orders hold `old_id`).
- Customer ids: the uni-customer id is the direction. Where it's available (on the order or in the request), recommend using
  it directly; don't argue it away on call volume or cost ("this is our direction right so we need to do it that way", #1731, 22 Dec).

- Reviewing another team's service (tax service, CHECKOUT-30778): the discovery-review skill. In a config migration, show
  examples and split service bugs (fix the check) from merchant config errors (the merchant fixes them).
- "Check each flow end to end, don't assume" (CHECKOUT-29140 rewards v4): pin every repo at a commit in detached worktrees,
  trace each integration through every stage (config → list → apply → re-price → remove → pre-order → order write → redeem →
  failure → refund → earn → security), back each line with file:line in today's and the new code, mark anything unproven
  UNVERIFIED. Then `codex exec --sandbox read-only` on each trace; settle disagreements by reading the code, list the rest.
- Reviewing a teammate's scenario/failure doc for product (CHECKOUT-30362): check its "today" column in code, count each
  scenario on prod logs (dev-env.md › Prod checks) before accepting its priorities, and compare its suggestions with what
  product already signed off on the related ticket's comments.
- A requirements doc for another team: one item per gap with what their code does today (cited), what to build, why
  (merchant, money or customer impact), a done-when test and blockers; ranked by phase, decisions they need first at the
  top. Have a reviewer read it as that team, check every table row has as many cells as its header, publish as a Claude Doc.
- Answering another team's questions on a ticket we raised (EL-13541 Ellora PATCH): verify every answer in both codebases
  before drafting (order_service / cart_service clones sit beside core-api). Ask only for what core-api needs: keep their
  API as narrow as their plan if core-api can route the rest through existing APIs, and say "this is for you to decide"
  for their internal choices instead of "not needed".
- Ellora (order mapping, widening a reads env, UI → shipping-service deploy order, release page): dev-env.md › Ellora. A
  bypass fix (`skipEllora`) comes with the root-cause fix beside it.

## Testing

- Deploys (incl. the shared `dev_deploy` and teammates overwriting it), Vault, dev Redis/services, the test store, Shopify
  test apps and prod read-only checks: `dev-env.md`. Read it before any end-to-end test. Test only on the test store; back
  up any row you change and restore it after.
- core-api integration tests (setup: dev-env.md › Worktrees): run only the suites touching the change; ~18 suites
  already fail on `releases/stable` (8 Dec), so compare a failure against a base worktree before blaming the change.
- Jest with `--maxWorkers=2` and only the tests you need (a path or `-t`): two sessions testing at once froze their 16 GB
  Mac twice. Never run a full suite while a push's pre-push gate runs: both time out and the push fails.
- End-to-end means through to a placed order (COD on the test store), not just API checks ("until order placement?").
  Verified means the logs show the guarded code path ran: UAT probes "passed" with 200s because incomplete bodies never
  reached it (30 Nov). "Is it tested fully?": each setup/step tested or not (and why), against the paths that run day to
  day, not only the change's own; every untested case gets a way to handle it. A count that changes between rounds gets
  a reason.
- **Hooks**: never skip them, and hotfix-branch PRs get no CI. The one agreed exception is platform-resolver's pre-push; ask
  before the first time (dev-env.md › Worktrees, also the checks gokwik.pdp worktrees skip silently).
- Mapping changes get checked on real prod documents, not only unit tests: dev-env.md › Ellora (83 orders found 2 bugs).
- Real rows: the workstation MCP's `data_sources` / `data_query`. Prod is read-only; sandbox/local sources write straight away,
  so be deliberate. Results are unmasked: keep customer data out of fixtures, commits and PRs.
- Merchant m_id ↔ integer id: the merchant service (dev-env.md › Prod checks), not core DB's `merchants_backup`.

## Releases

- Prod facts get checked one by one (Vault, code, logs, a live probe), never filled in from UAT ("dont do (going by UAT).
  check and verify. dont assume"). "Is it safe to release?": compare what we send (calls, payloads) with the code from the
  last time it worked, check each type/null change against the code that reads the field, back data-flow claims with prod
  numbers (refunds in the last 24 h); then say what is confirmed and what only prod can prove, never 100%.
- Env changes: reuse existing keys/values when they say so; list them as `KEY = <copied from <vault path> → KEY>`.
- Cross-service order: DB migration → producer (merchant service) fully rolled out → platform-resolver → consumer
  (core-api), each verified before the next; ops scripts only after all are live. Settle the producer's shape before
  changing a consumer (30 Nov).
- Vault batches for someone else to apply, GUI JSON, when a service counts as verified: dev-env.md › Vault. Hotfix
  images and Prod Deploy's Main Code Check (#1741/#1742): dev-env.md › Prod hotfix release.

## One-off prod scripts / backfills

- Where they run, env file (never assume what's in it), logs, testing first: dev-env.md › One-off prod scripts.
- Say up front which credentials and env a job needs. Offer the no-creds option (data baked in) next to the DB one and let
  them pick (they picked DB: core reader host/user from core-api's READER_DB_*).
- Secrets: never write a password they paste into a file, Slack message or draft, even when they ask; leave a
  placeholder and tell them to attach/upload it themselves. S3 console "Open" on a `.env` downloads it: read key names only,
  if at all, and delete the download.

## Reviews & PRs

- **Agree the approach before pushing** (~/.claude/CLAUDE.md): show the concrete design (numbers, edge cases) and wait for
  their yes. Then branch pushes and `gh pr create/edit` run without a prompt; `report_prs` with each URL as soon as that PR is
  ready, don't batch. With no PR, say it's done; they mark the session done (`mark_done` is the PM pass's only).
- **Independent review of our own PRs**: before calling one ready, `codex exec --sandbox read-only` on its diff (Codex down: a
  separate agent that gets the diff, not your conclusions). Check each finding in the code, fix the real ones, then say it was
  done. Your own tests and re-reading don't count (missed on core-api #1766 / checkoutscripts #42, 22 Dec).
- They review on GitHub in their browser: no review summaries, diff panels or check lists. "Open the PR/issue" = `open <url>`;
  when the thread has moved on, open that item's PR.
- **Live state, every time**: before calling a PR or issue open, fixed, mergeable or in need of a rebase, re-fetch it
  (`gh pr view --json state`, `gh issue view`, `gh pr list`); teammates merge between turns and the console's list lags.
  Status questions ("what's pending") skip anything merged to releases/stable or main.
- Reviewing a ticket's PRs: its latest Jira comment may list PRs in several repos (pdp + core); each gets its own
  `propose_review` card (`pr` = its URL). For a reverted earlier attempt, read the revert commit/PR in every repo for the
  reason before guessing (CHECKOUT-29625: core's revert said "hold until Ellora fields land").
- Every review gets a code-quality pass besides correctness (18 Dec, #1725): for each new function, parameter, branch and
  flag ask whether it's needed (can its value vary? is there an existing helper? could one existing check carry it?),
  and whether it reads well (names, function length, nesting, copy-pasted logic, comments that restate code). Findings
  name the simpler version. Nits go in the summary if anywhere, not inline: they posted every CHECKOUT-28710 approval with
  its nit comments unticked. Once the approval is posted, these findings go on a COMMENT card; the verdict stays.
- **Updated PR** (new commits since your review): `git fetch origin pull/N/head`, diff from the last reviewed sha. If the push
  is only a base merge, `git show --remerge-diff <merge>` shows the hand edits and `git diff <base>...<head>` the PR's own
  code; check what came in on the same path. Check each of their posted comments is addressed (`gh api .../pulls/N/comments`),
  read the other reviewers' threads, run the touched suites in a detached worktree, then a fresh `propose_review` card on the
  new head. A push dismisses an approval in api.getkwik.co and shipping-service: say whether it needs posting again (#1680, CHECKOUT-30524, shipping-service #168).
- Before saying a PR is ready to merge, `gh pr checks`: red CI is not ready (pdp #832 merged with a failing typecheck),
  except the always-failing lints in dev-env.md › Jenkins standardPipeline builds.
- A field passing through middle services (shipping-service → domain-aggregator → core): in the review summary name
  each hop with no PR and why it needs none (DA: `map[string]any` pass-through, list.go buildShippingSection).
- "Is this Greptile comment valid?": check the commit it reviewed (its "Last reviewed commit" can be stale vs the PR
  head), trace the claim in code, then size it on prod (e.g. SKIP_GK_LINE_KEY: do the merchant's `tag:GoKwik` Shopify
  orders carry `_gk_line_key`?). Give the verdict plus a 2-sentence reply draft; post only on their OK (#1667).
  "In general?" means across merchants too (dev-env.md › Prod checks).
- A side effect you'd flag (e.g. `payment_status = true`): first read what downstream code already does with it (v2 refunds,
  `refund.v2.controller.js`, allow COD orders paid by Gyftr/gift card/credits, but only past that gate: an intended path, not a new risk, #1680). Check
  which COD order path a core-api change lands on (dev-env.md › Prod checks).
- "Give me PR #N against releases/stable" / "give releases stable to main PR": dev-env.md › Prod hotfix release.
- "Are all PRs ready for the release?": find every repo the feature touches, including checkout-dashboard-ui (merchant
  settings toggles live there, not dashboard-ui/dashboard-backend: CHECKOUT-27869 #225), retarget each to
  releases/stable, then report per PR: conflicts, CI, review. A pdp feature already in releases/stable needs no PR.
- Review comments on our PR: go through them with them one by one first (~/.claude/CLAUDE.md); after their OK, fix in the
  same branch, push, say what changed in one line.
- Greptile on core-api, when they ask: comment `@greptileai review` yourself. It edits its first summary comment in place, so
  wait on the "Last reviewed commit" sha there. Fix findings on their merits (an `errorLog` in a per-request catch → log-once).
- Security PR descriptions: a short table, one row per issue (Issue | How it's broken today | Fix) in plain words, plus a
  line on superseded PRs. The same rows go to Slack: in the security group DM as replies under a "core-api PRs" parent,
  and to a person as just the PR sections, no greeting or closing ask. The Slack connector can't delete or edit
  messages: say so and leave that to them.
- Messages they ask you to draft: the writing skill, their voice ("let's keep", not "we'll keep"); sent only when they say
  send. With Nabh (DE): casual Hinglish, numbered points, decision first then the reason.
- GKP (custom checkout) cart/order/discount semantics: Pratyush Ranjan (Custom Checkout).
- "Add screenshots on the ticket and launch it" = attach them (jira.md › Images in a comment) and transition to
  Production ("In Production"), no comment.
- QA bug tickets: no comments. Fixed (verified on sandbox) → In-Sandbox, or left alone; report findings in chat. The one
  exception: a bug caused only by our branch not being deployed → Not an Issue with one comment "branch was not deployed".
  "Forget the message / don't mention it" = close as fixed, no rewording.
- QA asks for impacted area / testing scope: one line of impacted area, then a concrete step-by-step scenario that copies
  the merchant's real setup (exact config, shipping options, tags, KwikFlow), then numbered tests with "Expected:" lines
  and a short regression list; never a generic checklist (CHECKOUT-30556).
- Release day: verify each of their release tickets on prod (real order on `gokwikproduction` where needed; they pay), then
  one comment per ticket (what was checked, order/PR ref) and move to Launched (Production Bug: set Root Cause first,
  jira.md › Close paths). Dashboard settings changed only to test: put them back after, verify, and say so.
