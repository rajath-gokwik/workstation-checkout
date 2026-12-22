# Slack (claude.ai Slack connector)

The user's Slack user id is `me.slackUserId` in Workstation's data/config.json (Setup page); their self-DM channel is
found with `slack_search_channels` / their own DM, never hard-coded. Reads are free;
**every send to others needs the user's OK on the exact text**. A message to their own DM when they ask for
one needs no text review. Before posting in a channel they didn't name, check its topic/purpose with
`slack_search_channels`.

Connector posts carry the "Sent using Claude" label (SKILL.md rule 12); `slack_send_message_draft` lets them send it themselves.
Inside the console, Slack replies go out through the card (console.md).

## Channels

| Channel | id | What lands there | Check when |
|---|---|---|---|
| #health-channel | `C04NYQ2GL4R` | Core Health Service bot: **P1 Activity drop (CR / Checkout drop)**, per-merchant **"facing issue with gokwik checkout"** (e.g. `Order Notify Failure` with error % vs threshold), **External API Failure rate** | on oncall check-ins |
| #fire-aka-merchant-care | `C023MU6TD50` | urgent merchant escalations from CSM / CE / sales (`@here`, screenshots, videos, FD links) | on oncall check-ins |
| DMs | — | personal requests | **only when the user asks** — never self-check |

### #health-channel — what's ours

- Only care when `Product/Platform: checkout/shopify` (checkout 1.0). `custom_checkout` (e.g.
  `merchant_placeOrder` External API failures) belongs to the custom-checkout team (GKP) — skip.
- Activity drop → method in [alerts.md](alerts.md) (per-merchant `core_orders` vs yesterday; low-volume
  merchants are noise; steady merchant + abrupt drop + flat errors → test the store).
- `Order Notify Failure` for a merchant → usually Shopify rejecting paid orders (out of stock /
  inventory) during a sale; break down `Unable to claim inventory` + auto-refund reasons. The user replied
  in-channel with a one-liner cause (e.g. "this is due to out of stock products. Line items Unable to
  reserve inventory. from shopify").

### #fire-aka-merchant-care — when the user responds

Respond (investigate, then draft a reply) when:
- The user is tagged, or the checkout oncall group is tagged (`<!subteam^S06HWCDPPD5>` appears on
  checkout escalations — verify the group name before relying on it), or a checkout owner is tagged
  (e.g. Zaheer Khan, Abhishek Tailor).
- An untagged `@here` that smells like checkout 1.0: checkout not opening / redirecting to Shopify or
  native checkout, payment methods missing on GoKwik checkout, discount/coupon/BOGO wrong, loyalty/coins
  missing, order not created / not synced to Shopify, CR or orders dropped for a merchant on GoKwik
  checkout, OTP/login in checkout.

Usually **not ours** — the user redirects:
- Payment gateway / EMI / UPI app issues (Payments team, e.g. Easebuzz/PayU) — unless our createOrder
  returns the error, then check `paymentsError` first.
- Integration / theme / button placement / A/B, KwikCart side-cart (GC board), Dealswami panels,
  merchant-specific setup → Integration team / CE board.
- RTO / KwikFlows / COD rules not applying → RTO board.
- KwikPass login popup on storefront, email popup → KwikPass team.
- Infra notices from other teams (unicustomer downtime, EB latency) — FYI only.

Not a FIRE issue (no live breakage, config question, single-customer discrepancy) → the user says so and
asks them to raise a ticket on the right board (CHECKOUT service request / CE / RTO).

### Pattern of a FIRE reply

1. Immediately: `checking` (they post this themselves within a minute — don't post it for them unasked).
2. Investigate (KwikScout). Then a reply tagging the reporter (the writing skill): finding with one or two numbers,
   what they should do / where to raise it.
3. If it's the reporter's data error or wrong channel, say it plainly.
4. Already fixed in-thread by someone else (reporter said "working fine now") → no draft. Record the cause,
   `propose_reply` with `draft: null` so the findings show, then `set_status done` (Clarity Labs FIRE, 2 Dec).
   Which INV: the user answered it in an earlier session (posts get picked up days later) → reuse their adhoc record
   (`list_investigations source adhoc`, match the tags; Sleepwell, 8 → 10 Dec). It links another dev's closed Jira →
   build on their record but reserve a new adhoc INV; resuming theirs overwrites their round (CHECKOUT-30796, 10 Dec).
5. **Credentials pasted in a thread** (raw curl with `shpat_…`, app secret, `KWIKSESSIONTOKEN` cookies): flag it on
   the card as the action, with the reply number and which kinds of secret, never the values. Ask for the message to
   be deleted and the credentials rotated (CHECKOUT-30796 FIRE thread, 10 Dec).

## Useful calls

- `slack_read_channel` (newest first, `limit`), `slack_read_thread` (`message_ts`),
  `slack_search_public_and_private` (`filters: "in:<#C023MU6TD50> after:YYYY-MM-DD"`, `from:<@U…>`),
  `slack_read_file` for screenshots in a thread (same PII rule: read, never echo).
- Reply in thread: `slack_send_message` with `thread_ts` — after approval.
- Commands pasted into the Slack web composer turn quotes curly: make the lines a code block and re-count curly quotes
  before handing it over (4 Dec).
