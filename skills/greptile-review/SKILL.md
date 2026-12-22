---
name: greptile-review
description: Drive the Greptile bot review loop on a GitHub PR until the Confidence Score is 5/5 and every inline comment is resolved. Invoke ONLY when the user explicitly asks for it by name — "run greptile", "get this greptile reviewed", "get this to 5/5". Greptile runs on a limited quota, so NEVER start it on your own initiative, and in particular never after opening a pull request. Opening a PR is not a request for a Greptile review. Takes a PR number/URL, or infers the PR from the current branch.
---

# Greptile Review Loop: PR → 5/5

> **Explicit request only.** Greptile runs on a limited monthly quota. Run this
> loop only when the user asked for a Greptile review in so many words. Do NOT
> run it as a follow-up to `gh pr create`, and do NOT offer to run it as the
> default next step after opening a PR — mention it at most as one option, and
> wait for a yes. Each cycle posts an `@greptileai review` comment that consumes
> quota, so a speculative run costs the user a review they wanted elsewhere.
> For an unprompted quality pass, use the local `/code-review` or
> `adversarial-reviewer` skills instead; they cost nothing.

Input: a PR number or URL (plus repo if ambiguous). If none given, infer it from
the current branch: `gh pr view --json number,url,headRepository`. If there is
no PR for the branch, say so and stop.

Goal: Greptile **Confidence Score 5/5** with every inline comment addressed
(fixed or explicitly justified in a reply). Max **4 cycles**, then report out.

## Cycle

### 1. Trigger

```bash
gh pr comment <number> --repo <owner>/<repo> --body "@greptileai review"
```

Immediately record the trigger comment's `created_at` (the comment URL is in
the command output; `gh api repos/<owner>/<repo>/issues/comments/<id> --jq .created_at`).

Notes from live runs:
- A pre-existing Greptile comment saying "Automatic reviews are disabled for
  this repository" does NOT mean the mention won't work — on-demand
  `@greptileai review` still runs. Do not give up because of it.
- **Quota skip is a terminal state, not a slow review.** If the response body is
  "This review was skipped because it would exceed your organization's monthly
  flex usage limit", there is no score and never will be until the limit is
  raised or the billing period resets. Do NOT burn the remaining cycles
  re-triggering — report it and stop. It arrives within seconds, so a fast
  first poll catches it.
- Greptile can reply in **seconds**, not just minutes — poll early, and always
  verify by hand before declaring a timeout.

### 2. Wait — poll only for activity NEWER than the trigger

Greptile typically responds in ~3–5 minutes. Poll every ~20–30s in a
background Bash loop, timeout ~20 minutes. **Filter by timestamp** — the PR
usually already has stale Greptile comments (the "disabled" notice, previous
cycles' summaries) that will false-positive a naive poll:

**`gh api` has no `--arg` flag** — that is jq's, and `gh api --jq` does not accept it. Passing
it makes the call error, the count read as empty, and the loop conclude "no response" every
single time. Pipe into real `jq` instead:

```bash
# issue comments (Greptile posts its summary here, NOT as a pull review)
gh api repos/<o>/<r>/issues/<n>/comments \
  | jq --arg ts "$TRIGGER_TS" '[.[] | select((.user.login|test("greptile";"i")) and .created_at > $ts)] | length'
# formal reviews (this is where an on-demand `@greptileai review` usually lands)
gh api repos/<o>/<r>/pulls/<n>/reviews \
  | jq --arg ts "$TRIGGER_TS" '[.[] | select((.user.login|test("greptile";"i")) and .submitted_at > $ts)] | length'
```

If the timeout hits with no response, tell the user Greptile never responded
(check app installation for the repo) — don't loop silently.

### 3. Parse

- Score: regex `Confidence Score: *(\d)/5` in the new summary comment body.
- Inline findings: `gh api repos/<o>/<r>/pulls/<n>/comments` (Greptile-authored,
  newer than trigger).

### 4. Triage every inline comment — never dismiss silently

- **Valid** → fix in code, commit (conventional message, reference the finding),
  push, and reply to the comment thread saying it's fixed + the fixing commit:
  `gh api repos/<o>/<r>/pulls/<n>/comments/<comment_id>/replies -f body="..."`
- **Invalid / not applicable** → reply with a brief, specific justification.
- **Judgement call that changes scope** → ask the user before acting.

### 5. Re-trigger or stop

- Score 5/5 **and** no unaddressed inline comments → done. Report the score and
  what each cycle fixed.
- Pushed fixes → go to step 1 (new trigger comment, new timestamp).
- 4 cycles exhausted below 5/5 → stop; summarize remaining findings with a
  fix-vs-justify recommendation for each. Don't churn forever.

## Report

End with: PR link, score history per cycle (e.g. "cycle 1: 3/5 → cycle 2: 5/5"),
findings fixed vs justified, and any commits pushed as part of the loop.
