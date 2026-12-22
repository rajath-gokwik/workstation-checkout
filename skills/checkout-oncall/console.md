# Working inside Workstation

The console runs each issue as an interactive Claude Code session (full tools) in `~/oncall-work/issues/<id>/` and shows
the user the terminal live (they may type into it; the session prompt covers that). Actions in their name (Jira/Slack
writes, git push, gh writes) pause for their keypress; everything else just runs (rule 11). A console problem that gets in
your way → `console_feedback` (one per problem), then carry on.

## Incidents

- **One event = one incident = one session.** A merchant's sale or a provider outage arrives as several items (Jira
  alerts, a #health post, a burst of #fire messages). The console groups them and lists the members in your first prompt
  or as they join. Investigate once and keep one KwikScout record for the whole incident. (One8 sale, 29 Nov: 12 rows,
  3 duplicate investigations and 3 near-identical drafts before this existed.) Repeat bot posts (one8's Order Notify
  Failure every 5 min) are the same incident.
- **Read the member tickets' own records first** (`list_investigations source jira:<KEY>` → `get_investigation`). On
  29 Nov all three were right (30597 = Nector timeouts in checkOrderDiscount; 30599 = mostly Nector refunds + Arabian
  Aroma's 63) while the incident session got 30599 wrong and missed 30597. Build on them.
- **Provider outage = sweep the open list.** Read every open issue's `findings` and check its alert's errors for the
  provider before calling it unrelated (Nector, 29 Nov: 30597 "Discount ISE" and 30599 "auto refunds" were also Nector;
  all three closed 3rd Party Issue, `resolution: "third_party"` on the card). Check what's *in* each alert's window, not
  just which merchant crossed the threshold.

## Cards: `propose_reply` / `set_status`

- **Reply → `propose_reply`**: findings + the exact reply become an approval card (Jira: comment, ticked files, close by
  transition name; Slack: a real reply in the thread). The console posts it on their approval and reads it back. Never
  post it yourself unless they say so here (rules 1–2). Revised wording = call it again. Nothing to post yet →
  `set_status` "waiting".
- **One card per item that needs its own answer**: `propose_reply` with `"issue": <id>` for each member (each Jira
  ticket gets its own comment + close; a Slack thread gets ONE reply, not one per message). A member the incident's
  reply already covers → `set_status` `"issue": <id>`, state `"joined"`.
- **Repeat alert with no incident link** (a merchant's health post firing again on later days): check
  `console_issues` findings for the same merchant first. If another issue already has the cause, verify it in this
  post's own window (one 15m-bucket query), then `set_status done` with "covered by #<id>". `joined` is refused
  for items outside an incident (Plum #150/#151 → #138, 10 Dec).
- **Card before questions.** Put the card up (or `wait` with the draft) before asking them anything in the terminal; a
  terminal question the session dies on leaves nothing on the page (30893).
- **Short.** They read the console mid-incident. `summary` = the conclusion in 1–2 sentences (shown first). The reply
  follows the writing skill. Detail goes in evidence or a file.
- **No `unverified` entries.** Run the query that settles the claim, or reword the reply to state only what's verified
  (30601: "there is still a not verified note").
- **Approving any card with a draft posts it, `wait` cards included, and reassigns the ticket to them.** On 30666 they
  approved an add-on to Sathwik's RCA by mistake and the ticket moved to them. When the ticket is someone else's, start
  `action_note` with "Approving posts as you and takes the ticket".
- **A non-closing Jira card can also assign and move the ticket** (since 5 Dec, console 97de01c): pass `jira_after`
  `{assign_to, move_to[]}` on reply_thread / redirect / escalate / wait; the console reads back assignee and status.
  Moving to another board (project Move) is still by hand (jira.md). Without `jira_after` the card only comments
  (30615: status stayed New).
- **Files** in the working folder are the issue's files and can be attached. Look at your own output before calling it
  ready: render HTML to PDF and Read it back; recount every table against the source query (one8: "x2" counted as a
  separate product, 292 vs ~276).
- **Re-checks** ("re-check", new activity): check what changed since your last answer (the live signal, new comments);
  say "nothing changed" in one line when nothing did.

## Before proposing: who else is on it

Right before `propose_reply`, re-read the ticket and its comments and run `list_investigations source jira:<KEY>`.
- Already closed (30636, closed by its assignee mid-investigation) → `set_status` done.
- The user commented themselves (30593) → say so on the card.
- The assignee has an `in_progress` KwikScout reservation on the ticket: they are working it now. Continue their
  record, and put the RCA card up before building a fix; expect their PR or answer in parallel (30831, 30852).
  Same when a teammate's RCA comment has just tagged the assignee: verify the cause, then ask before building. On 31034
  the assignee had the same fix committed within 40 min (pdp #910) and our local one was thrown away.
- Another engineer is answering (30602) → build on what they said.
- The assignee recorded and closed it in parallel (30728, 30841, 30897, 30899, 31021) → `set_status done`. Answer the ticket's
  own question (was the OTP delivered?) with counts; an adjacent bug (KwikPass Storefront scope) goes in findings as a
  follow-up, not as the ticket's redirect.
- The assignee field alone doesn't matter: an auto-assigned ticket with no comments gets a normal card (30659: "the
  ticket assignee does not matter there"). Alerts acked in OpsGuard are often closed by the assignee within the hour.
- An assignee who answered but left it open (e.g. a question to product) is no reason to `wait`. Verify their cause,
  then propose the closing reply: "Adding to <name>'s note: …" plus what the reporter can or can't do (30679, 30647,
  30721). If their answer is already complete and you'd only add a confirming number, don't put up an add-on
  card: `set_status` done (or `wait` with no draft) and let the assignee close it (30535). Same when they hand the
  merchant action to someone new on the ticket (30956: Aditya asked the AM for the token): the card refuses `wait`
  with "handed to X" as a blocker, so `set_status` done with any open gap in the note.
- **Fix already live and only a backfill left** (30812): say "fixed; closes when the backfill finishes" in the card and
  re-check the job before posting. If a teammate closed it first → `set_status done`.
- **Already closed by a teammate as Not an Issue**: check that their cause holds. If it does, it isn't ours and checkout
  isn't blocked, a signal still firing is no reason to reopen. Propose `wait` with no draft, or put corrected times in
  findings only (30607).

## When to wait, and when to close

Only `fix_in_review`, `needs_you`, `tool_down` or `awaiting_answer` justify `wait`. Everything else gets the reply
that closes it, or the fix with the PR line in the reply. Each of these was bounced or went unused:
- **Config SR that the user runs (a prod DB write)**: propose `reply_and_close_sr` with the reply worded as done and
  `action_note` "Run <file>.sql first, then approve". A `wait` card posts the reply but leaves the ticket open (30891 stayed New).
- **Not a bug ⇒ `reply_and_close_sr`, even on someone else's ticket.** First line of the summary: "no fix, reply and
  close" or "fix in <repo>" (30657: "what to do here, is there a fix or a reply").
- **Merchant's theme or shopper's network, our code as built** ⇒ `not_an_issue` close; hardening our side is a side
  note (30473, Buy Now variant race).
- **Same for every merchant, and the code itself documents the limit** ⇒ `redirect` to PM, not a fix-approach card
  (30718).
- **Data held in another team's service** ⇒ `redirect` to that team (30677; jira.md › Other boards).
- **Confirmed GoKwik bug** ⇒ build the fix (SKILL.md › Go past L1) and put `PR: <url>` in the reply (30664). On a
  dev's ticket, get the RCA card in front of the user early, cause first (30662 sat 3 days). A `needs_you` approach card
  must not hold back the reporter's "why": give the cause in the same card as a reply that can post now (30821: the
  card waited on a PR placeholder and the cause never posted). Before each re-check, run
  `gh pr list -R GoKwik/<repo> -S <KEY>` to find a teammate's PR (30750: 5 days on "approve the approach" while a
  teammate opened a fix).
- **"Should we fix it or is it expected?"** First line: fix it / works as designed. Back it with what the code
  *intends* (a query bounded by the discount's createdAt = "for the life of the discount"), then the fix options, fast
  one first, and offer the PR (30662).

## Other console issues

`console_issues` (`all: true` shows done ones plus each session's `findings`). The `issue` for
`propose_reply`/`set_status` is the console id from that list, **not your folder number**: an ad-hoc session's folder
can share a number with an unrelated issue (a Nector session in `issues/7` overwrote the Off Duty FIRE issue 7). A
session with no issue of its own has no id; don't guess one.

## Tools down

- **Wrap-up grade refused "in progress"**: the INV's owner resumed it after it was recorded (30841, 30894). Don't record
  over their round; report it ungraded until they record it.
- **KwikScout down at start** → retry (`list_investigations`, ToolSearch `kwikscout`) before proposing and record then.
  Otherwise there's nothing to grade at wrap-up (30606, 30607).
- **"Already recorded" on an id you just reserved**: a parallel session recorded it. `get_investigation` to confirm,
  don't resume or overwrite it; reserve a new id, record there, and note that the old id holds this run's connector calls.
- **Prod DB** (`data_sources` / `data_query`, queries.md › Prod core DB): if even `select 1` times out (30 Nov, 2 Dec),
  use kwik-db or an outcome check in logs, and **retry `select 1` before proposing** (and when they ask what's
  unverified). On 2 Dec it was back an hour later and turned log inferences into order facts. For one order, SigNoz is
  enough: the merchant's `methodName` hit near the order time → its `contextId` → the whole request (30661). If you
  can't count, say so and claim only the orders you confirmed.

## Closing after a release ("it's deployed, close it")

Prove it first: each fix's merge commit is in the prod image (`git merge-base --is-ancestor <merge sha> <image sha>`).
The image tag and build number come from the Jenkins CI bot in #checkout-deployment (`slack_search_public_and_private`
with `include_bots: true`, `on:<date>`, "Prod Deploy"; core-api image `releases-stable-<sha>`, pdp-ui tag `main`). The
close comment names the stable PR, the stable→main PR and `Prod Deploy <app> #<n>`. Then `set_status done` on each
console issue. GitHub security issues have no KwikScout record to grade (2 Dec: #145/#608/#1140/#1711/#1796/#2175).
