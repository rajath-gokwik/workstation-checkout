# Mistakes already made (don't repeat)

Each one cost a rewrite, a bounced card or a wrong claim in the user's name. Card-decision mistakes (parking on `wait`,
missing a parallel assignee) are folded into [console.md](console.md); routing ones into [jira.md](jira.md) › Other boards;
ownership into SKILL.md › Go past L1.

## Verify before you claim

- Reported "~1,200 Nector redemptions" from log lines; the real figure was 397 sessions (~200 orders), and the wrong
  number reached a FIRE thread. Count sessions or orders (triage step 7).
- Stated causes before checking data, and each was wrong: guest checkout, which order created a profile, one8's 5 s lock
  info logs read as rejections (they block nothing). Listed a cache TTL as a finding with no evidence it caused anything.
- Flagged an "unverified" caveat (Shopify Apps offers path) before running the one query that settles it
  (`order_source`). Check the cheap fact first.
- CHECKOUT-30743 (checkout-link key): the wrap-up wrote "the user issued the key themselves" ("i didn't do anything"). At
  wrap-up state only what the session shows. When a deliverable needs an access path (an internal endpoint, a DB write),
  prove you can reach it during the L1 with one harmless GET. When they say "call it yourself", first check it's the
  established path (a runbook, a past ticket). Keep any secret a call returns out of the transcript (600-mode file, ids only).
- CHECKOUT-30747 (core-api HPA 49 → 147): blamed "the canary" when the deploy had picked up a Vault switch to in-cluster
  URLs; my own Slack search had surfaced the user's DMs about it. When a deploy lines up with an anomaly, ask what config or
  env went out with it, and read the related hits in your own results. Hand-converted epochs put the ramp 20 min late:
  `date -r` before the first card (queries.md › Times).
- CHECKOUT-30672 (BOGO Replace): explained a screen from code without watching the merchant's video, which showed
  otherwise, and swung the verdict three times. Settle it once, from the evidence; when they push back ("it was not
  split in the video"), check what they point at instead of re-arguing from code.
- CHECKOUT-30719 (UTM Term/Content blank): first card said "not an issue" on a teammate's word and a code comment.
  Settle "column is blank" from the live source schema (queries.md › Pinot) and `git log -S` before close vs redirect.
- CHECKOUT-30862 (Pokonut): stopped at "KwikCart drafted the gift, checkout works as designed". 1,676 failures from 324
  sessions meant retries were failing too. Before routing away, follow one failing session through its retries and ask why
  our side blocks the order instead of degrading.

## Find what the shopper actually saw

- CHECKOUT-30622 (GlamZei "inventory error"): waved off the shopper's `Cart Validation Failed` ("Your cart has been
  refreshed") while hunting for a literal stock message. That popup was the error. Map the merchant's symptom to the
  user-facing messages in the customer's own sessions first, whatever their wording.
- CHECKOUT-30619 (OC edit-address): listed Billing as "never built" without checking that Shopify can't edit billing
  after the order exists. For a "field missing" gap, check per field whether the platform can write it.
- Compared GoKwik vs Shiprocket screenshots that were different customers (triage step 8).
- CHECKOUT-30599: called it "Arabian Aroma only" from the alert's tipping merchant while 482 of the night's refunds were
  Nector. CHECKOUT-30601: called stuck Nector debits a GoKwik bug without noticing the orders fell inside known Nector
  outages. For any partner complaint, check the partner's hourly errors at the order time and search Jira for that
  partner around the date first (merchant-cases.md › Nector).
- CHECKOUT-30647 (receipt to a stranger's email): stopped at "the profile has had that email since Nov 2025". When a
  stored value is wrong, find the event that wrote it (merchant-cases.md › Payment receipt) and answer the literal
  question ("trace the source") before fixing the mechanism.

## Same words aren't the same ticket

- Called CHECKOUT-30581 (rule-based upsell list) a duplicate of 30551 (DS upsell for AdilQadri) on matching words; the
  comment posted in their name had to be deleted. Later, once both were verified to need the *same env change*, they closed
  30581 as a duplicate. The test is whether the fix is the same. They decide; you check the change.
