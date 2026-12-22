# Security findings (GitHub issues)

Detail for SKILL.md › Security findings (its posting rule applies: no GitHub comment or close unless they ask).

- Findings first: `gh issue view <n> -R <repo> --comments`, then check the claim against the current default branch:
  still there, reachable, by whom, how bad (file:line, the exact path). It may already be fixed, or wrong. In the console
  the findings go on the issue page (propose_reply, draft null). Then fix it like a dev ticket (SKILL.md › Reviews & PRs); a merged
  PR closes the console issue.
- Reachability is decided at the gateway (APISIX, dev-env.md › Prod checks): a blocked-route-only finding is internal.
- Triage filter (1 Dec): needing an unguessable UUID/random id (cart request_id, refund id) → close as not planned,
  "needs an unguessable <id>". Pricing/product behaviour and owner-declared dead code aren't vulnerabilities. Keep
  anything that needs only non-secret data (phone, email, an order number shoppers see) or exposes secrets.
- Triage asks ("which are fixed / not an issue"): one table over all issues, grouped by root cause, fixed-on-main vs
  fixed-on-stable apart. When they say close: comment the evidence on each GitHub issue (released fixes: the stable PR, the
  prod PR chain and the Prod Deploy build), close it (completed = fixed, not planned = unreachable), set the console issue
  done. Already-closed issues just get the console issue done.
- "Fix them by priority" = guardrail-only fixes first (ownership checks, escaping, timeouts: nothing a real shopper
  notices). Anything that changes a flow waits for its own decision. Club similar fixes into one PR per area.
- Don't fix an unauthenticated endpoint by stripping fields from its response: they add auth separately (30 Nov, #29).
- Competing teammate PRs: read both diffs. They lean to the one already based on releases/stable ("take parth's and tell
  me if any changes are needed"): rebase it, list gaps as proposed changes. Other open fix PRs for the same issue are
  folded in by cherry-pick (keeps authorship), resolved against `releases/stable`, named as superseded; check them for
  bugs first (#1534 broke every successful edit).
- Removing an env fallback: check the key exists in Vault for prod, uat and dev, and say what breaks if missing (#145:
  card encryption runs inside the payment upsert, so no key = failed card payments).
- After a prod release of guards: check each new refusal, and don't weaken a guard that works: dev-env.md › Prod checks.
