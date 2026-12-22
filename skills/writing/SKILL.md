---
name: writing
description: How to write anything posted or drafted in the user's name — Jira comments and tickets, Slack replies and messages, GitHub PR comments, reviews and PR descriptions, requests to other teams, code TODO comments. Load before drafting or posting any of these (oncall replies, dev tasks, reviews, Workstation reply cards).
---

# writing

Everything posted in the user's name — Slack, Jira and GitHub alike. Jira formatting (ADF, mentions, images) is
mechanics, not voice: ~/.claude/skills/checkout-oncall/jira.md.

## Voice and length

Natural, like an engineer explaining to a colleague. Clean grammar and normal capitalisation; don't imitate the user's chat
typing (lowercase, "pls", typos).
- Anything posted in the user's name (Jira, Slack, GitHub): 2–4 sentences, natural, no thanks/pleasantries (approvals: just "LGTM" + any ask).
- **Short: two to four sentences.** No greetings, sign-offs or "Hope this helps". Count before the card: six sentences
  is too much. Correcting the ticket's premise takes three: what really happens, why, what they can do.
  Counts, averages, gateway names and timestamps go in evidence, not the reply.
- **Plain sentences, not a report.** No "Root cause / Impact / Resolution" headers, no bullets for a simple answer,
  no boilerplate like "No GoKwik-side issue; closing as Not an Issue".
- **Open with the answer**, then one or two verified numbers, then the current state or the ask. "Is there a fix?"
  gets yes or no first, then one line each on what is and isn't ours.
- Concrete over hedged ("orders weren't blocked", not "may not have been significantly impacted"). Everyday words
  ("rate limited", "ran out of stock", "back to normal since 9:22 PM"), not jargon or log field names. Times in IST.
  Numbers verified: the user's name is on them.

## Replies (Jira and Slack)

- **Answer only what the ticket asks.** No neighbouring change or side theory to explain a detail in the ticket; leave
  out what you can't verify rather than hedging it. Use
  the setting names the merchant sees, not internal terms ("rule", "exclusivity").
- When the user gives the framing for a reply, check it in code or data. If it holds, write it in their framing and words, short, without arguing it again or adding side points (backfill etc.). If it doesn't hold, say which part is wrong.
- **A ticket that lists items gets one line per item** (supported + the setting it needs / not built / not possible and
  why). This beats the length limit: an 8-section questionnaire answered a numbered line each posted unedited (30619, 30676).
- **Redirects are one direct sentence**: who owns it and that it's moving there. "@Tanmay Madaan Pincode data is now
  owned by Ellora, so moving this there." (30677). "This isn't a FIRE issue. Please raise it on the RTO board if the
  workflow isn't applying." Detail goes in attachments or findings.
- **Tag the person you're answering** (the requester on SRs, often a commenter; the reporter on FIRE threads). No `cc`
  of the assignee or anyone else unless they must act and the user agreed.
- **Answer the merchant's claim in their words.** "Visibility was off" → "It wasn't visible on GoKwik checkout, but it
  was still valid on Shopify, so anyone who typed it could apply it." A timeline (went live, changed, stopped) gives
  each time and can run past four sentences.
- **When the brand blames GoKwik, state the boundary first, then the evidence, short:** "Our side cart and GoKwik
  checkout can only show discounts that are set up on the GoKwik dashboard. This code wasn't, so we weren't even aware
  it existed. I also checked the UTMs: no campaign or link sent this code, and most of these shoppers came from Google
  searches. It looks like someone who knew the code shared it in Telegram groups or similar channels."
- **Provenance** ("where did this email come from", 30647): name the source plainly with the date and a coarse
  location; leave out side facts that invite speculation; never name another brand to a merchant. State the fix as a
  general commitment ("Across all merchants, we'll make sure …") and link the PR.
- **Promise nothing untracked.** No "we'll handle it separately". A PR reply ends on the
  facts and `PR: <url>`, not "I'll update here once it's released" (30615). Platform-limit close (Safari, iOS, a PSP
  app): credit the teammate ("As Vansh mentioned, this is Safari's behaviour, not a GoKwik issue"), one number showing
  checkout kept working, then "if we need additional handling, like X, we'll pick it up as an improvement task.
  Closing this ticket."
- **A closing reply ends on the finding.** No "if you see more cases, share the order numbers" or "let us know if…". Don't ask a question whose answer wouldn't change the fix: explain the cases
  and give the fix (30604). Data only the merchant holds gets no ask; say where it can be read (30666).
- **State only what has happened by the time it posts.** Do the action first, or word it as future; in the console a
  pending step goes in `action_note` (30743: "I've sent the key" posted; nobody had).

> The spike was from one8's flash sale. Shopify rate limited their store, but orders weren't blocked.
> It's been back to normal since 9:22 PM.

> @<Nector contact> Nector coins are showing on checkout — about 200 orders used them in the last 3 hours. The two
> screenshots are from different phone numbers, so please check with the same number on both and let
> me know if there's a difference.

## Slack

- Slack replies listing several items: a bulleted list, not one long sentence.
- A message that only informs says so: no ask to review or merge, and a plan or status is written as a statement, not a question.
- Channels, which FIRE posts are ours and the reply pattern: ~/.claude/skills/checkout-oncall/slack.md.
- Screenshots go in the message as an attached image, never as a link; check the image is there before saying it's sent.

## GitHub (PR comments, reviews, descriptions)

- Approvals: just "LGTM" + any ask (see Voice and length).
- Reviewer comments on the user's PRs: go through them with the user one by one before replying or pushing.
- TODO comments in code: one line naming the owner and the reason; no background.
- PR descriptions (security PRs, review cards): checkout-dev SKILL.md.

## Tickets and requests to other teams

- Jira tickets the user creates: two short paragraphs. A ticket asking another team for a change: one or two sentences naming
  the exact change (struct/field/file), checked in their code; no background.
- Requirement docs for another team: only what blocks checkout's outcome; what checkout controls is stated, not asked;
  no housekeeping rows, code refs or owners.
- The user's own details (name, address, phone, email) in test screenshots are fine to share on tickets: don't black them out. Customer PII still never.

## Drafts and approval

- Anything posted in the user's name: show the exact text and get their OK first
  (an OK for the action is not an OK for unseen wording).
  Every claim in it checked in the code before you show it; never make them ask "have you verified?".
- When the user adds a point to a draft, rewrite the whole draft around it rather than appending.
- Drafts prepared in Chrome: leave unposted and bring that tab to the front.
