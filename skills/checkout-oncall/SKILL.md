---
name: checkout-oncall
description: The user's checkout (1.0) oncall workflow — triaging CHECKOUT Jira alerts and service requests, merchant escalations (coins/loyalty missing, checkout drop, CR drop, refunds), FIRE/health-channel Slack posts, drafting and posting Jira comments, and closing tickets. Use whenever the user gives a CHECKOUT ticket id, says "new alert", "check the ticket", "one more alert", pastes an OpsGuard/SigNoz alert or activity-drop message, shares a merchant screenshot, or asks to comment/close a ticket. Load it together with kwikscout:investigate — KwikScout gives the connectors and record flow; this skill takes the investigation past L1 to a root cause and a ready reply.
---

# Checkout oncall

Investigation mechanics (reserve → connectors with `investigation_id` → record) come from `kwikscout:investigate`.
This skill adds the user's rules, a triage method that has held up, and knowledge KwikScout's docs don't have yet.
Inside Workstation, also read [console.md](console.md).

## Finding work

Open tickets (Jira cloud `gokwik.atlassian.net`), via `mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql`
(`cloudId: gokwik.atlassian.net`, `fields: ["summary","status","issuetype","created","assignee"]`, `ORDER BY created DESC`):

```
project = CHECKOUT AND issuetype IN ("Production Bug","Service Request") AND status IN ("In Progress","Need More Information/CNR",New,Reopened,"TO DO",Blocked,"In Development","QA to Dev",Re-Open)
```

Read each new ticket with KwikScout `jira_get_issue` after reserving. "One more alert" / "new alert" → add
`AND created >= -1h`. Alerts come from OpsGuard as Production Bugs labelled `oncall-alert`, reporter DevOps Team, with
the SigNoz `ruleId` in the description. Activity-drop (CR/checkout drop) alerts are **not** Jira tickets: read them in
#health-channel or what they paste. Slack channels and which FIRE posts are ours: [slack.md](slack.md). Screenshots:
from the Slack thread (`slack_read_file`), or "check last downloaded screenshot" → `ls -t ~/Downloads | head` (a
second may arrive mid-task; re-list). Images inside Jira comments: [jira.md](jira.md).

## Writing

Everything posted in the user's name follows the writing skill (~/.claude/skills/writing).

## The user's rules (non-negotiable)

1. **No write without telling them first.** Jira comments, transitions, PRs, config, tickets. Investigate freely.
2. **Show the exact comment text and wait for OK.** Approving "close it" is not approving wording.
3. **Close an alert only when its signal has recovered.** Re-check the live metric/logs right before closing, not the
   rule `state` (rules lag, see alerts.md). If still elevated, hold and say so.
4. **Assign to the user before closing** (their accountId from `atlassianUserInfo`); alerts are usually already theirs.
5. **Comments follow the writing skill.** No suggestions, follow-ups or "if X wants…" unless asked.
6. **"Just give info" means info** (~/.claude/CLAUDE.md).
7. **No PII, no secrets.** Never echo customer phone/email/name from screenshots or logs into chat, Jira, curls or
   files. Never paste merchant credentials (e.g. a Nector webhook id): use placeholders and say where the value lives.
8. **"Skip for now" = no ticket, no PR.** Mention it once in the summary, don't push.
9. **Answer the actual question** (~/.claude/CLAUDE.md).
10. **OTPs and passwords are theirs to type**, in the browser window, never relayed through chat. If they paste one,
    don't use it; tell them to enter it in the window.
11. **Don't ask before read-only or local work — do it, then report.** Investigating, reading code, running the probe,
    opening the dashboard / Shopify admin to look, editing this skill. Ask only before outward actions (posting,
    closing, config changes, access requests).
12. **Posts carry an app label** ("Sent using Claude" in Slack, "via Claude" in Jira; neither can be removed). They haven't
    picked a default: when posting for others outside the card, offer once per session: post directly, a Slack draft
    (`slack_send_message_draft`, they send), or text for them to paste.

## Go past L1: the goal is a cause and a reply, not a report

KwikScout's `/investigate` is a conservative L1 that often ends `NEEDS_HUMAN`. Use its connectors and record flow, then
give what a senior engineer gives:
- **Follow the code path** in the local clones under `~/Desktop/gokwik_repos/` (`api.getkwik.co`, `gokwik.pdp`,
  `checkout-dashboard-ui`, `checkout-addons-service`, …) with `git fetch -q && git show origin/releases/stable:<file>` /
  `git grep` (zsh quoting: queries.md › Code reading). Find the exact line that produces the symptom.
- **Reproduce** with the checkout probe ([browser.md](browser.md)), the dashboard and Shopify admin in Chrome, and
  `kwik-shopify` for the store's real data. **Verify in outcomes data** (orders/refunds), not just logs.
- **Watch the reporter's evidence before describing a screen.** A linked Drive video or screenshot is what the merchant
  saw (dashboard.md › Drive video); code tells you what the screen *should* show (30672).
- **Before calling a formula or behaviour a bug, check it wasn't intended**: `git log -L` / `-S` on the line, the
  original commit, whether tests are a spec or a snapshot, the partner's own numbers. Say why it's a bug in value terms
  (₹100 off but XENO deducted ₹1 worth). Rule out the plain config explanation with data first
  (30659: the 0-position coupons were never in the last sort; re-sorting fixed it).
- **Answer, don't hedge**: cause (with the line/config that proves it) → impact in numbers → what to do → the draft
  reply. Keep the KwikScout record for the dashboard; don't paste it to the user.
- **Say where a change lives and how it ships**: code (repo, file, PR base), Vault env, S3 `.env` + Jenkins rebuild,
  dashboard setting, merchant config row, and who can do it ("is it in code or vault" for the upsell list).
- **A confirmed GoKwik code bug on a ticket they're oncall for: they fix it.** Don't hand it to the assignee ("why are we
  asking shivam to pick it. i am oncall", 30615). Follow checkout-dev: branch/worktree, fix, tests, PR into
  `releases/stable`, `report_prs`; the reply links the PR. They pick the reviewer (jira.md › Fix PR raised).
- `NEEDS_HUMAN` only after code, data and repro were tried; then name the missing fact and who has it. A wrong value
  passed on verbatim from a third party (Shopify's rate, a partner's response) by code working as designed is
  `NOT_AN_ISSUE` / external-dependency, even if *why* they returned it can't be recovered (30753 graded wrong as
  `NEEDS_HUMAN`; 30904, a deactivated automatic discount kept on old Shopify carts, graded wrong as `BUG_IDENTIFIED`).

## Triage method

1. **Read the alert rule first** (`kwik-signoz get_alert_rule` with the ticket's `ruleId`): filter, group-by,
   `eval_window`, `frequency`, `match_type`, `step_interval`. The ticket's number only means something against that.
2. **Break it down** by `merchantShortName` (and `methodName` / `additionalInfo.data.reason`). One merchant usually explains it.
3. **Pull one sample log**: the error body usually holds the cause (Cloudflare 1015, Shopify 422 "Unable to claim
   inventory", refund `reason`).
4. **Read the code path**: does the failure fail open? Is it by design?
5. **Timeline in 5m (or 1m) buckets**: start, peak, recovery, in IST (convert with `date -r`, never by hand).
6. **Baseline**: same hour yesterday, or the merchant's normal hourly rate.
7. **Count the right thing**: distinct sessions (`count_distinct contextId`) or real orders, never raw log lines.
8. **Compare like for like**: two screenshots = check they're the same customer/phone/cart first.
9. **Is checkout actually broken?** Errors flat + traffic down ⇒ upstream/storefront/campaign. Confirm with the probe
   (`tools/probe.js`, browser.md); `--logged-in` reaches address, loyalty and payment methods. Never pay.
10. **Record** with `record_investigation` (markdown `record` with `# Issue Brief / # Checked / # Not checked /
    # Evidence summary`; `verdict_detail.sub_reason` ∈ working-as-designed | merchant-misconfiguration |
    external-dependency | reporter-error). KwikScout down or an id collision: console.md › Tools down.

## Reference files — open when relevant

- [console.md](console.md) — session mode: incidents, cards, who else is on it, when to wait, tools down, closing after a release.
- [lessons.md](lessons.md) — mistakes already made; skim before the first card of the day.
- [alerts.md](alerts.md) — each recurring alert: what it counts, quirks, first checks; flash-sale cluster; activity drops.
- [jira.md](jira.md) — close paths, transitions, resolution ids, ADF, board routing, Code Review, Move.
- [slack.md](slack.md) — channels, what's ours in #health-channel and FIRE, reply pattern.
- [queries.md](queries.md) — datasource gotchas (prod DB, lakehouse, SigNoz, Pinot), MID mapping, ready queries.
- [merchant-cases.md](merchant-cases.md) — merchant-facing behaviours by area (loyalty, upsell, discounts, ABC, orders, TY page…).
- [browser.md](browser.md) — checkout probe, side cart / cart-code tools, fetch helper, Claude in Chrome.
- [dashboard.md](dashboard.md) — dashboard.gokwik.co: switching merchant, its APIs, edit order, Drive videos.
- [shopify.md](shopify.md) — kwik-shopify connector limits; merchant admin via the Dev Dashboard.

## Keeping this current

When the user says "update the oncall/checkout skill" (or at a console wrap-up), follow [maintenance.md](maintenance.md).
