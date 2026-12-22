# Merchant-facing behaviours worth knowing

Grouped by area. Each case: how it works (code paths, flags), how to prove it fast, and the reply or route that closed
it. "Reply:" lines describe replies that posted unedited; reuse the shape.

Areas: Loyalty · Upsell · Discounts and coupons · Abandoned cart and webhooks · Orders, refunds and Shopify sync ·
Shipping and tax · Thank-you page · Payments and notifications · Login, address and cart · Service-request recipes

# Loyalty

## Nector coins "not showing" (BearHouse, 28 Nov)

- Coins are looked up **by phone only**: last 10 digits, `identifier: 'shopify'`; email is never sent
  (`services/nector.js` `#sendRequest`, action `list`, wallet_type `coins`, `amount` = cart total after discounts in ₹,
  `line_items` with Shopify **product** ids).
- `#listApplicableDiscount`: Nector 422 **"Lead does not exists"** / **"Insufficient balance"** → 0 coins (section still
  renders, earning still flows). Any other 422, notably **"No discount is available"**, is an error → `getCredit` throws
  → PDP hides the whole rewards block (redemption *and* earning). A 0-coin result is cached 5 min per request+phone.
- Normal background at BearHouse: "No discount is available" ~250–420/h, "Lead does not exists" ~90–130/h,
  "Insufficient balance" ~30–75/h. Not an outage signal alone.
- **Is redemption working?** Orders with `coupon_code LIKE '%nector_%'` per hour in `core_orders` (BearHouse ~25%), not log lines.
- Different screenshots ⇒ same phone first. Decisive test: same phone on GoKwik vs the other checkout.
- A Nector curl for a customer: placeholders for the webhook id (in merchant_cred) and phone; never paste either.
- Reproduce: `node tools/probe.js <store> --logged-in` captures `/v1/user/wallet/getcredit`. BearHouse returned 406 "No
  discount is available" for the user's number → rewards hidden, checkout otherwise fine.

## Nector outage: impact, disable, rollback (29 Nov, CHECKOUT-30597/30598/30599)

- Symptom: `timeout of 15000ms exceeded` in `deductNectorPreOrder` (applyDiscount/debitBalance, `perform`) and `timeout
  of 5000ms exceeded` from `nector.js` (`list` in getCredit / checkOrderDiscount), all merchants. Prepaid orders are
  refunded (`deductNectorPreOrder:refundInitiated`, reason `nector_redemption_failure`); COD just fails.
- Known outages (normal `nector.js` timeouts 0–40/h): 27 Nov 11:30–13:30 and 23:30–01:30 IST (30569), 29 Nov 21:30–00:45 IST.
- Impact the way the user wanted it: failed orders by payment method, then per merchant failed ÷ (orders + failed) vs the same
  hours yesterday. Platform ~0.5%; Plum ~12%, BearHouse ~8%, WROGN ~7%.
- **Two separate switches** in `merchant_config`:
  - Coins: `use_store_credit` (with `loyalty_app = 'nector'`). The FE calls getcredit/applyCredits only when true
    (`gokwik.pdp` Discounts.svelte / WalletCredits.service.ts); the backend getCredit doesn't check it.
  - Credits: `store_credits->'nector'->>'enabled'` (`storeCredits.js:363`); `debitBalance` at order runs when on.
  Disabling coins left credits on for 26 merchants. Don't touch `merchant_cred` or `loyalty_app`.
- Disable (someone with prod write runs it): **save the IDs first** (`SELECT id … WHERE loyalty_app='nector' AND
  use_store_credit=true`), then `UPDATE … SET use_store_credit=false` (206 rows). No `updated_at`, and the lakehouse
  mirror syncs within minutes, so an unsaved list can't be rebuilt (7-day coin orders recovered 131/206). Config is
  cached 5 min in Redis `merchant_config_<MID>`.
- Recovery check: getStoreCreditBalance still calls Nector; normal 422s in 20–250 ms with no timeouts mean it's back.
  Re-enable only after Nector confirms (via Customer Success, Shishir); the rollback list is in the #checkout-internal thread.
- For Nector: a real SigNoz Logs Explorer time-series screenshot (`fileName = 'nector.js' AND message CONTAINS 'timeout'`;
  the user preferred it over a chart I rendered) + a sample CSV (time, merchant, `reference_order_id`, action). **Strip the
  webhook id from URLs**: it's in every error log.

## Nector coins debited but no order (CHECKOUT-30601, Bonkers)

- These tickets follow Nector outages: match order times to the outages above. Close Not an Issue / 3rd Party Issue and
  ask the merchant to get Nector to reverse the debits by order ID (the user closed without waiting for the reversal).
- Why coins stay gone: `deductNectorPreOrder` (createOrder.rewards.js) reverts only when `creditsDeducted` is true; a
  15 s perform timeout leaves it false, so a debit Nector completes late is never reversed. Prepaid orders get only the
  payment auto-refunded.
- GoKwik order ID → prod `orders.order_number` (KWIK…) gives `request_id`, `store_credits`, `auto_refund_initiated_at`;
  then SigNoz by `contextId`.
- Prove the debit went through: the customer's next checkout (same `billing_phone_hash`, merchant) and its Nector 422
  "Insufficient balance". `getStoreCreditBalance` in the stack = credits, `getLoyaltyCredits` = coins.

## XENO claims wrong points at non-1:1 rates (CHECKOUT-30615, Dash and Dot)

- XENO `getLoyaltyPoints` returns `points`, `currency_value`, `conversionRate` = **rupees per point** (10 pts = ₹1 → 0.1).
- core-api `services/xeno.js` `getApplicableDiscountAmount` did `points = credits * conversionRate` (since a 2023
  refactor), used as `claim_points` and in `undoPointsRedemption`: at 0.1, ₹100 off claimed 10 points. Fixed in
  api.getkwik.co #1622 (divide, 2 dp, error on missing rate).
- XENO merchants (late Nov): Suta (1:1, ~400 sessions/day) and Dash and Dot (0.1, pre go-live).
- XENO responses aren't logged; `getDiscount` / `checkOrderDiscount` logs carry `loyaltyDiscount {amount, points}`
  (body ILIKE '%"type":"xeno"%'); amount ≠ points means a non-1:1 rate.

# Upsell

## Upsell edits not reflecting at checkout; DS upsell (CHECKOUT-30581, 30551)

- Core reads rules from checkout-addons for MIDs in core env `UPSELL_ADDONS_MERCHANT_IDS`; the dashboard mirrors writes
  to addons only for MIDs in build-time `REACT_APP_UPSELL_ADDONS_MERCHANT_IDS` (`src/library/utilities/helpers/upsellRollout.ts`).
  Drift ⇒ edits land in core only and checkout shows stale rules.
- **Where the lists live**: core's in **Vault** (loaded from `../vault/secrets/.env` at boot, so it needs a
  deploy/restart; `utility/upsellHelper.js:18` splits on `,` **without trimming**: append `,MID` with no space). The
  dashboard's in **S3** `s3://gkwk-prod-cicd/dot-env/frontend/dashboard-2.0/checkout-dashboard-ui/.env` (not repo, not
  Vault); prod Jenkins copies it before `npm run build`. Fix = edit that line, rerun the prod job, re-save the rules.
- **Verify it's live**: grep the live bundle `https://dashboard.gokwik.co/checkout/gokwik-checkout.js` for each MID
  (`fetch.js --max-bytes 20000000`; a CloudFront miss = origin). A rebuild isn't proof: on 2 Dec a build shipped a
  152-MID list without the three requested MIDs and the reporter reopened 30581. If missing, say the fix isn't live and
  nudge the config owner (Mehul) on the release ticket.
- **DS (Smart) upsell** is a different feature behind the same gate: `upsellCheckout.tsx` shows the Smart Upsell engine
  only when `isAddonsUpsellMerchant(m_id)`, and the DS_MODEL rule lives only in add-ons. Enabling it = MID in both lists +
  dashboard rebuild, then the merchant picks Smart Upsell and saves.
- When another ticket already ships the same env change, piggyback: tell the reporter it goes out with that ticket and
  close yours as a duplicate (jira.md close paths). For an env-only change the user does themselves, they want a
  **reference-only Jira comment**: the two env changes, no tag, no "I'll do it", no merchant next steps.

## Collection-triggered upsell shows nothing: item-service collection not synced (CHECKOUT-30737, 30757)

- **Root cause (Ellora, EL-14033)**: no `collections/*` webhook is registered for Shopify shops, and an item-service
  collection record with no products blocks its Shopify fallback. Any merchant can hit it; Ellora repairs per collection.
  **Not a checkout fix: redirect to EL** with mId + collectionId, naming EL-14033.
- **The sign**: the item-service collection record's `updated_at` is stuck at creation while Shopify's changed, and the
  products carry `collections: {}`. `/v3/collection/products` is internal, so the cause is by elimination: say so.
- **Checkout upsell resolve order** (`checkout-addons-service src/upsell/upsell.service.ts`): active rules by priority →
  cart-value band → `triggerMatches` (collections via `collectionMembers` → item-service `POST /v3/collection/products`)
  → excluded products → `checkInventoryOfProducts` (`policy continue` or qty ≥ 1) → drop items in cart →
  item_count_limit. A 400 "Upsell Rule Not Found" means no match and isn't logged. An empty `upsell_data` on
  `/v1/user/cart_upsell/fetch` is the symptom.
- **Rule each step out (~6 checks)**: probe repro (`--product <handle> --logged-in`); the dashboard rule (Kwik Checkout →
  Settings → Upsell on Checkout, or dashboard.md › APIs); Shopify membership (`/collections/<handle>/products.json` or
  shopify.md); stock and item-service's copy (dashboard.md › APIs). Core → add-ons routing is proved by chckt-addons
  `message: 'SLOB eligibility'` logs for the MID; item-service failures log as `item-service <method> failed: <status>`.
- **TY page variant** (30757): `getOffer` returns null on any gate and logs only `generatePageData` "Order data fetched
  successfully". Rule out each gate: order fields in core `orders` (paid, not COD/PPCOD, unfulfilled, ≤ 48 h, no
  `ty_upsell_child`), the rule, Shopify membership and stock, then the item-service copy. Add "test with a fresh prepaid
  order" when the test order is past 48 h or cancelled.
- Reply (3–4 sentences): the cause ending "Moving to Ellora to resync collection <id> for this merchant", tagging the
  reporter; a second comment tags the EL assignee with only `mId` and `collectionId`. My drafted workaround (switch
  Applicable On to Specific Products) was left out.

## Upsell picker shows only some variants (CHECKOUT-31034, Kurlon)

- pdp `EditCartBottomSheet.svelte` (upsell add, order-summary edit, coupon sheet) listed only values matching **all**
  other selections (since #315), so options that depend on each other (each dimension belongs to one size) locked: 2 of
  16 variants reachable. Single-option products were never affected.
- Fixed by pdp #910 (merged to `releases/stable` 17 Dec; check it is in `main` before calling it live): every value is
  listed and a pick jumps to the closest variant. Seeing sizes that don't go with the current choice is now by design.
- Rule out data first: rule in core-db `cart_upsell` (`variants: ["all"]`), then Shopify `product` variants and
  `availableForSale`. Picker usage: FE event `upsell_variant_section_loaded`.

## Checkout-upsell items land as "Shipping not required" (CHECKOUT-30694 Green vruksha, 30835 Satopradhan)

Upsell lines (`_checkout_upsell: true`) go to Shopify with `requiresShipping:false` and split into a separate fulfillment
group. **Ellora's item-service data: redirect to EL.**
- Path: `utility/upsellHelper.js` `createItemObj` sets `requires_shipping: variantObj.requires_shipping !== false` from
  item-service (`/v3/product/get-product-details`). `createOrder.helper.js:29` `item.requires_shipping ?? true` has honoured
  `false` since PR #1471 (CHECKOUT-29968, live 4 Nov); before that core forced `true`, hiding the bad data.
- Prove it in three calls: kwik-shopify `orders(query:"tag:checkout-upsell-added")` with line `requiresShipping` vs
  `variant.inventoryItem.requiresShipping` (`ProductVariant.requiresShipping` no longer exists), which also gives the
  before/after-4-Nov count; then the `createShopifyOrder: callShop` log (search the variant id, 30 min at the order time)
  shows we sent `false`.
- History: EL-13679 (Foxtale), EL-13924 (Vibhadesigns, fixed per merchant only, so it recurs). Ellora's
  `shopify-product-consumer` maps `inventoryItem.requiresShipping ?? true` correctly; the false comes from elsewhere in
  item-service. Name EL-13924 and ask for a fix across all merchants. A core-side fallback only masks it: offer, don't lead.
- EL-14010 (Green vruksha) was again synced for that merchant only; the all-merchant scan is EL-14112 (New as of 11 Dec).
  Until it's done, every new merchant report is this: cite EL-14010 + EL-14112 in the redirect (30835 → EL-14149).

## Post-purchase (thank-you page) upsell facts (CHECKOUT-30676, Nobero 8-section questionnaire)

- Where: checkout-addons-service `wiki/subsystems/upsell.md` + `thank-you-page.md`, `src/upsell/thankyou/ty-upsell.service.ts`;
  core-api `wiki/concepts/ty-post-purchase-upsell.md`, `utility/tyUpsellHelper.js`; dashboard Settings → Order
  Confirmation → "Upsell on Order Confirmation".
- Gate: `ty_upsell_enabled` per merchant (add-ons DB, not per theme); prepaid only, not cancelled, unfulfilled, ≤ 48 h,
  no existing child. Decided at render, so a C2P conversion on that page doesn't show it.
- Accept → 60-min checkout link → normal GoKwik checkout with payment step (one-click not built) → **separate child
  Shopify order** tagged `post_purchase_upsell`, `parent_order_<id>`; parent tagged `has_post_purchase_upsell`. One child
  per parent; the parent can't then be cancelled from the TY page (`UPSELL_ORDER_EXISTS`).
- Discount: order-level fixed discount with code `UPSELL_DISCOUNT` (createOrder.js ~2278), no Shopify code.
- Rule controls: trigger all / products / collections, min–max order value, priority, offer products, carousel count,
  fixed/% discount with cap, title, colours, button label. No timer, A/B, traffic %, segment/risk targeting; DS rules not
  exposed. OOS variants and items already in the order drop out.
- Reporting: no dashboard report; FE events `gk_oc_page_upsell_*`, server `ty_upsell_offered/accepted`. Adoption query:
  queries.md › Ready queries. Keep other merchants' names out of merchant-facing replies.

# Discounts and coupons

## Prepaid discount "not applied" on an order (CHECKOUT-30635, Zevana)

- Fastest proof: the order's `getUpdatedMethodsWithPrepaidDiscount` log (`contextId` = `request_id`).
  `additionalInfo.methods` groups methods, each with `prepaid_discount` or not. A method in a group without it had no
  rule at that moment; if other methods got it, no coupon or automatic discount blocked it.
- Rules: prod `merchant_discount` (`merchant_id` = MID string, `method_type`, `discount_value`, `is_deleted`), **no
  `created_at`**; a dashboard save bulk-upserts every row, so `updated_at` is the last save for the set. Bracket a change
  with the same log before and after that save.
- Blockers: `helpers.checkPrepaidDiscountValid` (utility/helpers.js): prepaid-exempt codes
  (`custom_config.prepaid_exempt_codes`, or `discount_details.is_prepaid_discount_blocked` with `diy_enabled`), gift card,
  store credits, Gyftr, Twid burn with `disable_tiered_with_twid`, subscription.

## Prepaid orders blocked: the prepaid freebie's product is in Draft (CHECKOUT-30862, Pokonut)

- Symptom: "One of the items in your cart is no longer available" on prepaid only; COD and PPCOD fine (they get no prepaid
  freebie). core-api logs `Product State not Active` (`verifyCart`), then `reloadGokwikCart` 2 items → 1.
- Loop: the next payment-methods load runs `addFreebieProduct` and puts the gift back, so retries fail too (a few passed;
  not explained). `getPrepaidFreeProduct` (`utility/prepaidDiscount.service.js`) checked stock, not status. Fix:
  api.getkwik.co#1696 (in releases/stable 16 Dec, not in main on 17 Dec: check it's released before calling a repeat new).
- Who drafted it: KwikCart makes a ₹0 copy of each side-cart gift (🎁 in the name, tag `kwikcart-freebie`) and drafts it in
  the same save that removes the gift (`kwikcart-be` `handleRemovedFreeGifts`), without checking checkout's config. PM-8543
  asks for a warning. Workaround: set the product active/unlisted, or use a product KwikCart didn't create.
- Trace: dashboard-be `discount-config-update` (freebie's product id), kwikcart `handler = 'updateConfig'` (the save).

## "Error in fetching cart details" above a cart value: the side-cart gift was deleted from Shopify (CHECKOUT-30851, Lorazzo)

- Symptom: checkout fails only above the free-gift threshold. core-api `getShopifyCart` logs `product.variants is not
  iterable`; `paymentMethods` gives 502 `Product not found`. item-service logs `Product not found` for the gift's id.
- Mechanism: item-service returns the missing product with `error` and no `variants`; `getMrpDiscount`
  (`services/product-service/product_service.js`) loops over `variants`. Fix: api.getkwik.co#1678 (Aditya Saxena; open on
  17 Dec). Partial: `checkTagsHelper` still refuses the product at payment methods, so the campaign needs a live gift.
- Prove it: gift lines in `cart.items` have `properties._gokwik_freebie`; kwikcart `handler = 'updateConfig'` logs show
  Shopify's `Product does not exist` and when the campaign was saved. Then compare carts and orders before and after that save.
- Closed as a merchant setup issue. Reply: cause, when it recovered, carts since with no error.
- Not explained: the same error hit 189 sessions across merchants, 14 to 17 Dec, mostly numeric merchant_id 256.

## Shopify cart coupon "not shown" on GoKwik checkout (CHECKOUT-30604, Boldfit)

- A code applied on the Shopify cart arrives as a `discount_code` allocation; `utility/cartReloadV2.js`
  `removeAutoCodeDiscountsFromCart` strips it into `custom_handlings.replaced_auto_code_discount`; `getCart.js`
  `formatCartResponse` puts it in `promo_code`; the FE re-applies it as a manual coupon ("<CODE> applied").
- Guest: works. Logged in: the re-apply runs full validation; a GoKwik **user-type** rule (`discountCalculator.js`
  `checkInternalCustomerValidations`) gives an ineligible customer `unsupported_user_type` and the code is removed.
  SigNoz `core-api-prod`, `additionalInfo.couponCode`, `additionalInfo.failureReason`.
- Reply: both cases and the fix (remove the user-type restriction if the code is for everyone); no question to the
  reporter. Repro: `tools/cartcode.js` guest and `--logged-in` (browser.md).

## Segment code refused for an eligible customer: `no-discount` product tag (CHECKOUT-31033, Aretto)

- Start from `additionalInfo.failureReason` by `additionalInfo.couponCode` (SigNoz, `checkOrderDiscount`), not the
  reporter's theory. `no_discount_tag` = everything in the cart carries the Shopify tag `no-discount`, so any code is
  refused; in a mixed cart only the tagged lines are left out. By design (`markNoDiscountItemsInCart`, core-api
  `wiki/discounts.md`).
- `shopify_constraint_user_ineligible` = the segment check failed, or Shopify has no customer for the address email
  (then no `customerSegmentMembership` call is logged). In the logged response (`fetchShop`) any `isMember: true` passes;
  don't map positions to segments, the true one moved between calls seconds apart.
- Find the reporter's own sessions: phone → `customer-lookup` `old_id` → prod `cart` by `merchant_id` + `customer_id`. They
  may be testing a sister code (the recording's session used JFM26CRMSP, not the ticket's JFM26CRMSR).
- Count tagged products from the storefront `products.json` (`tags`; shopify.md). Reply: customer is eligible, which
  products have the tag and how many, remove it in Shopify, which opens them to other codes too.

## Deactivated Shopify automatic discount still on orders (CHECKOUT-30904, US Polo)

- Not a GoKwik cache: automatic discounts come off the shopper's Shopify cart. Shopify stops allocating a deactivated
  discount to new carts but **existing carts keep the allocation**; GoKwik places the order with it, and cart
  verification V2 (`compareCartWithShopify`) reads that same Shopify cart, so it passes. createOrder re-validates
  discounts only when `!automatic_discount` (and that check is redis usage counts, not Shopify status).
- Proof: every post-cutoff cart's `line_level_discount_allocations[].discount_application.created_at` (lakehouse
  `core_cart.items`, or SigNoz `verifyToken:verifyTagsInItems`) is before the deactivation; the latest one gives
  Shopify's real cutoff. No `Cart Validation Failed` logs for the merchant = live carts still had it.
- Verdict: NOT_AN_ISSUE / external-dependency (SKILL.md › Go past L1); the merchant raises it with Shopify Support. An
  order-time "still active" check is an improvement, not a bug.

## Coupon list (`/v1/valid-offers`): empty with an automatic discount; `sortOrder` 0 (CHECKOUT-30659, Honasa)

- **Empty while an automatic discount is applied: by design.** `getValidOffers` (`services/discounts/validOffers/validOffers.js`)
  returns nothing when `checkIfManualDiscountIsApplicable` is false: for a DIY merchant, the applied automatic discount's
  title matches no `overwrite_automatic_discount` / `extra_automatic_discount` entry (clubs ALL/SPECIFIC). A Shopify-only
  automatic discount hides every coupon, and checkout shows "This code cannot be used with other discount codes". Fix on
  their side: create it on the GoKwik dashboard and allow combinations. Find the discount's title in the cart in their
  video/screenshot, then check `discount_details`.
- **`sortOrder` 0**: `discount_details.view_offer_details->sort_order`, set only by Customise UI → Coupons → Sort Coupons
  → Save (numbers every active coupon) and applied only when `custom_config.offers_fixed_positions` is true. Coupons not
  in the last sort sit at 0: "re-sort and save" closed it.
- Latent bug, not the cause: a visibility-page save (dashboard-backend `handleVisibilityPageUpdate`) drops `sort_order`
  to 0 too. Fix: dashboard-backend PR #1703 (still open 21 Dec).
- Honasa MIDs: Dr Sheth's `19g6hlnjz9lmk`, Staze `19g6ilnjy8qs5`, Mamaearth `3qnl4ximmh2fvvh`, Dr Facts `19bdenecnkq4`.

## Manual free gift picked before login missing from the order (CHECKOUT-30750, House of Kiyaara)

Selection ("manual") gifts are sent to the cart by `POST /v1/user/selection-gifts`. The core-api controller logs
`selectionGifts` "Cart selection gifts updated" (addCount) on every success, so a session without it = the frontend never
sent the gift. A gift picked while logged out stays on the page only (gokwik.pdp `AutomaticGiftSheet.svelte` handleDone);
`AutomaticGiftHeader.svelte` sends it after login only if `store_selectedGifts.giftApiCalled` is false, and any earlier
`MerchantAPI.updateCart` had set it true. The banner still read "Free gift added!" (it checks only "gift selected +
logged in"). Auto gifts and gifts picked after login were fine. Fix: gokwik.pdp#880 (in main), `giftApiCalled` false on a
logged-out pick. Not covered by #880: if the banner is already mounted at login, nothing re-runs the sync (unpushed local
branch `fix/CHECKOUT-30750-prelogin-free-gift` also synced on login). Order → session: queries.md › SigNoz.

## Unlock-coupon picker charges for a free gift of the same variant (CHECKOUT-30638)

The picker (gokwik.pdp `CouponFailureBottomSheet` and `EditCartBottomSheet`) sends `{key: variant_id, quantity}` to the
parent `updateCartItems` → `/cart/update.js`, an *absolute* quantity per variant, once all stages are filled. It summed
every cart line of that variant, gift lines included. GoKwik's gift lines (prepaid freebie, auto gift, GWP/BxGy) exist only
in GoKwik's cart, not Shopify's, so gift + 1 picked became 2 paid units. Fix (pdp#867, merged to stable 18 Dec): count
`freeQuantities ? freeQuantities.originalQuantity : quantity` (`utils/storeCartQuantity.ts`). Same variant in the buy and
get stages gives duplicate `updates` keys (last wins): a separate quirk. Dev repro: a gift rule + a BxGy code whose buy
list has the gift variant, with a different "get" product; a prepaid-only gift drops at COD by design. The prod variant
("Failed to update the cart", nothing added) wasn't traced.

## "Cannot update the code of a bulk discount" on the dashboard (CHECKOUT-30701, Rasayanam)

- The toast text is Shopify's `discountCodeBasicUpdate` userError passed through core; dashboard-backend always sends
  `code` from the title on save (`src/checkout-api/services/diy_discount.go:738-740`).
- Cause: the code is one of many in one Shopify discount (GAUTAM15 = 1 of 1,758 codes in GoAffPro's "GOAFFPRO"); Shopify
  won't edit one code of a multi-code discount. Check `codeDiscountNodeByCode` → `codesCount`, and several
  `discount_details` rows sharing the `shopify_discount_id`. Related: CHECKOUT-25914 (Vilvah).
- Reply: what the code is on Shopify, why the save fails, edit it in GoAffPro / Shopify admin or make it its own GoKwik
  discount. SR Complete / Information Added.

## "Limit one use per customer" code reused after 60 days (CHECKOUT-30662, Xtovia; Buna the same)

- GoKwik creates orders via `orderCreate`, so it enforces once-per-customer itself: `services/discounts/utility/utils.js`
  `oncePerCustomerCheck` searches Shopify `orders(query:"discount_code:X AND customer_id:Y AND created_at:>=<discount
  createdAt>")`. Without `read_all_orders` Shopify returns only 60 days (shopify.md), so an older use is invisible and the
  code passes. A bug, not by design. Chain: `checkShopifyCustomerValidation` → `getEffectiveEmailForShopify` →
  `getCustomerInfoShopify` (fail-open) → `validateUsageCount` → `oncePerCustomerCheck` (discountCalculator.js ~1825–1995).
- Proof: `codeDiscountNodeByCode` (`appliesOncePerCustomer`, `createdAt`); `numberOfOrders` higher than what
  `customer.orders` returns; the oldest readable order exactly 60 days back.
- Fix options: request `read_all_orders` (Shopify approval, then each merchant re-accepts), or fall back to our own orders
  by merchant + customer + code since the discount's creation (small, covers every GoKwik order). The assignee took the
  scope request and made it a Task.

# Abandoned cart and webhooks

## Abandoned-cart (ABC) webhooks

- Pre-shipping carts (no `aid`, `push_all_abc_data` off) go only to the kwikchat provider. `push_all_abc_data` is a
  `merchant_config` column, not a `custom_config` key.
- `merchant_cred.abc_webhooks` (queries.md › Prod core DB) is an array of `{url, provider}`. Show only hosts,
  never full URLs or headers.
- `webhook/abc_webhook_trigger.js` sends to every active webhook in one loop; any failure logs `abcTrigger:err` and throws
  before the flags update. So `custom_webhook_sent=true` plus a "Webhook Sent." log means **every** custom URL returned
  2xx. A failed send's `abcTrigger:err` log carries the partner's reply in `errorDetails.responseStatus` /
  `responseData` (e.g. LimeChat 400 "Invalid Authorization token"; 30852); successes log no status code.
- The payload deletes `cart.id`, `merchant_id` and `customer_id`. Its identifier is `request_id`, so a partner that
  searches by our cart ID finds nothing (one8 → DevRev "no runs", 30535). Map ID → `request_id`,
  phone → `customer.phone`, line items → `items[].title`.
- **Delivery questions** ("was it sent to our second webhook, when, what status"; 30576, reopened twice): lakehouse
  `core_cart` (`abc_flow_flags`, `drop_stage`, `aid`); SigNoz `message = 'ABC-Event: WEBHOOK'` "Webhook Sent." by
  `contextId` for times; zero `methodName = 'abcTrigger'` logs for the MID (check the filter returns rows for others);
  `audit_prod_audits` for webhook-list changes.
- **"Only test events reach our new webhook"** (30890, PHD/Limechat): audit history first (the URL was added and removed
  within minutes on 8 Dec, kept only from 10 Dec 11:19 IST). Then count prod `cart` rows with `custom_webhook_sent='true'`
  per day/hour since that save (filter `is_abandoned = true` to hit the partial index
  `idx_merchant_id_created_at_abandoned_only`, or 7 days times out). Reply: the save time, the count and 5 recent cart
  `request_id`s (they're in the payload) so the partner can match.
- **"Send test gives 500 but Postman works"** (30852, Nexxus/LimeChat): dashboard-backend `TestABCWebhook`
  (services/config.go) posts `BuildSampleABCCart`, the same shape as live delivery, with the form's headers and saves
  nothing. A 500 is the partner's own reply to our payload (Postman used their simpler body); compare the saved
  header names in `merchant_cred` with the form, then group the MID's `abcTrigger:err` by `message` in 15m buckets to
  see when a re-save changed the partner's answer. Reply: per store, what the partner returned and since when.
- Count every `is_abandoned` cart, every stage: the dashboard also has "payment failed", "Login Page", "Address Page"
  (our 28 Nov comment counted three stages, 40 carts; the full count was 52). Login Page carts have no customer and get
  nothing (`abcTrigger` throws "no customer info associated with cart"); a "Login OTP Page" cart can still have sends.
- **"Drop in ABC data"** (30751, Tagda Raho): add the 14-day `webhook_triggered` trend by creation day, and reconcile per
  cart. SigNoz counts by send day differ slightly from creation-day counts.
- Attach a CSV of every cart in the window (cart id, request_id, stage, value, sent per webhook, IST time, result); don't
  ask them for the list. Reply: one numbered line per question, then "no drop on our side" with the daily range.
- **"Comments vanish after refresh"** on the abandoned-cart page (31021, Satopradhan): saved, just late. For carts
  older than 2 h the list and details read the lakehouse copy (dashboard-backend `CART_COREDB_LOOKBACK_HOURS = -2`,
  deliberate since Jul 2026), and `abcDetails.tsx` re-reads it right after Submit. Prove it per cart: core-db
  `cart.comment` vs lakehouse `core_cart` `__pull_time`, and the dashboard details API from a logged-in tab. Size the
  lag over **every** cart the merchant commented in the window, not a sample: ours said "up to 40 min" from 19 carts;
  the assignee's 116-cart sweep gave 30–92 min, which also answered "missing after 1–2 days". Page is Dashboard's (MER);
  showing comments at once (merge `comment` from core-db by cart id) is their change. Closed Not an Issue.
- **Shopify ABC vs ABC webhooks** (30665): since 19 Nov 2026 (checkout-dashboard-ui f9fbb327, `getBlocker` in
  `reMarkingTools.tsx`) the dashboard won't turn on "Send Abandoned Checkouts to Shopify" while `abc_webhooks` is
  non-empty, and vice versa; the merchant deletes the webhook first (no off flag: turning it off deletes URLs and headers).
  Frontend-only: core's `abcEventScheduler.js` sends to both when both are on. 8 Oct–19 Nov (PR #288), turning on a
  re-marketing pixel switched Shopify ABC off instead. "When did it change": `git log -S` on that file in releases/stable.

## "Unable to add GK checkout webhook" from the KwikEngage panel (CHECKOUT-30605, Satyam Kraft)

- The form: checkout-dashboard-ui `src/library/components/integrations/formRender.tsx` (`abc_webhooks`,
  `abc_webhook_config`), saved into `merchant_cred` via core's shopifyApps `updateMerchantCreds`.
- dashboard-be `/v3/api/custom-merchants/:merchantId/config` → 400 `MerchantNotFoundException` (1107) "merchant not found
  in config … for platform : custom", with auth-prod `getMerchantConfigByMId` "Merchant Data Not Found": no custom-platform
  (GKP) config for the MID → GKP board, even though the store was Shopify.
- Fastest check: SigNoz ERROR logs with the MID as search text, ±30 min around the ticket's creation.

# Orders, refunds and Shopify sync

## "GoKwik marks the order Refunded on Shopify too early" (CHECKOUT-30651, 5feet11)

- **GoKwik never creates a refund on Shopify.** No `refundCreate` / `refunds.json` in api.getkwik.co, gokwik-payments or
  dashboard-backend; the dashboard refund (`controllers/refundController.js`) calls payments `initiateRefund`, and
  payments' `callMerchantWebhook` skips Shopify merchants.
- Direction: `merchant_config.shopify_refund` on → a Shopify refund (refunds/create webhook, `refundWebhook.js`) triggers
  our PG refund; off + `merchant_refunds_enabled` → refunds start on the GoKwik dashboard.
- We write tag `Refund_initiated`, then `Refund_initiated`+`Refund_credited` and note attributes `Refund RRN` / `Refund
  ARN` on gateway success (`ms-interfacing/in-bound-calls/controllers.js` postRefundProcessing): the signal a returns app
  can key on. GoKwik orders use a manual gateway, so a Shopify-admin refund is SUCCESS instantly.
- Proof in ~3 calls: config flags → `payments_refunds` `source` breakdown → one order's events (`appTitle` "Shopify Web"
  seconds before our refund).
- Reply (3 sentences): we don't send "Refunded"; their team refunds in Shopify Admin first; refund after `Refund_credited`
  or have Return Prime use the tag.

## "Order auto-cancelled by GoKwik" (CHECKOUT-30661, Deyga Organics)

- GoKwik cancels only via `schedulePostOrderProcess({ type: CANCEL_ORDER })` with a `cancellationReason`:
  `store_credits_debit_failure` (createOrder.rewards.js `deductStoreCredits`), `loyalty_points_failure` (loyalty.js), the
  test discount code, blacklisted phone. `handleCancel` "post-order cancel: success" carries the reason and `moid`.
- Deyga: Shopify store-credit order; `storeCreditAccountDebit` returned "Access denied… `write_store_credit_account_transactions`".
  Cancelling is by design so the credit isn't given away; native Shopify checkout debits credit itself. Fix: the merchant
  grants that scope to the GoKwik app. The app's scopes aren't in any repo.

## Auto-cancel never runs for REST-created orders (CHECKOUT-30831, Bluetyga)

- REST `orderCreate` returns `order.id` as a number; GraphQL gives a string (`createOrder.helper.js` removePrefix).
  The gift-card-failure (`shopifyHelper.js` ~315) and partial-paid (~139) paths schedule `orderCancellation` with
  it, and `cancelHandler.js` `getOrder({moid})` on varchar `moid` fails "character varying = bigint" (24 retries,
  then dropped). Fix: stringify in `schedulePostOrderProcess` (PR #1679, still open 21 Dec).
- SigNoz: `methodName = 'processPostOrder'` + that message, group by `additionalInfo.order_id`. Since at least 25 Nov.
- Bluetyga's trigger: `giftCardDebit` denied, app missing `write_gift_card_transactions`; card value never debited
  (`additionalInfo.name = 'giftCardAdjustment:failed'`, `giftCardAmount`). After the fix their gift-card orders
  auto-cancel and refund until the scope is granted.
- Before suggesting "cancel them manually", check Shopify status: Bluetyga fulfils within minutes (18 of 20 shipped).

## Paid orders auto-refunded: Shopify 401 "Invalid API key or access token" (CHECKOUT-30721, Olyn)

- One merchant's checkout Shopify token is dead: every paid order refunds with `platform_reject_access_denied`
  (`createOrder.shopifyRetry.js` → `autoRefund:platform_reject_detail`); 401s aren't retried and hit discount/tag calls too.
- **Same dead token, different symptom** (CHECKOUT-30897, raagaprofessional): with tax override on, the shopper sees
  "Cannot read properties of undefined (reading 'taxLine')". `createOverrideTaxLine` → `fetchCollectionsOfProduct` 401s
  first; `createTaxLine` (utility/taxHelper.js) swallows it and returns undefined, and createOrder.js reads `.taxLine`.
  So any odd order-creation error: check `merchantShortName` + `body CONTAINS 'status code 401'` grouped by `methodName`
  first. COD fails at once; prepaid retries in notifyCallback every 5 min, then auto-refunds (~2 h).
- **Third symptom** (CHECKOUT-30956, Kikvi; Ellora's `[Ellora] Item Service 401`): item-service keeps a stale price, so
  `productPriceCheckWithRetry` (cartVerificationV2.js:561) refuses every order "Product Price Changed" (log `variant.price`
  vs the store's `/products/<handle>.js`). Several GoKwik apps in item-service's `ms_rejected` at once = apps removed, not
  one token rotated: check Freshdesk ("account inactive / dues") and #bizdev; a lapsed account's button can stay in the
  theme, and the fix is the AM's. Other merchants "tracked on" EL's ticket (Oagh India): answer or ticket each one.
- **Which token**: merchant-service's shopify row for `product=checkout` (`private_access_token`; wiki
  `concepts/product-scoped-shopify-credentials`), written only by the app install callback (`controllers/v1/pdp/custom-app`
  `shopifyCallback`). kwikpass-be's hourly "Successfully refreshed Shopify token" is the **KwikPass** app's token: says
  nothing about checkout's. `ABC-Event: WEBHOOK` is our outbound event; `Refund webhook received` is inbound.
- **Answer "when did it break / what changed" in the first reply** (the user had to ask). Last prod `orders` row with a real
  `moid` (not `tmp_`) = last working order; plus the first 401 in SigNoz. Likely causes in reply words: the app was
  uninstalled, or its token was revoked/regenerated and never reached us; the merchant's Settings → Apps confirms. Fix:
  reconnect the GoKwik checkout app, place one test order.
- Not recoverable: SigNoz ~33 days, no token history in merchant-service, `merchant_platform_details` holds only status,
  kwik-shopify `decrypt-failed`. Give the window ("between 29 Oct and 18 Nov"), not a guessed event.

## "Private Access Token not populated" after a custom app install (CHECKOUT-30742, FeedMe Good)

- `routes/custom-app.js` `/shopify/app/auth` and `/app/callback` pass `customAppHmacVerification`
  (`middleware/authentication.js`), checking Shopify's hmac against the **saved** Private App Secret; only
  `shopifyCallback` creates the token.
- SigNoz: `merchantId = '<mid>' AND fileName = 'custom-app/index'` ("Shopify auth called for <shop>"), then `methodName =
  'customAppHmacVerification' AND body CONTAINS '<shop>'`. "Not verified from shopify" = the installed app isn't the saved
  one: compare the logged `id_token`'s `aud` with the dashboard's Private App ID. ERR_HTTP_HEADERS_SENT after it is a side effect.
- payment-aux "get merchant details" log shows the checkout row's keys; no `access_token` = never written. Not
  MER-11585/11734 (a portal save wiping creds).
- Impact: Shopify 401 auto-refunds (case above); count `createShopifyOrder:Error` distinct `contextId`.
- Fix (config): save the installed app's Client ID/Secret on the dashboard (or share the saved app's link), then the
  merchant opens the app once more. The failing route is checkout core-api, so it's ours to answer ("custom checkout
  owns this section" didn't hold). Closed Not an Issue; reply: what was rejected and why, the fix, the refund count.

## Shopify Bundles: no `lineItemGroup` on GoKwik orders (CHECKOUT-30745, Bthere)

- Not supported, not fixable here. `processBundleSubItems` (utility/helpers.js) expands a native bundle into components
  stamped `_shopifyBundleVariant`; Admin `orderCreate`'s `OrderCreateLineItemInput` has no group field (Shopify fills it
  only for its own checkout). Draft orders might keep it: unverified, and a product change.
- Check: kwik-shopify `lineItems { customAttributes { key value } lineItemGroup { id } }`.
- Reply: "This isn't supported", the reason, the workaround (group by `_shopifyBundleVariant`) with the sample's value.

## Shopify Bundles: extra ₹0 bundle line on the GoKwik order status page (CHECKOUT-30962, Jahn Beauty)

- Bug, fixed (#1740 stable, #1741/#1742 main, Dec 17). core-api `elloraOrderService` `applyElloraCartFields` copied the
  cart's bundle line (`metadata.is_bundle_product`) into the Ellora order; `applyAddLineItem` then appended its products
  (different variants), so Ellora held bundle + components while Postgres and Shopify held only the components. The TY
  page reads Ellora (addons `ellora-to-core.adapter.ts`, 1:1). Fix: skip `is_bundle_product` lines; old orders not backfilled.
- Check: Ellora `items_count` (lakehouse `order_production_orders`, filter `created_at` with `TIMESTAMP '…'` literals)
  vs Postgres line count. Bundle orders in Postgres: `line_items.additional->>'line_key' like '%#1'`. Jahn: 43 of 43 +1.
- Before building or proposing a fix: `gh pr list -S <KEY> --state all`. Another session had already raised the PR.

## Transaction report "Platform order number" = NA (CHECKOUT-30812, 4–9 Dec; dup 30822)
- The column reads payments `transactions.udf1`. It starts as `NA` and gets the Shopify order name from
  `POST /v1/transaction-udfs/update`. core-api (`ms-interfacing/utils.js` updateUDFs) puts the **full URL**
  `${PAYMENT_SERVICE_URL}/v1/transaction-udfs/update` into an SQS message. The Lambda `transaction_udf_update`
  (outside the cluster) calls that URL as is, swallows errors and returns success, so nothing can be redriven.
- 4 Dec ~21:45 IST: PAYMENT_SERVICE_URL became `payments.prod.svc.cluster.local`, so every Checkout 1.0 prepaid
  order kept udf1 = NA until 9 Dec 12:30 IST. Payment offers and PayU/Snapmint order ids were affected too.
- Signal: payments logs `body CONTAINS 'transaction-udfs'` run at ~35–40k/h normally (~2k/h while broken). One
  order: payments logs for its `KWIK…MP` paymentId show `udfUpdates` and `Starting post UDF update actions`.
- Backfill: checkoutscripts#41 (one-off ECS task `gkwk-prod-ncde-checkout-core-scripts`, 10/s). Progress shows in
  SigNoz `body CONTAINS 'window done'`; START/END come from its `LIVE:` line.
- Any future core-api env change to a cluster-local URL: check every place the URL is *handed to* something
  outside the cluster (queue messages, callbacks), not just the direct calls.

## Payment-page drop-off data request (CHECKOUT-30899, The Bijou Box)

- One numbered line per ask, from three sources over 7 IST days: FE events (funnel by `name`; COD exposure from
  `payment_method_list`; choice from `payment_method_selected.method_name` = upi/cod/ppcod/cards/wallet/netbanking),
  lakehouse `core_orders` (orders per method; `price_breakup.prepaidDiscount`) and `payments_transactions` (UPI
  `status`: `initiated` = never approved in the app, `failed` + `status_description` = bank decline).
- PPCOD there isn't in `payment_methods` (no `ppcod_upi`): the RTO plugin's `kwik_ai.ppcod_upi` turns it on per shopper
  (`rto-utils.js`, `payment-utils.js`). Split PPCOD out before counting UPI (queries.md › kwik-db datasources): here the
  upfront amount was ₹79 = the COD fee, with `shipping.codCharges` in `price_breakup`.
- Prepaid discount = 10% of the subtotal after coupons, capped; not on COD/PPCOD. The method list shows it as
  `discount` below `actualPrice` (COD = +fee). Leave 100%-off test codes out of the counts. Attach an aggregate CSV.

## COD prompt "pay online" goes back to the payment list instead of UPI (CHECKOUT-30821, Mom's Made)

- KwikFlows sends `codConfirmationPromptConfigs.navigateTo: 'upi'`; core passes it through. pdp `CodConfirmationBox.svelte`
  `backToPaymentOption` calls `upiPayment()`, which returns early when `isAccordion` (`PaymentOptions.service.ts`
  `if (isAccordion) return;`). Accordion = `generalConfig.page_style` vanilla + `accordion_page_ui` experiment, or
  accordion directly; it comes from the payment-methods response, not `merchant_config.payments_config`.
- Works on the classic layout, so the RTO team's "works on prod" test doesn't clear it. Check the layout first
  (chevron rows on the payment page = accordion). Fix: open the row via `store_selectPaymentMethodForAccordion`
  (pdp #886, in main). navigateTo also falls back to 'payment' when `payment_methods.upi.method` is off.

## Order details: header says COD, Payment tab shows UPI (CHECKOUT-30673, QA in UAT)

- A C2P (COD-to-prepaid) conversion. The header is the order's `payment_method` (`order-details/index.tsx`); the Payment
  tab lists its transactions, including the C2P UPI payment. On success `createShopUpiOrder` (core `order.service.ts`)
  creates a **new** prepaid order (`old_order_number` → `order_number`), then `/v1/transactions/update/c2p` sets
  `c2pStatus=converted`. The replaced COD order shows "C2P Order: true" (30643).
- SigNoz `body CONTAINS '<KWIKP… payment id>'` returns the whole chain. Not an Issue. Reply: both sections are correct → what the COD
  order is → where the payment went.

## Duplicate createOrder (known, not ticketed)

`createOrder.js` returns 401 on a duplicate (`resConfig.js`); pdp shows the error and closes checkout. The FE has no
in-flight guard (`PSPOrderButtons.svelte`, `PaymentUPI.svelte`, `UpiQrCode.svelte`), so double clicks cause unpaid
sessions. The user said skip for now.

# Shipping and tax

## Shopify delivery profiles: shipping ignores GoKwik rules and upsell items (CHECKOUT-30636, 30753)

- `custom_config.shopify_delivery_profiles_enabled = true` ⇒ `getShopifyShippingOptions` (`services/shipping.service.js`)
  reads rates from the Shopify storefront cart and skips the dashboard's shipping rules (`addShipping` logs
  `is_shopify_delivery_profile: true`). Check this first on any "shipping rule not applying" ticket.
- Known gap: the cart upsell (`cartUpsell.js` addUpsellProducts) never calls `updateStorefrontCartLines`, so a cart pushed
  past a free-shipping threshold by the upsell keeps Shopify's lower-cart rate (marrake ₹1,348 still ₹50). Fix: sync
  upsell lines; workaround: turn off Shopify shipping profiles.
- Divika (30753): ₹0 shipping on a ₹799 order because Shopify returned its ₹0 rate handle, which appears only on carts
  ≥ ₹1,001 (rate handles are stable per tier: group `addShipping` logs by handle to map tiers). The Shopify cart at fetch
  time isn't recoverable; no subtotal check between the carts exists (a `cost.subtotalAmount` guard was suggested). Closed
  Done: "Shopify returned 0, GoKwik applied it" (third-party value passed on = NOT_AN_ISSUE / external-dependency).

## Domain-aggregator (dynamic API) shipping: option or EDD missing (CHECKOUT-31024, Nicobar)

- Gate: `custom_config.MERCHANTS_ENABLED_FOR_DOMAIN_AGG_SHIPPING === true` (`shipping.service.js` isAggregatorShippingMerchant)
  ⇒ options come from domain-aggregator → shipping-service (merchant API via `customDynamicShippingMethodHandler`).
  Logs: core-api `domainAggregator:shipping:list_response` (the options with `delivery_estimate.date`), shipping-service
  `Provider shipping options matched to dashboard methods` (`matched` names).
- **Option vanished** → check `audit_prod_audits` for the flag first. A dashboard save from a stale tab sends the whole
  `custom_config` and the backend writes the column whole (`merchant_config_write.go`), so the flag silently goes null
  (Nicobar 17 Dec 11:31 IST; the same save flipped `shopify_delivery_profiles_enabled` on, and `addShipping` then carried
  a 32-hex Shopify rate handle as `shippingId`). Gap = no aggregator logs at all.
- **Same-day EDD blank**: `toCoreShippingMethod` dropped a date equal to today; fixed by api.getkwik.co #1736 (Parth).
- kwik-apis `shipping-methods` lists the older dashboard methods, not the v2 ones the aggregator matches: don't read a
  missing name there as "not configured"; use the shipping-service `matched` log.

## Tax differs between Shopify native and GoKwik checkout (CHECKOUT-30674, Kriva Publications)

- Reconcile first: the gap was 18% GST on shipping.
- GoKwik tax (`utility/taxHelper.js`, `createTaxLine` → `createOverrideTaxLine` with `tax_override_enable`) **always taxes
  shipping + COD charges** at the state rate unless `tax_override_config` has a `type_of_override: "Shipping"` row for
  that state; Shopify's "charge tax on shipping" is never read (`shop { taxShipping }` isn't allowlisted; infer it from the
  native screenshot).
- Config: `select tax_override_enable, tax_override_config, tax_inclusion, separate_shipping_tax_calculation from
  merchant_config where id='<MID>'`.
- Fix (merchant/AM, no code): Settings → Tax Settings → Tax Override Settings, "Tax Override For?" = Shipping, 0%, All
  States + All UTs, mirroring their product rows. SR Complete / Information Added.

# Thank-you page

## "Shoppers land on Shopify order status, not our TY page", Chrome only (CHECKOUT-30869, Astrotalk)

- Cause: Chrome's "Did you mean <store>?" lookalike interstitial. The TY host `${slug}.addons.gokwik.co` embeds the store
  domain when the slug is `<name>-<tld>` (`astrotalk-store` ≈ astrotalk.store); Chrome shows it only to shoppers who
  visit the store often, so it looks intermittent. In-app browsers and Safari are unaffected.
- Fix (config): addons-db `merchant_config.slug` → a slug without the TLD token (PATCH addons `/dashboard/merchant-config`).
  Old links keep working. The dashboard Order Confirmation Save re-derives the slug from merchant short_name
  (checkout-dashboard-ui `orderConfirmation/index.tsx` ~:265), so change short_name too or it reverts.
- TY logo goes to a dead/old domain: logo href = `merchant_config.shopify_domain` (gk-thank-you-page `Header.svelte:14`);
  update that field.

## TY page "loads while config OFF / never loads while ON" (CHECKOUT-30657)

- `checkout_addons_service.thankyou_page.enabled` is read only at order time: `createOrder.js`
  `addGokwikOrderConfirmationUrl` (~:3077) mints the link (`orders.additional.gokwik_order_confirmation_url` + note
  attribute `gk_order_confirmation_url`) only when on. The addons `GET /thank-you` render never checks it, and
  `gk_thankyou_page_loaded` fires on every mount. OS orders use `os_thankyoupage_enabled`.
- So loads with it OFF = old links or orders from while it was ON; none with it ON = orders from before. Flag on + failure
  logs 'Error creating custom thankyou page URL'.
- Check the order's saved link (`additional::jsonb ? 'gokwik_order_confirmation_url'` by `moid`) and the current flag.
- Report times in a product table may have IST added twice: check one sample against logs.

## TY page "order cancelled but page shows confirmed" (CHECKOUT-30683, AdilQadri)

- The cancelled hero renders when `gk-thank-you-page` `src/lib/utils/helper.ts` `isOrderCancelled`: `cancellation.is_cancelled`,
  else `m_order_status` contains "cancel", else `order_status == cancelled`. Addons `cancellation.util.ts` builds it from
  `orders.additional.cancellation` (TY-page cancel) or m_order_status (Shopify orders/updated webhook).
- 3 calls: core row by `order_name` + numeric `merchant_id`; kwik-shopify `order(id:…)` `cancelledAt` + `events`; SigNoz
  `body CONTAINS '<moid>'` by container+message. A cancel done only in Unicommerce or with the courier never reaches
  Shopify, so the page can't show it. Closed Not an Issue (4 sentences).

## Thank-you / OC page Edit Address (CHECKOUT-30619)

- Form `gk-thank-you-page` `src/layout/body/oc-actions/EditAddressModal.svelte`; DTO checkout-addons-service
  `src/thank-you-page/oc-actions/dto/edit-address.dto.ts`; core `services/editOrder.js` → `services/shopify/api.js`
  `updateOrder` (shippingAddress only).
- Alt phone needs `ocConfig.edit_cancel.alt_phone.enabled`; delivery instructions / building access need
  `delivery_preferences.enabled.*`: "missing" reports are usually the merchant setting.
- Email and Save Address As aren't supported (task with Preetam, 2 Dec). Billing can't be edited on Shopify after the order.

## NPS survey export: order_id isn't a Shopify order (CHECKOUT-30718, Deconstruct)

- The CSV's `order_id` is core `orders.id` (9 digits), not KWIK `order_number` or the Shopify order; dashboard search can't
  find it. Map it with prod `orders where id in (...)` → `order_number`, `moid`, `order_name`.
- Why: `survey-response.controller.ts` stores `tokenData.moid || tokenData.gokwik_order_id`, and the TY link is built
  before the Shopify order exists, so `moid` is never there (documented in `thank-you-page.controller.ts`,
  `oc-actions.service.ts`). Product owns it (PM-8436); meanwhile we can share internal id → order name.

# Payments and notifications

## UPI app tiles missing on mobile, fine on desktop (Clarity Labs FIRE; Bonkers before)

- From a WhatsApp (KwikEngage) or Instagram link, checkout opens in the in-app browser. With the **webview fallback
  flow** on, gokwik.pdp hides GPay/PhonePe/… tiles (`getShouldUseWebviewFallbackFlow` in PaymentOptions.service.ts →
  `PSPOrderButtons.svelte`); only "All UPI apps"/VPA remain, or nothing, per `upiIntentFallbackExperiment`.
- The flag is payments config `redirection_controls.webview_flows.fallback_flow` (core `configs.js`
  `getRedirectionControls`), not `merchant_config.payments_config.webviewConfig`. `market_sources` can limit it.
- Ask "only from WhatsApp/Instagram links?" first. Fix: payments turns `fallback_flow` off for the merchant (~10 min).

## UPI retry stuck on iPhone Safari after cancelling the app prompt (CHECKOUT-30653, Andamen)

- After Cancel on "Open in GPay?", the next tap hangs on "Payment in process", then "address is invalid", then "Max
  transaction attempt retries exceeded" (3 per order). Safari won't open a UPI app again until reload: Safari's behaviour.
  The backend kept issuing links (232 UPI successes in the sale; 8 sessions hit the cap).
- A fallback exists (`PaymentUPI.svelte` `logFocusEvents` ~L687 → `FailedToOpenUpi.svelte`) when `document.hasFocus()` is
  still true after `upiIntentRedirectionWaitTime`; why it didn't show on Safari needs an iPhone repro, so no PR basis.
- Closed as a platform limit (writing skill › Promise nothing untracked).

## WhatsApp payment link not received from Create Cart (CHECKOUT-30725, Bla Bli Blu)

Dashboard → Abandoned Cart → Create Cart (`store_source = 'shopify_agent'`, `payment_method = 'payment-link'`). Chain:
1. core `createOrder.js` payment_link → `generateMultiPaymentOptionsLink` → Payments `POST /v1/payment-link` with
   `notify.whatsapp` (payments logs `body CONTAINS '<KWIKLINK… transaction_id>'` → its `contextId`).
2. Payments `sendWhatsappMessage` → Kafka `prod.notification.whatsapp.notify.p0`, template `PAYMENT_LINK_WHATSAPP_V1`,
   `request_id` = our `order_number`.
3. Ellora `notif-whtsap` → RouteMobile, then `webhook-proc` `NOTIFICATION_ANALYTICS` with `additionalInfo.status` /
   `sub_status` / `provider` (`body CONTAINS '<order_number>' AND k8s.container.name != 'payments'`).
- 4 Dec: every RouteMobile send failed since ~21:30 IST 2 Dec, 40+ merchants (no HTTP response; `routemobile.service.ts`
  crashes on `error.response.message`). Owner Ellora (EL-14025). Workaround: copy the link from the Create Cart popup.
- Payment-link orders stay `pending` until paid: a count of them is links sent, not lost orders.

# Login, address and cart

## "The cart does not belong to the customer" at login (CHECKOUT-30664, The Colony)

- `createCart` refuses a stored cart whose `customer_id` differs from the one logging in (`cartqueries/pii.js:531`, an
  intended guard). The shopper logged in with a second number on a checkout bound to the first (saved SSO, or **Logout**).
- Retries fail because pdp Logout (`PhoneNumberStrip.svelte`) kept the request_id, and `/v1/user/request` reuses a
  logged-in customer's latest abandoned cart (`request.js:165-194`, Redis `recent_cart:<customer>_<merchant>`).
  `restartCheckoutFresh` (Login.service.ts) ran only on the prefilled-phone path. Fix: gokwik.pdp#851.
- SigNoz: the request_id across services in 30 min windows; refused verifyToken/validateUser attempts carry the second
  `additionalInfo.customer_id`. Compare ids; never decode phones.
- Workaround: log in with the first number, or a new browser/incognito. Common (45 merchants in one hour), so one shopper isn't an incident.

## KwikAds "My Performance" shows no attributed orders: `ma_id` never saved (CHECKOUT-30839 → KA-1244, Misbah Fragrance)

- Chain: Meta ad link `utm_kwik=<ad id>` → **KwikPass** storefront plugin (`pdp.gokwik.co/kwikpass/plugin/build/kp-merchant-v2.js`)
  writes `sessionStorage.ma_id` if absent → checkout (pdp `Merchant.svelte:660`, live `gokwik.js`) reads it (base64) →
  `orders.ma_id` / `cart.ma_id`. Checkout never reads `utm_kwik` itself; no checkout script writes `ma_id`.
- No KwikPass on the storefront ⇒ 0 orders with `ma_id`, though `utm_source/campaign/content` still arrive. Our config
  (`kwikpass_merchant`, `kp_login`) can look identical to working stores: it's the theme (KwikPass app snippet/embed gone).
- Prove it in 3 checks: Chrome on `<store>/?utm_kwik=<test>` → which `gokwik` resources load + `!!sessionStorage.ma_id`
  (compare a working store); lakehouse `core_orders` `count(ma_id)` hourly for the cutoff; the same count across all
  merchants that day (flat ⇒ not a release). Misbah: 59–72% of orders until 11 Jun 2026 16:30 IST, then 0.
- **KwikAds owns these tickets** (KA board, jira.md › Other boards). Fix = KwikPass back in the live theme; past orders
  can't be backfilled.

## KwikPass email toggle ("Multiple Account Creation with KwikPass")

- `merchant_config.custom_config.kp_email_update_config`; **missing = ON**: email read-only and set to the KwikPass email
  (`editEmailAddress` overwrites the address email).
- The dashboard's `initialValues` default sits at the wrong path, so a missing value **shows OFF** while checkout acts ON.

## Skip OTP timer (CHECKOUT-30606, FiloHevis)

- 30 s countdown hardcoded for every merchant (`gokwik.pdp` `ResendOtp.svelte` `<CountdownTimer recievedDuration={30} />`),
  also controlling Resend OTP. The dashboard "Skip Otp Flow" (`custom_config.guest_login_enabled`) is on/off only.
- Exception: the global OTP-health flag (`issues_in_otp_verification`, Redis `otp:health:issues_flag`) shows Skip OTP at
  once during delivery issues; not per merchant. Timer changes go to PM (jira.md).

## "Checkout accepts an address whose pincode doesn't match" (CHECKOUT-30678, Banana Club)

By design: close the SR Complete.
- City/state come from the pincode lookup (`AddressInputs.svelte` `afterUpdate`); street text only gets length, gibberish
  and link checks. uni-customer `src/external/rto/constants.go` leaves `is_address_pin_different` out of the reject set.
- The mismatch flag surfaces only in core `rto-utils.js` `blockOrRemoveCODPostRTO`, needing `address_score_check` +
  `address_score_threshhold`, COD/PPCOD only: 0 of 110,025 merchants had it on (2 Dec).
- Reply: what checkout validates, that the street isn't compared, that blocking isn't available (feature request).
  Different from "pincode marked invalid" tickets (27135/27613: the pincode master).

## "Inventory error" that is really the cart-refreshed popup (CHECKOUT-30622, GlamZei)

- `cartVerificationV2.compareCartWithShopify` logs `Cart Validation Failed` with `unMatchedKeys.total_weight`: Shopify
  rounds line grams (0.5 → 1), so 3 × 0.5 g is 3 vs the storefront's 1.5. The shopper sees "Heads up! Your cart has been
  refreshed." GoKwik bug, fixed in api.getkwik.co #1608.
- Find it: phone → prod `orders.billing_phone` → `customer_id` → `cart.request_id`s → logs by `contextId` grouped by
  message; `validation_failure_msg` is the popup text.
- Not it: "An item in your cart is not available in the selected variant" = Shopify "variant cannot be a variant with
  components" (bundles). The real OOS path is `reloadCartForOutOfStock` "Sorry. You just missed it…".

## Buy Now places the default variant on Horizon-family themes (CHECKOUT-30473, Thunder Tails)

- Order attributes `_gk_reason sdk_handoff` / `_gk_ck initcheckout_found` come from KwikCart (`CheckoutDiagnostics.service.ts`).
- The store's `#gokwik-buy-now` calls `onBuyNowClick(e)` with no items; `gokwik.merchant.integration` `addCartBuyNow` →
  `getProducts()` posts the first `[action="/cart/add"]` form's hidden `id` to `/cart/add.js`.
- Tinker/Horizon `variant-picker.js` + `product-form.js` check the radio at once but set `variantId.value` only when the
  `?option_values=` fetch returns; a slow fetch (FB in-app browser on iOS) leaves the default `id`. Tell in a recording:
  Add to cart still greyed when Buy Now is tapped.
- Repro: Playwright (`tools/node_modules/playwright`, mobile UA), delay `option_values=`, stub `/cart/add`, tap XL, wait
  7 s, click `#gokwik-buy-now`, read the posted `id`.
- Not an Issue (theme + network); possible enhancement: disable `#gokwik-buy-now` between `variant:selected` and `variant:update`.

## Payment receipt / profile email belongs to someone else (CHECKOUT-30647, Duroflex; 30335, Minimalist)

- Receipt: core `buildTransactionAdditionalInfo` sent the uni-customer profile email and PayU uses it first
  (`payu.utils.ts:243-262`). Fixed by api.getkwik.co #1632: the checkout address email first, profile email only for
  `bypass_email` merchants. Other gateways read only name/pincode; Snapmint uses billing_email first.
- **Where a profile email comes from**: profiles are keyed by phone and shared across merchants;
  `updateCustomerFieldsIfEmpty` only fills an empty email. The first writer can be **custom-api `POST /v1/order/create`**
  (`create.js:120-158`): RTO-only merchants (Bewakoof, `rto_enabled`) push their own orders (`order_source` `external`,
  `non_gk_prepaid`, `otp_verified` false), creating the customer from another brand's unverified data.
- Trace it: uni-customer `customer-lookup` (old_id) → created_at → lakehouse `core_orders` with `customer_id = <old_id>`
  in that window, or `billing_email = '<email>'` (equality on a masked column works); the creating order shares the
  second. `core_line_items` for items. Profile origin: round logs' `merchant_ids` → `merchants_backup` names.
- **Deleting the Shopify customer doesn't stick** (30335): KwikPass login recreates it via multipass with the profile
  email; editing it at checkout doesn't replace it. Only Ellora can clear the profile email → `redirect` to EL. Reply:
  "The email isn't from Minimalist. It has been on this number's shared GoKwik profile since that profile was created from
  another store's data in July 2023. KwikPass uses that profile email whenever the customer logs in, so deleting the
  Shopify account only lasts until the next login. Only the Ellora team can remove an email from that profile, so I'm
  moving this to them…" Never name the other brand.
- Payments side: a 12-digit "second transaction" was the bank RRN (`custRefId`); a higher-amount attempt was a fresh
  checkout without the bank EMI offer, declined with `net_amount_debit` 0.

## "I never used this phone number" on an order (CHECKOUT-31029, Naturaltein)

- **Where the number came from**: FE events for the order's request id → `callUserValidate` `$.source`:
  `validateNumber` = phone field input/paste (gokwik.pdp `MobilePhoneInput.svelte`), `kpLogin` = KwikPass, `so_token` =
  agent/ABC token, `cartAttributePhone` = brand's cart attribute. Browser autofill logs `autofill_details_used`, but its
  absence doesn't prove typing: say "entered in the phone field", never who entered it.
- **OTP**: auth-service (Ellora) decides; a number new to GoKwik can get `otp_required=false`, so it is never verified.
  Read it from the `validateUser` event with HTTP 200 or core-api's "Validate User Response" log. The second, status-less
  `validateUser` event (`inbound_event_source=GKP`) read `otp_required=true` in every session that day: not proof of an OTP.
- **Compare the two orders** in the prod core DB, inside SQL only (phones are unmasked there): phone, email hash, device,
  customer id. Same email with another phone and device is worth one sentence in the reply. An SMS on the order may be
  the payment link (`CORE_PAYMENT_REQUESTED`), not an OTP.
- Closed as working as designed; the reply posted unchanged: entered at the phone field (device, IST time), not KwikPass
  or a saved login, no OTP and why, "we can't tell who entered it", the shared email.

## Shopify customer profile phone blank (CHECKOUT-30704, Krishi Cress)

- `createOrder.js` (~2785) builds the Shopify order with `customer: { email }` only; the phone (last 10 digits, no +91)
  goes on the order and billing/shipping addresses. Same payload on every placement path, for every merchant, since the
  original code. So a customer Shopify creates from the order has a blank profile phone; profiles created earlier by
  KwikPass have it. Breaks tools that key on profile phone (Zoho Books).
- Not a bug: brand fills existing blanks on Shopify (bulk edit/app) and maps Zoho to email or shipping phone; sending the
  phone is a product change (untested risk: Shopify phone uniqueness could fail order create). Closed Done as "raise a
  separate feature request".
- Spot it in kwik-shopify: customer `createdAt` == order `createdAt` (phone fields come back masked).

# Service-request recipes

## "Enable line-item-wise tax" (CHECKOUT-30891 Skillmatics; 30262, 29755, 29826)

- DB-only flag `merchant_config.custom_config.enable_line_item_tax_lines = true` (`createOrder.js` usePerLineTax →
  `tax_lines` on each line item + `_line_item_tax` property; shipping/COD tax on shipping lines). No dashboard toggle.
- Map the store URL to the active MID (queries.md › Prod core DB), check the flag, hand the user a SQL file:
  `custom_config = coalesce(custom_config,'{}'::jsonb) || '{"enable_line_item_tax_lines": true}'::jsonb` + a check
  select. Live within 5 min (Redis cache). Reply after they run it (card: console.md › When to wait), two sentences:
  enabled + what changes on the Shopify order.
- Discount split per line is a separate ask (`enable_line_item_discount_split`); an order-level code still spreads
  across all lines on Shopify (29755).

## "Share the error logs for <window>" (CHECKOUT-30602, IkariHomes)

- The reporter (CS/AM) has **no SigNoz access**: attach a file, one row per failure (IST time, service, method, error,
  session id, what it meant for the shopper), de-duplicated, no PII (no IPs, phones, emails, addresses).
- Go past the dump: say which errors blocked shoppers. Here 7 `Product Price Changed` blocks: the storefront price was
  exactly 1.18× Shopify's (`shopifyCartVerification.js` productPriceCheckWithRetry, > ₹1 difference). Check
  `https://<store>/products/<handle>.js`; an exact ×1.18 on price and compare-at = a market price or GST-adding app. The brand fixes it.
- Each price failure logs twice (`verifyCartTotal` + `shopifyCartVerification`): count once.

## "Share the event/activity logs for order #N" for a merchant audit (CHECKOUT-30726, Swiss Beauty)

Answer it, don't ask what's needed (a "which details?" round-trip cost two hours). Order by `order_name` → `request_id` →
the session from `gke_events_enriched_gokwik` (queries.md) → a one-page PDF: summary (time, amount, coupon, payment,
device/browser, UTM, new or returning, saved login or OTP) and an IST timeline (open → login → address → payment page →
createOrder → UPI app → captured → pixels → TY page). No customer contact details: say they're on the Shopify order.
Count events from the query result (95; the first draft said 101). Information Added.

## GA4 `begin_checkout` far above `gokwik_checkout_initiated` (CHECKOUT-30736, Weartiramisu)

- GoKwik sends the two as a pair, same payload and `send_to`, once per open: client `EventPayloadBuilder.service.ts`
  `beginCheckout`, server `services/GA4.js` `beginCheckout`. Any surplus comes from another tag on the property (store
  Google tag, GTM, Shopify's native checkout).
- Lead with the number: checkout sessions opened that month (queries.md › SigNoz) vs the merchant's GA
  `gokwik_checkout_initiated` (297 vs 296). Code and a live capture (dashboard.md GA4 panel, browser.md gtag capture)
  support it. Don't name the other source unless verified.

## UTMs on the Shopify order "overwritten" by an affiliate app (CHECKOUT-30841, Sirona/Vcommission)

- createOrder (api.getkwik.co `createOrder.js` ~2627-2661) pushes the Shopify cart attributes into `note_attributes`
  first, then GoKwik's own UTM keys from `ad_source`; `createOrder.notes.js` `dedupeNoteAttributes` keeps the first
  of each name. So a store script that writes `utm_source`/`utm_medium` cart attributes wins on the order notes.
- GoKwik's own capture: `orders.mkt_source/mkt_medium/mkt_campaign` (core DB, `order_name = '#<NAME>'`) and the
  `full_url` note. Order notes via kwik-shopify `orders(query:"name:<NAME>") { customAttributes }`.
- Find the writer in the storefront HTML (`curl` + grep the app script). Vcommission's `direct_link_tas.js` POSTs
  `/cart/update.js` with utm_source/utm_medium from 30-day `vc-source`/`vc-medium` cookies plus `pub_id`, `tr_click_id`.
- Verdict NOT_AN_ISSUE / external-dependency: the brand takes it up with the app. Don't guess the shopper's earlier click.

## Checkout Link API onboarding: API key + variant IDs (CHECKOUT-30743, BBlunt)

- checkout-addons `POST /v1/external/checkout-link`; `PartnerAuthGuard` checks `x-api-key` against the addons `partners`
  table (active, scope `checkout_link:write`) and picks the store from `x-shopify-domain`; body `m_id` is unused. Keys
  are partner-scoped (one partner minted for 7 stores).
- Keys: `POST /v1/internal/partners {name}` (48-hex, returned once; `/:id/rotate-api-key`). Path that works: the
  internal host `https://prod-chckt-addons-v4.gokwik.io/v1/internal/partners` over the prod VPN (GET lists partners
  without keys: a harmless reachability check; Lotto's key was minted this way in June). The public host 404s
  `/v1/internal/*`. Creating a key is a prod write: get the user's go, write the response to a 600-mode file, print only
  `partner_id`/name, never put a key in Jira, a file in the issue folder or the transcript. Parth built it (CHECKOUT-24499).
- "X-API Key for <brand>" SRs from Saurabh are routinely done by Parth: he mints one partner per brand and closes the
  ticket without a comment (30193, 29206, 31015 closed in ~2 days). Check addons `partners` by name before the card;
  if the keys appear, `set_status done`. Reply to the BBlunt-style asks: key sent by DM, `x-shopify-domain` per store,
  call over https (http turns the POST into a GET).
- "No variant IDs": every product has at least one ("Default Title"). Build the CSV from `products.json` in a script
  (shopify.md), spot-check 3 against kwik-shopify `productVariant`. Sample IDs in Genie tickets are usually doc examples.
- Reply: a numbered line per deliverable.

## Storefront performance / Lighthouse "GoKwik scripts" (CHECKOUT-30893, Allthingsbaby)

- Measure it, don't argue it: `curl` the store HTML for gokwik tags; Chrome `performance.getEntriesByType('resource')`
  for start times (cross-origin sizes read 0: get sizes and `Cache-Control` with `curl -H 'Accept-Encoding: gzip, br'`).
- Page load (theme tags, all `defer`): merchant.integration.js ~10 KiB, kwikpass-core ~5 KiB, kp-merchant-v2 (KwikPass
  header login, ~75 KiB / 246 KiB decoded), then gokwik-sdk ~16 KiB + `pdp.gokwik.co/build/gokwik.js` ~62 KiB.
- After the `load` event (requestIdleCallback): hidden `index.html?gk_preload=1` iframe pulls `build/checkout.js` ~618 KiB
  + css ~94 KiB, so checkout opens instantly (gokwik.pdp `Preload.service.ts`, Vansh, Oct 2026; `PRELOAD_CHECKOUT_MERCHANTS`
  = all; theme kill switch `merchantInfo.preloadCheckout = false`). This is what Lighthouse calls "unused JS": intended.
- Loader GIF `assets/icons/gokwik_gif.gif` (70×70, 110 KiB) is prefetched by a hidden `<img>` in `Merchant.svelte` on every page.
- `cdn.gokwik.co/v4/images/upi-icons.svg` / `right-arrow.svg` have no `Cache-Control` (S3 metadata). pdp assets are
  max-age 300–3600 with ETag (304 on revalidate): unversioned file names.
- `analytics.gokwik.co/analytics.js` is NXDOMAIN: an old theme tag that fails (~2.5 s); the merchant should remove it.
- Verdict NOT_AN_ISSUE / working-as-designed. Reply = one line per ticket item: preload intended, SVG headers noted, dead
  analytics tag for the theme to remove.

## Slow Buy Now on a headless store (CHECKOUT-31005, Foxtale; 26658, Ikari Homes looked similar)

- Trace the tap (browser.md › Slow Buy Now) and split it at the GoKwik launch (`core-health` call). Foxtale: 5.7 s median,
  ~4.7 s before launch: 2 `ipinfo.io` lookups 0.8 s, `CreateCart` 0.8 s, discount + attributes updates 1.7 s, waiting for
  `build/checkout.js` 1.2 s. GoKwik's own part ~1.1 s.
- `build/checkout.js` is the iframe app; a store page never needs it. Stubbed out, checkout still opened and the median
  fell to 4.5 s. `merchant.integration.js` already loads `gokwik.js?build=0.1.0` at page load (one copy, not two).
- Our field metric `click_to_checkout_visible` starts at `markCheckoutClicked` in gokwik.js, so it can't see time before
  launch. Its `preloaded` label gives pre-warm use (Foxtale 75%). The health check is not awaited.
- Not an Issue / merchant-misconfiguration.

## Tracking audit: Meta CAPI / Google / Shopify / UTMs / "Direct" (CHECKOUT-30894, BoldFit)

One numbered line per ask, each from a check that takes a minute:
- **Meta CAPI**: SigNoz `merchantId=<MID> message='fbPixelFiringResponse'` grouped by `additionalInfo.event_name`, vs
  lakehouse confirmed orders for the same IST days (1,147 vs 1,153). Dedup: server `event_id` =
  `orders.additional.meta_event_ids.purchase` (`utility/utils.js` ~2199, `Gokwik_<rand>`); pdp
  `ForeignAnalytics.ts` strips the prefix, then sends `eventID: Gokwik_${id}`: same id. Count orders that have it.
  Server IC/AddPaymentInfo only for `FB_SERVER_TRIGGER_MIDS`.
- **Google**: server GA4 (`services/GA4.js`) only if `custom_config.is_ga4S2s_enabled` + `merchant_creds.ga4`;
  otherwise GA4/Google Ads are browser-only. `custom_config.pixels` is an **array** (strings + `{ga4}` / `{google_ads}`).
- **Shopify**: kwik-shopify `orders(query:"name:<N>") { customAttributes { key } customerJourneySummary {...} }`:
  utm_* + `full_url` in Additional details; Shopify's own journey is empty, so its channel reports won't match.
- **Labels / Direct**: `mkt_source = utm_source || 'direct'` (createOrder.js ~1260), stored raw, so meta/facebook/fb
  are the brand's own link values; "Direct" = no utm_source even with a Google/Instagram referrer.
- **"What changed on <date>"**: no tracking commit + daily `core_cart` vs confirmed orders by `mkt_source` and
  `payment_method`; `audit_prod_audits` for merchant-side changes (keep them in evidence unless timing proves it).
- **Recurring share**: dashboard Checkout → Marketing Analytics (`/checkout/marketing-analytics`, users/carts/orders/
  sales by source/medium/campaign), permission `view_marketing_analytics` (dashboard-backend `navigation_config.go`).
- Attach a CSV sample (order name, IST time, source/medium/campaign, landing path, referrer host, browser, payment,
  total). No customer data.

