#!/usr/bin/env node
/*
 * checkout-probe — opens a merchant's Shopify store in a fresh Chromium, goes product → Buy it now,
 * and records what the GoKwik checkout did: whether it opened (or fell back to Shopify checkout),
 * console output from every frame (incl. the cross-origin checkout iframe), GoKwik/Shopify API calls
 * with response bodies, failed requests, cookies (names only) and screenshots. Never pays.
 *
 * Login mode (--login): opens a visible browser, fills the user's test phone (tools/.probe.json or
 * CHECKOUT_PROBE_PHONE), and WAITS for the user to type the OTP themselves in the window. Then it records the
 * logged-in checkout (address, offers, payment methods). --save-login stores the session in
 * tools/.auth/state.json (chmod 600) so later --logged-in runs skip the OTP until it expires.
 *
 * Usage:
 *   node probe.js <store-url> [<store-url> ...] [--product <handle>] [--mobile] [--headed]
 *                 [--out <dir>] [--wait <seconds>] [--login [--save-login]] [--logged-in]
 *
 * Output per store: <out>/<host>-<timestamp>/{report.json, network.har, 01-*.png ...}
 * report.json is redacted (phones, emails, tokens). network.har is raw — local only, never share.
 */
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');

const args = process.argv.slice(2);
const opt = { product: null, mobile: false, headed: false, out: null, wait: 20, urls: [],
	login: false, saveLogin: false, loggedIn: false };
for (let i = 0; i < args.length; i++) {
	const a = args[i];
	if (a === '--product') opt.product = args[++i];
	else if (a === '--mobile') opt.mobile = true;
	else if (a === '--headed') opt.headed = true;
	else if (a === '--out') opt.out = args[++i];
	else if (a === '--wait') opt.wait = Number(args[++i]) || 20;
	else if (a === '--login') { opt.login = true; opt.headed = true; }
	else if (a === '--save-login') opt.saveLogin = true;
	else if (a === '--logged-in') opt.loggedIn = true;
	else opt.urls.push(a.startsWith('http') ? a : `https://${a}`);
}
if (!opt.urls.length) {
	console.error('usage: node probe.js <store-url> [...] [--product handle] [--mobile] [--headed] [--out dir] [--wait s]');
	process.exit(2);
}
opt.out = opt.out || path.join(process.env.TMPDIR || '/tmp', 'checkout-probe');
const AUTH = path.join(__dirname, '.auth', 'state.json');
const loadPhone = () => {
	if (process.env.CHECKOUT_PROBE_PHONE) return process.env.CHECKOUT_PROBE_PHONE;
	try { return JSON.parse(fs.readFileSync(path.join(__dirname, '.probe.json'), 'utf8')).phone; } catch { return null; }
};
if (opt.login && !loadPhone()) { console.error('--login needs a phone in tools/.probe.json or CHECKOUT_PROBE_PHONE'); process.exit(2); }
if (opt.loggedIn && !fs.existsSync(AUTH)) { console.error('--logged-in: no saved session; run once with --login --save-login'); process.exit(2); }

const GK = /gokwik|gkwk/i;
// GoKwik telemetry/analytics — counted, not stored as API calls.
const NOISE = /hits\.gokwik\.co|otel-public\.gokwik\.co|snowplow|\/gke\/api\/v1\/events/i;
// Third-party trackers whose aborted beacons are irrelevant.
const TRACKERS = /shopifysvc\.com|google-analytics|googletagmanager|analytics\.google|merchant-center-analytics|clarity\.ms|facebook|doubleclick|judge\.me|translate-pa\.googleapis/i;
// The checkout iframe is pdp.gokwik.co/index.html (kwikpass.html is the login widget, always present).
const isCheckoutFrame = (u) => /pdp\.gokwik\.co/i.test(u) && !/kwikpass/i.test(u);
const API_PATH = /\/v\d+\/|\/api\/|graphql|\/cart(\/|\.js)|\/checkouts?\//i;
const STATIC = /\.(png|jpe?g|gif|svg|webp|woff2?|ttf|css|ico|mp4)(\?|$)/i;

const redact = (s) =>
	String(s ?? '')
		.replace(/(Deliver To|Delivery details)[\s\S]*?(Tap To Edit Address|Change|Add GST)/gi, '$1 <name+address> $2')
		.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
		.replace(/(\+?91[\s-]?)?\b[6-9]\d{9}\b/g, '<phone>')
		.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jwt>')
		.replace(/\b[a-f0-9]{32,}\b/gi, '<token>')
		.replace(/("?(?:token|authorization|auth|password|secret|key|otp)"?\s*[:=]\s*)"[^"]*"/gi, '$1"<redacted>"')
		.replace(/("(?:address\d?|line\d|landmark|street|house|area|name|first_?name|last_?name|full_?name|firstname|lastname|phone|mobile|contact|email|alternate_?phone|gstin|gst_number)"\s*:\s*)"[^"]*"/gi, '$1"<pii>"');
const clip = (s, n = 1500) => (s.length > n ? s.slice(0, n) + `…(+${s.length - n})` : s);
const stripQuery = (u) => redact(u.split('?')[0]).replace(/\/\d{10}(?=\/|$)/g, '/<phone>');

async function probe(storeUrl) {
	const host = new URL(storeUrl).host;
	const dir = path.join(opt.out, `${host}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
	fs.mkdirSync(dir, { recursive: true });

	const browser = await chromium.launch({ channel: 'chrome', headless: !opt.headed });
	const ctxOpts = {
		...(opt.mobile ? devices['iPhone 13'] : { viewport: { width: 1440, height: 900 } }),
		recordHar: { path: path.join(dir, 'network.har'), content: 'embed' },
		...(opt.loggedIn ? { storageState: AUTH } : {}),
		ignoreHTTPSErrors: true,
	};
	const context = await browser.newContext(ctxOpts);
	const page = await context.newPage();

	const report = {
		store: storeUrl, mobile: opt.mobile, startedAt: new Date().toISOString(),
		finalStoreUrl: null, product: null, buyButton: null,
		checkout: { opened: false, kind: null, frameUrl: null, requestId: null, requestIdPrefix: null, screenText: null },
		login: { mode: opt.login ? 'otp' : opt.loggedIn ? 'saved-session' : 'none', loggedIn: false, paymentMethods: [], screens: [] },
		apiCalls: [], telemetryCalls: 0, failedRequests: [], consoleErrors: [], consoleWarnings: 0, pageErrors: [],
		cookies: [], screenshots: [], notes: [],
	};
	let shot = 0;
	const snap = async (name) => {
		const f = `${String(++shot).padStart(2, '0')}-${name}.png`;
		try { await page.screenshot({ path: path.join(dir, f), fullPage: false }); report.screenshots.push(f); } catch {}
	};

	page.on('console', (m) => {
		const frameUrl = stripQuery(m.location()?.url || '');
		if (m.type() === 'error') report.consoleErrors.push({ frame: frameUrl, text: clip(redact(m.text()), 500) });
		else if (m.type() === 'warning') report.consoleWarnings++;
	});
	page.on('pageerror', (e) => report.pageErrors.push(clip(redact(e.message), 500)));
	page.on('requestfailed', (r) => {
		if (STATIC.test(r.url()) || TRACKERS.test(r.url()) || NOISE.test(r.url())) return;
		if (r.failure()?.errorText === 'net::ERR_ABORTED' && r.resourceType() !== 'xhr' && r.resourceType() !== 'fetch') return;
		report.failedRequests.push({ method: r.method(), url: stripQuery(r.url()), error: r.failure()?.errorText });
	});
	page.on('response', async (res) => {
		const url = res.url();
		if (STATIC.test(url)) return;
		if (NOISE.test(url)) { report.telemetryCalls++; return; }
		const req = res.request();
		const isGk = GK.test(url);
		const status = res.status();
		if (status >= 400 && !isGk && !TRACKERS.test(url)) report.failedRequests.push({ method: req.method(), url: stripQuery(url), status });
		if (!isGk && !(API_PATH.test(url) && url.includes(host))) return;
		if (!['xhr', 'fetch', 'document'].includes(req.resourceType())) return;
		let body = '';
		try {
			const raw = await res.text();
			const rid = /\/v\d+\/user\/request/.test(url) && raw.match(/"request_id"\s*:\s*"([0-9a-f-]{36})"/i);
			if (rid) report.checkout.requestId = rid[1];
			body = clip(redact(raw));
		} catch { body = '<unavailable>'; }
		report.apiCalls.push({
			method: req.method(), status, url: stripQuery(url),
			frame: stripQuery(req.frame()?.url() || ''),
			requestBody: req.postData() ? clip(redact(req.postData()), 800) : undefined,
			responseBody: body,
		});
	});

	try {
		await page.goto(storeUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
		report.finalStoreUrl = page.url();
		const origin = new URL(page.url()).origin;
		await snap('home');

		// Pick a product: --product, else first available from /products.json
		let handle = opt.product;
		if (!handle) {
			try {
				const r = await page.request.get(`${origin}/products.json?limit=30`);
				const { products = [] } = await r.json();
				const p = products.find((x) => x.variants?.some((v) => v.available)) || products[0];
				handle = p?.handle;
			} catch (e) { report.notes.push(`products.json unavailable: ${e.message}`); }
		}
		if (!handle) throw new Error('no product handle found (pass --product)');
		report.product = handle;
		await page.goto(`${origin}/products/${handle}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
		await page.waitForTimeout(3000);
		await snap('product');

		// Buy it now — GoKwik buttons first, then Shopify's dynamic button, then cart checkout.
		const candidates = [
			'[id*="gokwik" i] button, button[class*="gokwik" i], [class*="gokwik" i] button',
			'button:has-text("Buy it now")', 'button:has-text("Buy now")', 'a:has-text("Buy now")',
			'.shopify-payment-button__button',
		];
		let clicked = false;
		for (const sel of candidates) {
			const el = page.locator(sel).filter({ visible: true }).first();
			if (await el.count()) {
				try { await el.click({ timeout: 5000 }); report.buyButton = sel; clicked = true; break; } catch {}
			}
		}
		if (!clicked) {
			report.notes.push('no Buy now button clicked — using add to cart + /cart checkout');
			try {
				const v = await page.evaluate(async (h) => {
					const r = await fetch(`/products/${h}.js`); const p = await r.json();
					return (p.variants.find((x) => x.available) || p.variants[0]).id;
				}, handle);
				await page.evaluate(async (id) => fetch('/cart/add.js', {
					method: 'POST', headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ items: [{ id, quantity: 1 }] }),
				}), v);
				await page.goto(`${origin}/cart`, { waitUntil: 'domcontentloaded' });
				const co = page.locator('button[name="checkout"], [id*="gokwik" i] button, button:has-text("Check out"), button:has-text("Checkout")').filter({ visible: true }).first();
				await co.click({ timeout: 8000 });
				report.buyButton = 'cart checkout';
			} catch (e) { report.notes.push(`cart checkout failed: ${e.message}`); }
		}

		// Wait for the GoKwik iframe (or a Shopify checkout redirect).
		const deadline = Date.now() + opt.wait * 1000;
		while (Date.now() < deadline) {
			const gkFrame = page.frames().find((f) => isCheckoutFrame(f.url()));
			if (gkFrame) {
				Object.assign(report.checkout, { opened: true, kind: 'gokwik-iframe', frameUrl: stripQuery(gkFrame.url()) });
				break;
			}
			if (/\/checkouts?\//.test(page.url()) || /checkout\.shopify\.com/.test(page.url())) {
				Object.assign(report.checkout, { opened: false, kind: 'shopify-native-checkout', frameUrl: stripQuery(page.url()) });
				break;
			}
			if (GK.test(page.url())) {
				Object.assign(report.checkout, { opened: true, kind: 'gokwik-page', frameUrl: stripQuery(page.url()) });
				break;
			}
			await page.waitForTimeout(500);
		}
		await page.waitForTimeout(5000); // let the checkout's own calls settle
		await snap('checkout');

		const gkFrame = page.frames().find((f) => isCheckoutFrame(f.url()));
		if (gkFrame) {
			try {
				const text = await gkFrame.locator('body').innerText({ timeout: 5000 });
				report.checkout.screenText = clip(redact(text.replace(/\s+/g, ' ').trim()), 600);
				const m = text.match(/T&C\s*([0-9a-f]{8})\b/i) || text.match(/\b([0-9a-f]{8})\s*$/im);
				if (m) report.checkout.requestIdPrefix = m[1];
			} catch (e) { report.notes.push(`could not read checkout iframe text: ${e.message}`); }
		}
		if (!report.checkout.kind) report.checkout.kind = 'nothing-opened';

		if (gkFrame && (opt.login || opt.loggedIn)) await loginAndRecord(page, gkFrame, report, snap);
	} catch (e) {
		report.notes.push(`probe error: ${e.message}`);
		await snap('error');
	}

	try {
		report.cookies = (await context.cookies()).map((c) => ({ name: c.name, domain: c.domain, httpOnly: c.httpOnly }));
	} catch {}
	report.finishedAt = new Date().toISOString();
	report.summary = {
		checkoutOpened: report.checkout.opened, checkoutKind: report.checkout.kind,
		gokwikCalls: report.apiCalls.filter((c) => GK.test(c.url)).length,
		checkoutCalls: report.apiCalls.filter((c) => /api\.gokwik\.co\/v\d/.test(c.url)).map((c) => `${c.status} ${c.method} ${c.url.replace(/^https:\/\/[^/]+/, '')}`),
		requestId: report.checkout.requestId || report.checkout.requestIdPrefix,
		loggedIn: report.login.loggedIn, paymentMethods: report.login.paymentMethods,
		gokwikErrors: report.apiCalls.filter((c) => GK.test(c.url) && c.status >= 400).map((c) => `${c.status} ${c.method} ${c.url}`),
		failedRequests: report.failedRequests.length,
		consoleErrors: report.consoleErrors.length, pageErrors: report.pageErrors.length,
	};

	if (opt.saveLogin && report.login.loggedIn) {
		fs.mkdirSync(path.dirname(AUTH), { recursive: true, mode: 0o700 });
		await context.storageState({ path: AUTH });
		fs.chmodSync(AUTH, 0o600);
		report.notes.push('login session saved for --logged-in runs');
	}
	await context.close(); // flushes the HAR
	await browser.close();
	fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
	return { dir, summary: report.summary, store: storeUrl };
}

const frameText = async (f) => {
	try { return (await f.locator('body').innerText({ timeout: 5000 })).replace(/\s+/g, ' ').trim(); } catch { return ''; }
};
const LOGGED_IN = /Deliver To|Delivery details|Add (new )?address|Payment Options|Cash on Delivery|Logged in using|Pay ₹|UPI/i;
const PAYMENT_NAMES = ['UPI', 'Debit/Credit Cards', 'Netbanking', 'Wallets', 'Cash on Delivery', 'EMI', 'Pay Later', 'Pay in Parts', 'Partial COD', 'GPay', 'PhonePe', 'Paytm'];

// Fill the phone, let the user type the OTP in the visible window, then record the logged-in checkout.
async function loginAndRecord(page, frame, report, snap) {
	let text = await frameText(frame);
	if (!LOGGED_IN.test(text) && opt.login) {
		const phone = String(loadPhone()).replace(/\D/g, '').slice(-10);
		const input = frame.locator('input[type="tel"], input[inputmode="numeric"], input[name*="phone" i], input[placeholder*="mobile" i]').first();
		await input.click({ timeout: 10000 });
		await input.fill(phone);
		const cont = frame.locator('button:has-text("Continue"), button:has-text("Get OTP"), button:has-text("Login")').first();
		if (await cont.count()) await cont.click({ timeout: 5000 }).catch(() => {});
		await snap('otp-screen');
		console.error('\n>>> Type the OTP in the browser window (waiting up to 3 minutes)…\n');
		const deadline = Date.now() + 180000;
		while (Date.now() < deadline) {
			await page.waitForTimeout(2000);
			text = await frameText(frame);
			if (LOGGED_IN.test(text) && !/Enter OTP|Verify OTP|Resend/i.test(text)) break;
		}
	}
	text = await frameText(frame);
	report.login.loggedIn = LOGGED_IN.test(text) && !/Enter OTP|Verify OTP/i.test(text);
	if (!report.login.loggedIn) { report.notes.push('not logged in (OTP not entered in time, or session expired)'); return; }

	await page.waitForTimeout(6000); // address, offers, payment methods load
	await snap('logged-in');
	// Scroll the checkout to load every section, capturing each screen.
	for (let i = 0; i < 4; i++) {
		await frame.evaluate(() => {
			const el = [...document.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 50 && /(auto|scroll)/.test(getComputedStyle(e).overflowY));
			(el || document.scrollingElement).scrollBy(0, 700);
		}).catch(() => {});
		await page.waitForTimeout(1200);
		await snap(`checkout-scroll-${i + 1}`);
	}
	text = await frameText(frame);
	report.login.screens.push(clip(redact(text), 2500));
	report.login.paymentMethods = PAYMENT_NAMES.filter((n) => text.includes(n));
}

(async () => {
	const results = [];
	for (const u of opt.urls) {
		try { results.push(await probe(u)); } catch (e) { results.push({ store: u, error: e.message }); }
	}
	console.log(JSON.stringify(results, null, 2));
})();
