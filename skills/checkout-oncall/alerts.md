# Recurring CHECKOUT alerts

All core-api log alerts filter `k8s.rollout.name = 'core-api' AND k8s.namespace.name = 'prod'`. Get the live rule with
`get_alert_rule`; thresholds change. Rule `state` lags: judge recovery from the live logs (rule 3). Many of these are
acked and closed by the assignee within the hour: re-read the ticket before proposing (console.md).
Designing a new alert: size its threshold on prod data before proposing it, and show both sides: how often it fires on
normal weeks with no incident, and when it would have caught the real one ("we dont want too much noise", 21 Dec; "i dont
want noise, but i dont want to miss valid cases", 22 Dec). A fault that is exact per order (reward used but not debited)
needs no threshold: check it on the order itself.

## Flash-sale cluster (one8, ~20:55–21:15 IST nightly drop; seen 27–30 Nov — expect it)

A big sale on one merchant fires these **together**, all expected:

| Alert | Why it fires in a sale |
|---|---|
| 429 errors in the system / 429 errors from shopify | Shopify's Cloudflare rate-limits the store's Storefront API (error **1015**, `retry_after: 30`) on cart reads/verification |
| ShopifyApiFailure (traces) | the same 429s to `<store>.myshopify.com` |
| [Redis] CPU Utilization | load; peaked ~51% vs ~10% baseline, recovered in ~20 min |
| [Create Order] Unable to Claim Inventory | stock sells out; Shopify `orderCreate` 422 on paid orders |
| [Create Order] Too Many Auto Refunds | paid orders refunded: `platform_reject_out_of_stock`, `cart_verification_failed_product_not_active`, `..._price_change` |
| Activity drop (CR) afterwards | traffic stays, stock gone |
| #health-channel `Order Notify Failure` (Core Health Service, not Jira) | the same out-of-stock 400s on `/v1/order/notify-transaction` (`ShopifyError` isn't excluded) |

Cart verification against Shopify **fails open** (`utility/cartVerificationV2.js`: a storefront fetch error doesn't
block the order). Verdict: Not an Issue / Leading Indicators once volume is back down. The impact to mention: paid-then-
refunded customers (merchant stock). Each alert's reply below was posted unedited; reuse the shape.

## Per-alert notes

**[Create Order] Order Creation Failing due to nector** — `count_distinct(contextId)` by merchant on
`deductNectorPreOrder` errors, 15m window, > 10. A Nector outage also trips **[Discount-Shipping] Discount - Internal
Server Error** (checkOrderDiscount 5 s Nector timeouts) and **Too Many Auto Refunds** (prepaid coin orders refunded).
Settle all three together as 3rd Party Issue (merchant-cases.md › Nector outage).

**[Create Order]Gift Card Adjustments Failed** (P3, > 0, rule `0196f21e-…4615`): core-api `count_distinct contextId` by
merchant on `giftCardAdjustment` 404 or Shopify "Access denied for giftCards field. Required access: `read_gift_cards`".
So far a store whose GoKwik app has gift cards enabled but lacks the `read_gift_cards` scope (Mega Mart, 30837 + 30840,
10 Dec). That's a merchant scope gap, tracked in CE-38340: close as Not an Issue. Each firing is usually one session.

**[Subscription Events] Payment Event Rejected** (P3, > 0; no ruleId in the ticket, and `list_alert_rules` errors) counts
`k8s.rollout.name = 'chckt-addons' AND k8s.namespace.name = 'prod' AND additionalInfo.event = 'subscription_event_rejected'`.
So far always Payments' daily expiry job: ~09:00 IST (03:30Z) it sends `subscription_cancelled` (`system`/`pending_expired`,
`platformSubscriptionId` null) for a Subscribe & Save mandate whose first UPI payment never happened. addons creates a
subscription only after the first order, so the event finds no match (`unknown_subscription`). Confirm: prod `orders` by the
log's `requestId` (`select request_id, order_status, payment_status, left(moid,4), payments_notified_at`) shows `pending`,
`payment_status` false, a `tmp_` moid and `payments_notified_at` null. Close as noise (30534, 30723, 30759); ~4 queries, card
up fast. Dig further only if the reason isn't `unknown_subscription` or the cancel isn't `pending_expired`.

**Payment method API Failure (#health-channel)**: % of `/v1/payment/methods` requests that fail on core-api for
one merchant (≥50 requests, >5%; health-service `signoz.service.ts:148`). Plum (`3mt5u7j1b0kye4fjlu`) fires it again and
again: carts hold free-gift copies (`app_free_gift`) that Plum's setup deleted on Shopify, so `checkTagsHelper` throws
`Product not found` (502). First check: `body CONTAINS 'Product not found' AND merchantId = '<mid>'`, 15m buckets,
`count_distinct contextId` (INV-2026-12-10-010).

**Order Notify Failure (#health-channel)** — health-service's % of failed `notify-transaction` for one merchant vs 5%.
Method (one8, INV-2026-11-29-007 and INV-2026-12-01-007, 4–6 queries):
1. `aggregate_logs` `message = 'msOutboundInterfacing:initiateAutomaticMSRefund'`, merchant, group by
   `additionalInfo.data.reason, additionalInfo.response.message`, `count_distinct contextId` → refund count and reason.
2. Same with `message = 'order creation in shopify successfull'` for the denominator.
3. 1m buckets from ~10 min before the post: a sale drop is a 1–2 min spike right after the hour.
4. The post comes within minutes of the spike. Run the queries after the sale has ended (or wait ~4 min and re-check)
   so the "since" time is final.
one8 (MID `61wvqiimknqxzny`; filter `merchantId` directly) fires it every night at the 9 PM drop. The bot reposts every
5 min while high (30 Nov: 21:00 13%, 21:05 29%): one thread reply on the first post, the rest joined. 30 Nov: refunds
began 20:58, 320 (284 out of stock, 32 product_not_active) against ~2,500 orders, none after 21:35.

**[Capillary] - Loyalty or Coupon Errors** (rule `019df9cc…`) counts `count_distinct(contextId)` by `merchantId` on
**every** core-api log with `fileName CONTAINS 'capillary'`, not only errors; 5m window, every 5m, > 10. Group by
`merchantShortName, methodName, message`. On 2 Dec (30686, then 30689 at 21:51) every hit was GoKwik's test store
**gokwikproduction2** (`12wyqc2guqmkrw6406j`): its `merchant_cred.capillary_loyalty.base_url` was
`https://apac1.api.capillarytech.com` (NXDOMAIN), so `#getToken` failed ENOTFOUND, and 1–7 sessions per 5 min tip it over
10 whenever the store is used. Valid hosts are `apac.api` and `apac2.api` (`dig`). Select only `base_url`, never
key/secret. getCredit fails soft (406): only the loyalty block hides. On a repeat, check it's still only that store and
base_url, then close Not an Issue citing the earlier ticket (3 sentences). Lasting fix: correct the base_url or exclude the MID.

**429 errors in the system** — count by `merchantId`, `message ilike '%failed%status%429'`, excludes methods
getShopifyCart/updateCart/reloadGokwikCart/validateUser/sendLoginOtp and MID `19pmjg24asf0`. 5m window, every 5m, all the
time > 20. Break down by `merchantShortName, methodName`.

**429 errors from shopify** — same message, only getShopifyCart/updateCart/reloadGokwikCart, by `merchantShortName`.
**10m window**, every 5m, all the time > 20 → state lags ~10 min. Zero 429s for a full window = recovered.

**ShopifyApiFailure** — traces, `service.name = 'gokwik-core-api-prod-eks'`, `http.target CONTAINS '.json'`, status in
429/422/5xx; rule counts by `http.target, http.status_code`, 5m window, every 1m, > 30 (warning 15). Group by
`http.status_code, net.peer.name` for the store. Traces carry no merchant: map the store via the 429 logs by
`merchantShortName, methodName`; not `body CONTAINS '429'`, which matches ids across every merchant. Method (30594, ~7
queries): rule → traces by store/status → 1m timeline → one sample log (1015) → merchant's orders per 5m → auto-refund
reasons → 1m 429 re-check past the window. Reply: cause + order count + refund count + "no rate-limit errors since <time>".

**[Orders] Payment Consumer Lag (>10s for 5 min)** (rule `0197a84c…`, P1): CloudWatch `aws_Kafka_EstimatedMaxTimeLag_max`,
topic `prod.payment.transaction.events`, group `gokwik-checkout-consumers-prod`, step 60s, 5m, all the time > 10. Points
are sparse, so **one** high point can fire it. The consumer (checkout-consumers, Go) calls core `POST
/v1/order/notify-transaction` (never requeued); its pod logs didn't turn up, so judge from core: `aggregate_traces` `name
CONTAINS 'notify-transaction'`, count + p99 per 5m (normal ~560–720, p99 ~3s) plus `has_error = true`. 13–30s blips
happen daily. Flat throughput and lag back to 0–3s ⇒ Not an Issue (30712: one 30s point; 3-sentence reply: spike,
back-to-normal time, consumer kept processing with no errors).

**[Create Order] Unable to Claim Inventory** — `fileName = 'createOrder.js' level='error' message='Unable to claim
inventory'`, by merchant, 5m step, > 7 at least once. Usually `notify.notifyCallback → createShopifyOrder` (prepaid, after
payment). Adilqadri has a steady 1–7/5m background. The count is **not the impact**: one8 logged 11 claim errors but 77
`platform_reject_out_of_stock` refunds. Quote the refund count, orders per 5m and recovery (30593): "This was one8's 9 PM
drop. Stock sold out in the first few minutes, so Shopify couldn't create some already-paid orders, and N of them were
auto-refunded successfully. The rest of the sale went through (about N orders), and there have been no more inventory
errors since <time>."

**Not a sell-out: one item stocked at the wrong location** (Gouda, 30695 + 30696, 3 Dec, one incident). Flat 15–20 errors
per 5 min with no sale, and plenty of total stock. Our `orderCreate` sends **no locationId** (`services/shopify/index.js`,
`DECREMENT_OBEYING_POLICY`), so Shopify claims stock from the **default location**; stock held elsewhere (an app-managed
BuyWithAmazon location, 1,985 units) doesn't count, so every order with that item fails. Find it: (1) the merchant's
`createShopifyOrder: callShop` logs (`additionalInfo.orderObj.order.lineItems`) vs the claim errors, grouped by variant:
one variant is in 100% of failures, 0% of successes. (2) kwik-shopify `products(query:"title:'…'") { variants {
inventoryItem { inventoryLevels { location { id } quantities(names:["available","committed","on_hand"]) } } } }`
(names come back masked; ids and value order don't). Paid orders are auto-refunded (96 by 12:06), COD shoppers see "item
no longer available". It also fires Too Many Auto Refunds in daytime. Fix is the merchant's (stock the default location
or pull the item); close Not an Issue once it stops. Count "since" from live logs: a teammate's "stopped at 11:18" was
1.5 h early.

**[Create Order] Too Many Auto Refunds** — `message = 'msOutboundInterfacing:initiateAutomaticMSRefund'`, excludes 'GFH
collection', by merchant, **`step_interval` 3600 (clock-hour bucket)**, > 25 at least once. It keeps firing until the UTC
hour containing the burst ends; the ticket's value is the merchant's count for the hour that just closed (a 9 PM IST burst
fires ~21:33 for 20:30–21:30). Group by `additionalInfo.data.reason`, check `additionalInfo.response.message` = "Refund
Initiated Successfully", count `count_distinct contextId`. Method (30595, ~6 queries): rule → refunds by merchant + reason
(sum = ticket value) → response.message → refunds and orders per 5m → 1m re-check past the hour. Reply: "This was one8's
9 PM flash sale. Products sold out after payment, so 90 paid orders were auto-refunded between 8:55 and 9:30 PM (78 out
of stock, 10 price changes, 2 inactive products), out of about 1,940 orders that hour. All refunds were initiated
successfully, and one8 has had no refunds since 9:29 PM."

**Too many Order Under 1Rs (direct)**: ClickHouse rule on `createShopifyOrder:notify` / `createCODShopifyOrder` logs with
`additionalInfo.shopifyResponse.total_price < 1`, per `merchantShortName`, 60s step, 15m window, > 10 **all the time**
(~10+/min for 15 min). Background is 1–7 per merchant per 90 min. A firing almost always means a 100%-off code is being
mass-used. Method (30600, Off Duty, ~15 queries):
1. ₹0 orders by merchant → one merchant; one sample log: `total_line_items_price` vs `total_price`.
2. The sample's `contextId` (save the large output, jq it): `checkDiscount` gives `additionalInfo.code`,
   `shopify_discount_type`, `value_type`. Group `checkDiscount` with `additionalInfo.data.total_price < 1` by code.
3. kwik-shopify `codeDiscountNodeByCode`: value, minimum, usageLimit, asyncUsageCount, status, endsAt, updatedAt.
4. Lakehouse `core_orders` by `lower(coupon_code)`, by hour and `payment_method`: orders, ₹0 count, discount total,
   first use (and earlier in the week), orders after endsAt.
5. Recovery: checkDiscount sessions with the code and ₹0 orders per 1m have both stopped.
Known gap: `getDiscountData` (`services/shopify/index.js`) caches the Shopify discount in Redis for 900 s (plus up to
3 min L1), cleared only by GoKwik dashboard edits, so a code expired in Shopify admin keeps validating up to ~15 min
(435 orders on 29 Nov). Say so in the reply. **Pin the real stop time**: the first `checkOrderDiscount` log for the code
with `additionalInfo.failureReason = 'date_validation_failed'` (min `timestamp`). 29 Nov: expired 22:27:51, accepted until
22:36:22 (the cache ran out on its own; the dashboard edit at 22:36:27 came 5 s after the first rejection), last order
22:39:58 from a cart that already had the code. Compare the first rejection with the GoKwik app's Shopify `events` before
naming what stopped it.
Reply: "This was an <merchant> discount code (₹X off, no minimum order) being used at scale from about <time>. N orders
used it, and M of those came to ₹0 on COD. <merchant> expired the code at <time>, but orders kept going through until
<time> (K more) because checkout caches discount details for up to 15 minutes. There have been no orders with the code
since <time>, and ₹0 orders are back to normal." Not in the comment: tell the user the merchant's AM may need to cancel
the ₹0 COD orders.

**The FIRE version** ("code got applied suddenly, we changed nothing, visibility was off"; same incident and INV as 30600):
- The dashboard's Status/Visibility toggles (`discount_details.status` / `is_visible`) only drive the offers list
  (`services/discount-service.js` `getViewOfferDiscount`). A typed code is validated against Shopify, so a live Shopify
  code applies even if hidden or not on the dashboard at all.
- With `diy_enabled`, checkout's offers *and* the KwikCart side cart (`/v3/kwik-cart/valid-offers`, `widget-offers`)
  list only ACTIVE + `is_visible` rows. Check live with `tools/sidecart.js` (browser.md). `discount-service.js:22` uses
  `merchant_discount_check` instead only for source `shopifyApp`; `order_source = shopify_checkout` orders came through
  regular checkout (pdp `createOrder.js`).
- When it reached the dashboard: core-db `discount_details` by `upper(title)`, `created_at` + `is_imported` (Off Duty:
  imported 22:36:27 *after* the leak, so the "Inactive" in their screenshot was the post-incident import). Who did an
  import isn't logged; say "after the brand's team edited it on Shopify".
- Shopify `codeDiscountNodeByCode { events }` returns only recent events (with app/staff name); older history is only in
  the merchant's admin. `startsAt`/`createdAt` give when it went live.
- **Where the code came from** (`core_orders` for the code): `mkt_source/medium/campaign`,
  `split_part(orig_referrer,'/',3)`, `split_part(landing_page,'?',1)`; look for the code
  in any URL/UTM and `/discount/` links. Off Duty had none, mostly google.com referrers + homepage landings = shared
  off-platform. Check 7-day slices to show it was dormant. Sample-order UTMs show where visits came from, not where
  shoppers got the code: use the all-orders count.
- **"Applied on lower value"**: Shopify caps a fixed-amount discount at the cart value, so carts under it go to ₹0 (809
  of 2,384).
- **No "block ₹0 orders" setting** exists (only COD charge / RTO / ABC skips for ₹0 carts). Nearest: discount capping
  (`enable_discount_capping` or DIY, `applyDiscountCapping`) and per-discount `is_cod_blocked` / `cod_blocking`
  (enforcement not verified). A real switch is a feature request.
- Timeline the user wanted: active on Shopify since <date> → not visible on GoKwik but valid on Shopify, so anyone who typed
  it could apply it → added to the GoKwik dashboard at <time> → N orders (M at ₹0) between <first> and <last> → expired
  at <time>, cache kept it applying until <time> → last order <time> from a cart that already had it.
- **RCA follow-up** (30666, 3 days later: visibility history, the 6/7 March "published by GoKwik" events, "manual"
  discounts after 22:29): `resume_investigation` on the same INV. The 22:27:51 expiry was the merchant's own Shopify
  connector app. The March events aren't in the API and GoKwik's only record is the 22:36:27 import: say so, don't ask
  for the screenshot. GoKwik sent the same payload before and after; Shopify labels it manual once the code has expired.

**[Redis] CPU Utilization** — `aws_ElastiCache_CPUUtilization_max` (max/max) by `CacheClusterId` for
`gkwk-prod-cde-main-redis-16012026-001/-002`, > 30 all the time over 5m. Query with `bucket: 1m` for recovery.

**[Third Party Serviceability] Requests failing with 401** (ruleId 01975dd1-3f2d-7ee8-9500-16dc51d19acf, > 30) —
`ERROR:getThirdPartyShipping` 401s from a merchant's own pincode provider (`services/shipping.service.js`). 30 Nov: Beco
(`19g6ilth6vpia`), Clickpost "Your account has been disabled !", 122 sessions in 32 min, orders kept going (39 vs 60 the
day before). A 401 counts as a provider failure (`checkForError`) and falls back to "pending" only if
`pincode_serviceability.serviceability.fallback` is set. The line logs at both ERROR and FATAL, so a severity-filtered
aggregate undercounts: count from `search_logs`. The merchant's courier account → 3rd Party Issue, even while still
firing (console.md › Already closed by a teammate).
"Pincode not serviceable" everywhere for one brand (FIRE, 8 Dec): the provider answered 200 without the success flag
(`processDefaultServiceabilityResponse`, shipping.service.js:1094), so fallback doesn't apply. Group ERRORs by
`additionalInfo.provider`; read the config host from prod `merchant_cred.pincode_serviceability` (no keys). The
response body isn't logged. Sleepwell (`198rdhsu0g87`) and Kurlon (`19xbzlp0k35l`) share greatplus
(apiv1.greatplus.com), so they break together. External dependency: the brand takes it up with the provider.
Workaround: turning off the "PIN Code Serviceability" setting (`custom_config.enable_pincode`) unblocks shoppers at once.
`checkPincodeValidity` returns "Not enabled" (shippingOptions.js:460) and ignores the provider's answer. Core still calls
the provider while `use_pincode_api` is on, so the error logs continue: judge recovery by orders, not error counts
(Sleepwell: off at 14:22, orders from 14:23).

**[Ellora] Item Service 403 - AppCred Sync Issue** (lands on CHECKOUT when Ellora moves it) — item rollout logs with
"AxiosError ... 403", 5m, > 0. Item service picks the merchant's Shopify creds **by the caller's `app_name`**: a
merchant-service product name (`checkout`, `kwik_pass`) reads merchant service; anything else falls back to
ellora-config, whose token can be stale. Check `aggregate_logs` on item, merchant, `additionalInfo.app_name EXISTS`, by
`additionalInfo.app_name, methodName`; `resolveShopifyAuth` shows `creds_source` on the same trace. 30680: addons-service
hardcoded `app_name: 'addons-service'` (`src/utility/item-service.client.ts`), fixed in checkout-addons-service#224. Any
new item-service caller must send a merchant-service product name.

**[DIY] - Error in core DIY APIs** (rule `01975a42-a657-7591-a63f-5f04db2e17e1`): `fileName =
diyDashboard/discountController.js` errors by `message`, > 5 in 5m, known merchant-input messages excluded. It counts
**merchant dashboard discount saves** Shopify rejected, not checkout; one merchant retrying a save trips it. Group by
`message, merchantShortName`; `additionalInfo.reqBody` shows the discount. No checkout impact; leave it with the assignee
if they commented. Seen:
- 30623 Freshlynn: a new bulk discount carried an old BXGY's Shopify id (dashboard-ui `src/store/discounts/api.ts:347`
  always sends `shopify_discount_id`) → "Value can't be blank". Other one-off merchant-input messages exist (CUNIN, Lavie).
- `Cannot read properties of null (reading 'm_id')` (`services/shopify/index.js:331` ← `discountController.js:506`, the
  dashboard's "import Shopify discount"): the merchant lookup came back empty. Look for `getMerchant` "Request failed with
  status code 404" for the MID, then `merchants_backup.is_active` (30749: NIGAR, inactive since July, 12 imports in 3 min;
  3-sentence reply: who, why it failed, checkout unaffected).

**[Infra] Canary - Core Containers breach: 120 (direct)** (rule `01a1e987-5d72-702c-a72a-f06e11b74fd1`, P1): metric
`k8s.hpa.current_replicas`, `k8s.hpa.name = keda-hpa-core-api`, ns prod, > 120 (min 8, max 200, normal nights 40–51).
KEDA scales core-api on CPU 50%, memory 60% **and an Istio `istio_requests_total` request trigger** (gokwik_jenkins
`deploy/apps/kwikstore/core-api/values-prod.yaml`, chart `helm/gokwik-app/templates/keda-scaler.yaml`). Replicas climbing
while traffic and CPU per pod stay flat = the request trigger is inflated: ask what changed in core-api's **env/Vault**
with that deploy. 30747 (4 Dec): the 21:45 deploy picked up Vault's switch to in-cluster URLs (`*.prod.svc.cluster.local`);
outbound calls then counted as requests on core-api's pods (~8x), 49 → 147. DevOps fixed it (gokwik_jenkins #627,
`reporter="destination"`). Owner DevOps; closed Not an Issue. 9 other prod services with `httpRequestCount` will inflate the
same way when they move. Pod metrics carry no deployment/replicaset labels; split canary vs stable from gokwik_jenkins or DevOps.

**[PDP] Network Error redirections** (rule `01a05cb3…`) and **[PDP] Native Checkout redirections** (rule `019ef7ee…`):
F1 = A/B×100. A = `count_distinct(sessionId)` of pdp `shopify_redirect_triggered` (Network Error excludes reasons
`shopify_redirect_triggered` and `merchant_unhealthy`); B = sessions with `iframe_content_loaded`. From the 15 Dec pdp
release, `iframe_content_loaded` was logged for only 10% of sessions (`App.svelte` `IFRAME_LOADED_LOG_SAMPLE_RATE = 0.1`,
CHECKOUT-30369), so both rules read about 10× high. Mayuresh corrected the rule value on 18 Dec (31026). If the alert
still fires, check that B is scaled. Real baseline: about 0.05–0.06% for network-type redirects (mostly `network_error`
on `/v1/user/request`, spread one or two per merchant), so 0.08 over 5m stays noisy even when scaled. Firings cluster
around 12:44 IST. Duplicates are closed against the open ticket, so check its links before proposing; the assignee
usually closes these within a day.

**[Redis] MemoryUsage Above 60**, **[Bulk Discount]** — documented in core-api `wiki/debugging.md` "Alerts that fire on
this service".

## Activity drop (CR and/or Checkout drop) — pasted P1 message, several merchants

Per merchant:
1. Hourly orders from `core_orders` today vs same hour yesterday (queries.md › Ready queries).
2. Classify: just after a known sale peak → post-sale, normal; tiny volume (single-digit orders/hour) → percentage
   noise, can't judge, say so (facetune, Phone Villa); steady merchant with an abrupt drop → check errors (flat?) and
   core-api log volume; errors flat and traffic down → test the live store (probe or Chrome, stop before paying).
   Neemstone 22:30 IST: checkout fine, traffic drop on their side.
3. Reply as a per-merchant table: alert, what data shows, verdict.

## Single-merchant conversion drop (FIRE: "CR dropped since <date>", merchant's sheet attached)

Wrogn, 4 Dec: teammates had said checkout and errors were fine; the merchant needed *why* it dropped.
1. Match their sheet to `core_orders` (IST days, `payment_status = true OR payment_method = 'COD'`). An exact match means
   you're arguing about the same orders.
2. Daily funnel from `gke_events_enriched_gokwik` (queries.md): checkout_initiated → payment_step_landed →
   payment_method_selected → payment_completed, plus distinct `customer_id`. Then orders/carts by `mkt_source`
   (`core_cart` vs `core_orders`): a drop across sources isn't one campaign.
3. **Offers first**: top coupon codes per day + `discount_details` (`starts_at`/`ends_at`/`status`/`updated_at`, IST via
   `to_char`). Post-sale the sale codes were switched off (BLACK10/BLACK5 1 Dec 13:05, SAVE5 2 Dec 22:01) and
   payment-page completion fell 46% → 36%. That was the cause.
4. Rule out our changes: dashboard-be config writes for the MID (queries.md › Config history) and the checkout release
   time (#checkout-internal "Release doc", PR merge time) against the hourly funnel; no step change = not ours.
5. Merchant reports splitting "upi" vs "upiintent": our orders store all UPI as `UPIIntent`; server analytics send
   `payment_type = 'UPIIntent'`, browser events `'upi'`. If upi+upiintent = our UPI orders and the share is flat, it's a label.
The storefront ATC → checkout-open step happens before GoKwik loads: say we have no data on it, don't guess.
