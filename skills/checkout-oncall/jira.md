# Jira (CHECKOUT board)

Cloud id: `gokwik.atlassian.net`. Writes (comment, transition, edit) go through the claude.ai Atlassian MCP;
KwikScout's kwik-atlassian is read-only and links reads to the investigation. A moved ticket comes back from
`jira_get_issue` under its new key (`requested_key` = the old one).

## Close paths

| Ticket | Status now | Transitions | Resolution |
|---|---|---|---|
| Alert (Production Bug, `oncall-alert` label) | New | `281` → Not an Issue | **Leading Indicators** `10106` |
| Partner outage (alert or merchant-raised Production Bug, e.g. Nector) | New | `281` → Not an Issue | **3rd Party Issue** (console `resolution: "third_party"`) |
| Production Bug (merchant/product-raised) working as designed | New or TO DO | Not an Issue (by name; `281` from New) | **Not an Issue** `10011` (console `resolution: "not_an_issue"`). TO DO offers only In Progress / Not an Issue, no Complete (30657) |
| Service Request | New | `551` TO DO → `491` In Development → `501` Complete | **Information Added** `10009` |
| Service Request | Re-Open | `431` QA to Dev → `231` In Development → `501` | Information Added `10009` |
| Service Request | In Development | `501` Complete only (TO DO refused); Not an Issue is `291` | Information Added `10009` |
| SR duplicate of another ticket's fix | In Development | `291` Not an Issue (`261` Duplicate lands in an in-progress status) | **Duplicate**; name the other ticket in the comment (30581 → 30551) |

- **Resolution can't be set in the transition call** ("Field 'resolution' cannot be set"): transition first, then
  `editJiraIssue` `{"resolution": {"id": "<id>"}}`.
- Production Bug → Launched needs Root Cause (`customfield_10084`, e.g. 10172 "Code Bug ") set with an issue edit first;
  the transition screen can't set it (9 Dec).
- Transition ids drift: if one fails, `getTransitionsForJiraIssue` and pick by name. The console's executor moves by name.
- Order after the user approves the text: assign (if needed) → comment → transition → resolution. Batch independent tickets.
- Comments posted through the connector show "via Claude" (rule 12). If they want a plain comment, give them the text to
  paste and do only the assign/transition/resolution.

## Comments: tags, links, ADF

Style is the writing skill (~/.claude/skills/writing). Mechanics:
- Tag as `[~Display Name]`, exactly as Jira shows them; full names when two share a first name (18 Abhisheks). The
  requester is often a commenter, not the reporter (Genie tickets name them in a "Requester:" comment).
- Since 5 Dec (console 79ed49f) the card resolves every tag to a real mention (reporter, assignee, commenters, people
  they tagged, then Jira's user search) and refuses to post if one can't be resolved ("couldn't find … in Jira": fix the
  tag and approve again). URLs post as real links, so a PR line is just `PR: <url>`, and "add the PR" means that one line
  (30638). The read-back fails if either didn't survive.
- An older comment with a plain-text tag or URL: fix it in place with `addCommentToJiraIssue` + `commentId`,
  `contentFormat: "adf"`, a `mention` node (accountId from `lookupJiraAccountId`) and a `link` mark.

SR example:

> [~Abhishek Tailor] Tallow and Vardhman were missing from the dashboard's upsell list, so their rule changes
> weren't reaching checkout. We're updating the list and redeploying, then we'll re-save their rules.

### Any Jira text Claude writes: ADF only (CHECKOUT-30697/98/99, 3 Dec)

Applies to new tickets, descriptions and edits as well as comments. The user: "you always miss adding proper links and tagging".
- Always `contentFormat: "adf"`; never markdown (the converter escaped `~` in a Confluence URL and broke it).
- Every reference is a link: Confluence/Jira URL → `inlineCard` (smart link); GitHub issue/PR (`#29` →
  github.com/GoKwik/<repo>/issues/29), Slack thread (message permalink), dashboard → text with a `link` mark. No bare
  `#123` or plain URLs.
- Tag the owner of each item as a `mention` node (e.g. the person who announced the change the ticket follows up).
- After creating or editing, read it back (`responseContentFormat: "adf"`) and confirm links and mentions survived.
- Facts from a handoff note go stale: check live state (`gh issue view`, `gh pr view`) before writing "open"/"remaining".

### Images in a comment

An image pasted into a Jira comment, with KwikScout's `jira_get_attachment` down: get its id from `getJiraIssue`
`fields: ["attachment"]`, open `https://gokwik.atlassian.net/rest/api/3/attachment/content/<id>` in Chrome (downloads to
~/Downloads with their login), then Read it (30726). Videos: Claude in Chrome only (browser.md). To attach
files (the Atlassian MCP can't): Jira page → Add attachment → `file_upload` on the hidden file input.

## Fix PR raised → Code Review (CHECKOUT-30615)

When a fix PR is up and they name a reviewer: assign to the reviewer AND move to **Code Review** in the same step ("status
is not moved to code review") — on the card: `jira_after: {assign_to: "<reviewer>", move_to: ["inprogress", "Code Review"]}`. Production Bug from New: `251 New-TODO` → `261 inprogress` → `241 Code Review` (no direct
jump). From In Progress, `241` is offered directly (30647). "Abhishek" for code review = **Abhishek Jain**
(`63e22a6a491b20ef64bbe269`).

## Add a ticket to today's release

Releases are fixVersions named `Release DD.MM.YYYY`. Find the id with `project = CHECKOUT AND fixVersion in
unreleasedVersions()` (read `fixVersions[].releaseDate`), then `editJiraIssue` `{"fixVersions":[{"id":"<id>"}]}`. That
replaces the field, so merge in versions already set. The user moves the status (e.g. Ready for Prod) themselves.

## Feature gaps filed as Production Bugs

Unbuilt scope from a launched story (30619 ← 28039 Item 4): the user converts it to a **Task** and assigns the original
dev. `editJiraIssue` `fields: {"issuetype": {"id": "10012"}, "assignee": {"accountId": …}}` (Task 10012; Story 10007,
Bug 10014, Production Bug 10106). Find the dev from the parent story's PR comments and note BE vs FE (28039: Preetam
BE in api.getkwik.co/checkout-addons-service, Vansh FE in gk-thank-you-page).

## Other boards (redirects)

Check the owning service's team before choosing the action (the catalog `owner_team` of the service holding the data;
30675, 30621 and 30677 each showed the owner earlier). If it isn't checkout, recommend `redirect` with the
findings as the handoff, not a CHECKOUT reply with `escalate`. When earlier comments disagree on where it goes (30605:
"Shopify board", then "GKP board"), settle it from the failing call's logs and say which call failed.

**Moving it is yours.** The `redirect` card only posts the comment; the ticket stays on CHECKOUT. Right after they
approve (not at wrap-up): assign with `editJiraIssue`, then Move in Chrome (their login):
`https://gokwik.atlassian.net/secure/MoveIssue!default.jspa?key=<KEY>` → type the project key in New Project, keep the
issue type, Next → Next → Confirm. The assignee carries over and the ticket gets a new key (30335 → EL-14029). "Moving
this to them" with the ticket still on our assignee got "this was not rerouted"; don't hand the Move back to them.

| Ask | Board | Assignee / notes |
|---|---|---|
| Side cart (KwikCart) | GC (Gokwik Cart) | |
| Shopify Apps / payments-app orders (HOA) | SA (Shopify App) | see below |
| Custom checkout (GKP) merchant config | GKP | 30605: a missing custom-platform config, even on a Shopify store |
| Ellora data: uni-customer pincodes/addresses, item-service, notifications (WhatsApp/SMS via notif-*, RouteMobile) | EL | whoever holds this week's uni-customer alerts (Raghavan Marwaha, 4 Dec); pincode master → Tanmay Madaan (30677, 30725 → EL-14025) |
| Misconfig asks from Ellora data | onboarding, not Ellora | |
| KwikAds: My Performance / ad attribution (`utm_kwik`, `ma_id`) | KA | KwikAds team (Balchand, Mayuresh) investigate these themselves; check their comments first (30839 → KA-1244) |
| Payment gateway: PG keys/salt, PG domain registration, which domain a PG account covers | PAYM | answer only an unanswered checkout part in one line (30621 → PAYM-25935) |
| Column missing from a DE-owned table (Pinot/lakehouse) | DATA | Robin Singh for Pinot table/column work; see below |
| Behaviour hardcoded for every merchant, or a gap the code comments call a known limit | PM | Avi Chaturvedi (30606 → PM-8416 Skip OTP timer; 30718 → PM-8436). Say it's the same for all merchants and needs product's call |

**Shopify Apps / payments-app orders are HOA's, not checkout 1.0.** Signals: `orders.order_source = 'shopify_apps'`,
Shopify gateway "GoKwik Payments", logs from `shp-payment` / `shp-checkout` (`team=HOA`): the shopper used Shopify's
native checkout with our payments app. **Spot it from the screenshot**: paid, Platform Order Status Pending, Platform
Order ID/Number `DUMMYMOIDKWIK…`/`DUMMYORDERNAMEKWIK…`, one `DUMMY…` line item (only `controllers/v1/shopifyApps`
handles DUMMY moids). Fastest proof (30746, 2 queries): prod `orders` for the MID with `order_name like 'DUMMY%' or
moid like 'DUMMY%'`; the ticket's "Dummy GoKwik Order ID" is `order_name`, and `order_source` splits a real checkout
order (`shopify_checkout`) from `shopify_apps`. Answer per order. Propose fast: on 30675, 30729 and 30746 the assignee
moved the ticket to SA himself while the card waited.

**DATA board.** Verify the column is really absent in the live schema (queries.md › Pinot). The user's test: absent in
the source → not our bug to close; present but empty → our bug. Keep our consumer change ready as a plain PR (no
feature flag; it deploys after DE ships), `report_prs`, and redirect with the PR link: "Moving this to Data Engineering
to add X to that table. Our report change is ready …" (30719 → DATA-12856, reports#183). In MoveIssue, "DATA" lists
"Data Science - Non RTO" first: type "Data-Engineering", then set the issue type back to Production Bug (it defaults to Story).
