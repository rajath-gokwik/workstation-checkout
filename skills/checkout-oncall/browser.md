# Testing a merchant's checkout in a browser

## Default: the checkout probe (automated, DevTools-level)

`tools/probe.js` (Playwright + installed Chrome) opens a store in a **fresh profile** (new shopper, no
login, no PII), picks an in-stock product from `/products.json`, clicks the GoKwik "Buy now" (falls back
to Shopify's button, then add-to-cart → /cart checkout), waits for the checkout, and records:

- whether checkout opened: `gokwik-iframe` (pdp.gokwik.co/index.html), `gokwik-page`,
  `shopify-native-checkout` (fell back to Shopify), or `nothing-opened`
- the journey **`requestId`** (from `/v1/user/request`) → search core-api logs / cart by it
- checkout API calls with status + redacted request/response bodies (`/v1/user/request`,
  `/v1/valid-offers`, …), GoKwik errors, failed requests (trackers and aborted beacons filtered)
- console errors and page errors from **every frame**, incl. the cross-origin checkout iframe
- cookie names, screenshots per step, and a full `network.har`

```bash
cd ~/.claude/skills/checkout-oncall/tools
node probe.js <store> [<store> ...] [--product <handle>] [--mobile] [--headed] [--wait 20] --out <scratchpad>/probe
```

- `<store>`: domain or `<x>.myshopify.com` (redirects to the live domain). Several stores = one run
  each — use for activity-drop alerts.
- `--mobile` (iPhone 13) for "only on mobile/desktop" complaints; `--headed` to watch it.
- Always pass `--out` into the session scratchpad. Read `report.json` → `summary` first, then
  `apiCalls` / `consoleErrors` / screenshots only if something is off.
- `report.json` is redacted; **`network.har` is raw (cookies, tokens) — read locally, never quote or share.**
- It never pays. Without login a fresh shopper stops at the phone screen.

### Logged-in debugging (address, offers, loyalty, payment methods)

- `--logged-in` (headless, no OTP): reuses the saved session in `tools/.auth/state.json`. Works across
  merchants (tested Neemstone → BearHouse). Records `/v1/user/validate/user`, address, `wallet/getcredit`
  (loyalty), `discount-shipping`, `payment/methods` responses, and `summary.paymentMethods`.
- If it reports `loggedIn: false` (session expired) → run `--login --save-login` once:
  a visible Chrome opens, the script fills the user's test phone (`tools/.probe.json`, chmod 600) and
  waits up to 3 min. **Ask the user to type the OTP in that browser window. Never ask for the OTP in chat
  and never type it — even if they paste it, tell them to enter it in the window.** Run it with
  `run_in_background` and tell them the window is open.
- Reports redact phone (incl. in URL paths), email, name/address blocks and PII JSON keys; screenshots
  of the logged-in checkout show their name, phone and address — look, don't share.
- `state.json` holds their login tokens: never print, copy or share it.

Reading results:
- `checkoutOpened: true` + `/v1/user/request` 200 → checkout boots fine; a drop is traffic/storefront.
- `shopify-native-checkout` → GoKwik button/script missing or merchant guard; check `buyButton` and
  the `jify/api/v1/merchant/status` / `core-health` responses in `apiCalls`.
- Lots of `consoleErrors`/`pageErrors` from the merchant's own domain or third-party apps are normal
  (BearHouse theme has dozens) — only checkout-frame errors or GoKwik API failures matter.

Setup: `playwright@1.48.2` in `tools/node_modules`, launching the installed Google Chrome (`channel: 'chrome'`, since
17 Dec). Reinstall needs the Netskope CA bundle (`NODE_EXTRA_CA_CERTS=~/oncall-console/data/ca.pem`) and
`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`.

## Side cart check: `tools/sidecart.js`

`node tools/sidecart.js <scratchpad>/sidecart <store-domain> [code-regex]` opens the store as a fresh shopper,
adds the first in-stock variant via in-page `fetch('/cart/add.js')` (Playwright's `ctx.request` fails on the
Netskope TLS chain; in-page fetch works), opens the KwikCart side cart, screenshots it, saves
`valid-offers.json` / `widget-offers.json`, and reports whether the code appears in any response or frame.
A KwikPass login popup covers the lower half of the screenshot; the offers JSON is the evidence. It shows
the current state only, so pair it with when the code's `discount_details` row was created.

## Slow Buy Now: `tools/taptrace.js`

`node tools/taptrace.js <product-url> '<button-selector>' <scratchpad>/t1 [--stub '<url-pattern>']` taps Buy Now on a
throttled phone profile and prints ms to the phone field; the JSON lists every request after the tap. Do 4 runs and
take the median (runs vary by ~0.7 s). `pre` should list `index.html?gk_preload=1`; if not, the frame wasn't pre-warmed,
so don't mix that run with the others. `--stub` blanks a script on the store's page to prove whether it is needed and
what it costs. The checkout looks squashed in the screenshot: that's the tool, not the store.

## Cart coupon carry-over: `tools/cartcode.js`

`node tools/cartcode.js <scratchpad>/cc <store-domain> <CODE> [--logged-in]` adds an in-stock variant, applies the
code on the Shopify cart via in-page `fetch('/cart/update.js', {discount: CODE})` (same as the cart-page box), clicks
Checkout and reports `codeShownOnCheckout` plus the GoKwik API responses (`/v1/user/cart` `custom_handlings`,
`discount-shipping` errors). Run it **both** as a guest and `--logged-in`: the two take different paths (CHECKOUT-30604:
guest showed the tag, logged-in dropped the code on a user-type rule). Logged-in output and screenshots show
the user's name/address — read locally, attach only the guest screenshots.

## Interactive: Claude in Chrome

For "open it and look" with the user's real (logged-in) Chrome: reaches payment methods, saved address.
Also the fallback when the probe's `--logged-in` session has expired: add a variant via in-page `/cart/add.js`,
open the cart drawer's checkout button, and their test profile reaches COD and its prompt (30821). Stop before paying or
confirming COD; close the popup. Also the only way to watch a Jira video attachment (the Atlassian connector can't
download binaries); if the extension isn't connected, say the video wasn't viewed. Limits: console reads are
current-domain only (misses the checkout iframe), no response bodies, no HttpOnly cookies. `javascript_tool` output that
contains a cookie or query-string value comes back `[BLOCKED: Cookie/query string data]`: return booleans/lengths
instead (`!!sessionStorage.ma_id`, 30839). Screenshots contain the user's phone/address — don't share. Use the probe for
anything about requests, responses or console.

## Plain HTTP reads: `tools/fetch.js`

For a public page or JS bundle (no browser needed), the read-only fetch helper is handy: it handles the
Netskope TLS chain and greps minified bundles (curl works too; sessions have a normal shell):

```bash
node ~/.claude/skills/checkout-oncall/tools/fetch.js <https-url> [--grep <regex>] [--max-bytes N]
```

https GET only, fixed headers, no body; refuses localhost/private/link-local addresses (checks every DNS
answer), ≤3 redirects, 5 MB / 20 s caps. `--grep` prints matching lines (context snippets for minified
bundles) and a count. It trusts Node's roots plus `tools/ca.pem` (a public-cert export of the macOS keychains,
needed for Netskope) automatically, so it works even when a shell resets `NODE_EXTRA_CA_CERTS`. If TLS fails
again, regenerate it: `security find-certificate -a -p /Library/Keychains/System.keychain
/System/Library/Keychains/SystemRootCertificates.keychain ~/Library/Keychains/login.keychain-db > tools/ca.pem`.
The dashboard checkout bundle (`dashboard.gokwik.co/checkout/gokwik-checkout.js`) is larger than the 5 MB default.
When grepping it (e.g. for the `REACT_APP_UPSELL_ADDONS_MERCHANT_IDS` list), pass `--max-bytes 20000000` or the match
can be cut off.

## Which analytics events fire when checkout opens (Claude in Chrome, CHECKOUT-30736)

To see exactly what GoKwik and the store's own tags send at checkout open: on the store page, add an item with
in-page `fetch('/cart/add.js')`, then before clicking Checkout run a `javascript_tool` snippet that wraps
`window.gtag` and `window.dataLayer.push` to record `[name, params]` into `window.__ev`. Click the GoKwik checkout
button, wait ~10 s, read `__ev`. Each gtag call shows up twice (gtag writes its own arguments into dataLayer), so halve
the counts. `Object.keys(window.google_tag_manager)` lists the store's GTM/G-/AW- ids. `read_network_requests` with
`urlPattern: "collect"` shows the GA4 hits, but not their batched POST bodies or Shopify checkout web-pixel traffic
(it runs in a sandbox). The user's Chrome is logged in to GoKwik checkout on stores, so screenshots show their address:
don't share them. Clear the cart (`/cart/clear.js`) afterwards.
