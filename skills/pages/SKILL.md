---
name: pages
description: How to build any artifact page for the user — PR reviews, feature explainers, system maps, flow/design pages, plans, discovery / service-review pages, ideas and redesign pages for the user's tools (Workstation) — and how to check a UI change to the user's tools before handing it over. Load before writing or restyling any such page (formerly review-page).
---

# pages

The user reads these pages cold, often without knowing the domain. They want to understand the change in one scroll,
without clicking. `## Common` applies to every page; then the section for the kind of page. Writing on the page
(and anything posted with it) follows the writing skill (~/.claude/skills/writing).

## Common

- **Visual first.** The user doesn't like reading a lot of text. To explain a system, flow, design, plan or review, build an
  interactive artifact page like Workstation's Guide: a system map, flow/sequence diagrams, state diagrams,
  toggles (old vs new) and a click-to-inspect panel, with only a line or two of text per item. Not a Confluence-style
  doc, not a Claude Doc with a diagram embedded, not a wall of text. Only write a prose doc when the user asks for one by name
  (or for Confluence).
- Maps and overviews show what each part holds without clicking: real names and one-line summaries on the canvas and in a side list; a click only adds detail.
- Maps of the user's own world (knowledge, tools, sessions) put the user at the centre with threads to each part, so the layout shows how things connect to them.
- Review/explainer pages open with an overview the user sees without clicking: what the task is (2–3 lines), what each PR
  changes, the verdicts; the click-to-inspect flows come after.
  Reviews: `## Reviews` below; discovery / service-review tasks: the `discovery-review` skill
  (~/.claude/skills/discovery-review) for the method, `## Discovery pages` below for the page.
  Before that, a short primer on how the underlying feature works today (actual cart/row JSON per case), unless it's one the user owns.
- Worked examples of a money/cart flow: one table, rows = the order-summary lines (subtotal, shipping, charges, fees, rewards, To Pay, collected), one column per API call/stage with what it did, changed cells marked; a toggle for each real branch. Not a click-through stepper with a side ledger.
- Explaining a concept the user doesn't know (template vs config, where data lives): show the actual row/JSON and say in plain words what it holds; never an abstract comparison table.
- Screenshots in a doc show only what the real product shows: no injected boxes or labels, and include the actual error text.
- Clean, professional look: no playful or cartoonish fonts, no data clutter; only the numbers that matter.
- Before handing over any page or UI change, look at the rendered result of every view you changed (screenshot it,
  next to the UI around it: fonts, sizes, spacing, mobile and desktop) and fix what's off. Never hand over something you haven't seen.
  When the user flags one view as broken, check every view of that kind on the live page at their window size, and scroll through it.
  Adding UI to a working screen: measure how much of the user's window it takes (header vs the main content, e.g. the terminal) and keep the main content most of the screen; extra detail goes behind a chip or click. A design review also hunts duplicates (the same state or count shown twice, a button the menu already has), controls that flash in and out, and red text for a passing blip.
- Test videos: keep all test cases visible as a list beside the screen, ticked off as they pass; about 40 s, no title/result cards.
- Feature QA/UAT videos: a walkthrough of configuring it, then a narrated demo with audio.

## Reviews

PR review and feature explainer pages. This came from an independent review of the payment-offer-stacking page
(CHECKOUT-30542).

### Order
1. **Compact header**: ticket, one-line goal, one chip per PR (repo#, verdict pill, one line on what it changes). The
   verdicts sit here small; they don't lead the page.
2. **How it works today**: one money table with a single worked example (e.g. cart ₹1,000, SAVE10, UPI50). Columns are
   the cases, rows are order-summary lines (subtotal, each discount, To pay) plus what is stored. Mark dropped values.
   One line under it says what the task changes.
3. **What changes**: every scenario visible at once (a grid of small Before / Today / New tables). Changed cells are
   tinted. Each scenario has a one-line *why* tag.
4. **Findings**: one ranked table (severity, PR, issue, size, status). Unverified risks go first, with their size.
   Passed checks go in one collapsed list of ticks.

### Rules
- One running example for the whole page, using the ticket's own items. Real values (₹, codes, JSON), never prose cards
  that describe data.
- A toggle has to change visible values. If both states are already shown side by side, drop the toggle.
- Never make a step a click just to show what it means. Clicks and `<details>` only add code refs.
- Every changed behaviour says why: **needed for the feature**, **fixes a pre-existing bug**, or **cleanup**. Also say
  whether the case can happen today at all.
- Every field says where it lives (**stored** in the DB, **API response** only, **frontend** memory), in plain words
  first and the field name second.
- Function names and file:line go in small footnotes, never in titles or step names.
- One hero element per section. No stack of identical white cards with identical headings. Neutral palette, one accent
  for "changed", one for risk.
- Mobile: tables scroll inside their own box. Code wraps (`overflow-wrap:anywhere`). Keep the page short.
- Before handing over: render at 1470x721 and 390x844 (a local http server plus Chrome, or Playwright from
  ~/.claude/skills/checkout-oncall/tools; launch it with `executablePath` set to the binary under
  ~/Library/Caches/ms-playwright/chromium-1255, because the default browser version isn't installed). Scroll every
  section and fix overflow.
- An open item says exactly what is open: "needs QA call" (the code is traced, the intent is unclear) or "not run on
  dev". Never a bare "Not verified".
- Facts on the page are checked in code, the same as a review comment.

## Discovery pages

The page for a discovery / service-review task (method: the discovery-review skill). Artifact via publish_files,
then report_page.
1. **Header**: ticket, one-sentence verdict, a one-line recommendation, 3 key figures with prod numbers, and a meta
   line (repos + commits, prod data date and window).
2. **How it works today**: one real example (the ticket's domain: a cart, a tax row, a discount code) with the actual
   stored row / request JSON and what core does with it, in 3–4 plain steps.
3. **Integration map**: toggle Today / With the service; every box shows its name and what it holds on the canvas;
   a click only adds detail. Missing links drawn red and dashed.
4. **Each step and the call it makes**: core route today → service endpoint → note.
5. **The contract**: the same example as a real request and response from the DTOs; highlight the fields core must
   send or enforce.
6. **Use cases**: one table, filterable by verdict; columns Feature | Merchants (prod) | Service | What is needed.
7. **Gaps, in the order to close them**: expandable rows, each with owner, prod size, today / build / done-when.
8. **Checked, not a problem** and **Open items**: each open item says what is unchecked and why (needs a shadow
   run, rule engine code not read, one 15-min window), never a bare "not verified".

## Plans and explainers

- Plans count too: a plan for a feature or tool is a visual artifact page (overview + mock of the thing + flows), even when a Markdown plan file is also written; never only a text plan.
- Explainers follow `## Common` (overview first, primer with the actual JSON, one money table) and the `## Reviews`
  rules.

## Ideas and redesigns

- Ideas/redesign pages for the user's tools: think big, a designed, animated interactive experience (motion, zoom, spatial
  maps, real content), not a grid or table of cells, and not boxes of chips either. When decluttering, keep the motion and make it useful (a magnifier that follows the mouse, a live sweep) rather than stripping it out, but keep it calm: nothing big plays by itself when the page opens; a replay or fly-around runs only on a click.
- Redesigns of the user's tools: the artifact comes before any build, and it is judged by daily usability against today's screen. Keep what already works and change only what page_views and the user's usage support.
