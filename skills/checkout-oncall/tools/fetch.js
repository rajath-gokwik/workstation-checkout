#!/usr/bin/env node
/*
 * fetch.js — read-only HTTPS GET for public pages and JS bundles (curl/wget are not available to
 * headless oncall runs).
 *
 *   node fetch.js <https-url> [--grep <regex>] [--max-bytes N]
 *
 * Guards: https only; GET only; no request body; no caller-supplied headers; refuses localhost and
 * private/link-local/loopback addresses (every DNS answer is checked, and the connection is pinned to
 * a checked address); ≤3 redirects, each re-checked; body capped at 5 MB (default) and 20 s.
 * Output: "HTTP <status> <final url>", then the body — or, with --grep, only matching lines
 * (with line numbers) and a count.
 */
'use strict';
const https = require('https');
const dns = require('dns');
const net = require('net');
const fs = require('fs');
const path = require('path');
const tls = require('tls');

// Corporate TLS interception (Netskope) re-signs certificates with an issuer that the default bundle lacks, and
// shells often reset NODE_EXTRA_CA_CERTS. Trust Node's roots plus the macOS keychain export next to this file.
const EXTRA_CA = (() => {
  try { return fs.readFileSync(path.join(__dirname, 'ca.pem'), 'utf8'); } catch { return null; }
})();
const CA = EXTRA_CA ? [...tls.rootCertificates, EXTRA_CA] : undefined;

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

function ipv4ToInt(ip) {
  return ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}

const V4_BLOCKED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([base, bits]) => [ipv4ToInt(base), bits]);

function isBlockedV4(ip) {
  const n = ipv4ToInt(ip);
  return V4_BLOCKED.some(([base, bits]) => (n >>> (32 - bits)) === (base >>> (32 - bits)));
}

/** Expands an IPv6 address to 8 16-bit groups (handles :: and an embedded IPv4 tail). */
function ipv6Groups(ip) {
  let s = ip.split('%')[0].toLowerCase();
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = ipv4ToInt(v4[1]);
    s = s.slice(0, -v4[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail] = s.includes('::') ? s.split('::') : [s, null];
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const fill = tail === null ? [] : Array(8 - h.length - t.length).fill('0');
  return [...h, ...fill, ...t].map((g) => parseInt(g || '0', 16));
}

function isBlockedV6(ip) {
  const g = ipv6Groups(ip);
  if (g.length !== 8 || g.some((x) => Number.isNaN(x))) return true;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible: judge the embedded IPv4 address.
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
    return isBlockedV4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  }
  return false;
}

/** True when an IP literal must not be contacted. */
function isBlockedIp(ip) {
  const fam = net.isIP(ip);
  if (fam === 4) return isBlockedV4(ip);
  if (fam === 6) return isBlockedV6(ip);
  return true;
}

/** Validates a URL before any network access. Returns the parsed URL or throws. */
function checkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error(`not a valid URL: ${raw}`); }
  if (u.protocol !== 'https:') throw new Error(`refused: only https:// URLs are allowed (${u.protocol})`);
  if (u.username || u.password) throw new Error('refused: credentials in the URL');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) throw new Error('refused: no host');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error(`refused: local host ${host}`);
  }
  if (net.isIP(host) && isBlockedIp(host)) throw new Error(`refused: private or local address ${host}`);
  return u;
}

/** Resolves every address for the host and refuses if any is private/local. Returns the checked list. */
async function resolveChecked(host, lookup = dns.promises.lookup) {
  const h = host.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(h) ? [{ address: h, family: net.isIP(h) }] : await lookup(h, { all: true, verbatim: true });
  if (!addrs.length) throw new Error(`refused: ${h} did not resolve`);
  const bad = addrs.filter((a) => isBlockedIp(a.address));
  if (bad.length) throw new Error(`refused: ${h} resolves to a private or local address (${bad.map((a) => a.address).join(', ')})`);
  return addrs;
}

function getOnce(u, addrs, maxBytes) {
  return new Promise((resolve, reject) => {
    const pinned = addrs[0];
    const req = https.request({
      method: 'GET',
      ...(CA ? { ca: CA } : {}),
      hostname: u.hostname.replace(/^\[|\]$/g, ''),
      servername: net.isIP(u.hostname.replace(/^\[|\]$/g, '')) ? undefined : u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      headers: { 'user-agent': 'checkout-oncall-fetch/1.0', accept: '*/*' }, // fixed; never caller-supplied
      // Pin the connection to an address we already checked (no second, unchecked DNS answer).
      lookup: (_h, opts, cb) => (opts && opts.all ? cb(null, [pinned]) : cb(null, pinned.address, pinned.family)),
      timeout: TIMEOUT_MS,
    }, (res) => {
      const chunks = [];
      let size = 0;
      let truncated = false;
      res.on('data', (c) => {
        if (truncated) return;
        size += c.length;
        if (size > maxBytes) { chunks.push(c.subarray(0, c.length - (size - maxBytes))); truncated = true; res.destroy(); return; }
        chunks.push(c);
      });
      const done = () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), truncated });
      res.on('end', done);
      res.on('close', done);
      res.on('error', (e) => (truncated ? done() : reject(e)));
    });
    req.on('timeout', () => req.destroy(new Error(`timed out after ${TIMEOUT_MS / 1000}s`)));
    req.on('error', reject);
    req.end(); // GET, no body
  });
}

async function fetchSafe(raw, { maxBytes = DEFAULT_MAX_BYTES, lookup } = {}) {
  let u = checkUrl(raw);
  for (let hop = 0; ; hop++) {
    const addrs = await resolveChecked(u.hostname, lookup);
    const res = await getOnce(u, addrs, maxBytes);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      if (hop >= MAX_REDIRECTS) throw new Error(`refused: more than ${MAX_REDIRECTS} redirects`);
      u = checkUrl(new URL(res.headers.location, u).toString());
      continue;
    }
    return { ...res, url: u.toString() };
  }
}

function parseArgs(argv) {
  const out = { url: null, grep: null, maxBytes: DEFAULT_MAX_BYTES };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--grep') out.grep = argv[++i];
    else if (a === '--max-bytes') out.maxBytes = Number(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`unknown option ${a} (only --grep and --max-bytes)`);
    else if (!out.url) out.url = a;
    else throw new Error('only one URL per call');
  }
  if (!out.url) throw new Error('usage: node fetch.js <https-url> [--grep <regex>] [--max-bytes N]');
  if (!Number.isFinite(out.maxBytes) || out.maxBytes <= 0 || out.maxBytes > DEFAULT_MAX_BYTES) {
    throw new Error(`--max-bytes must be between 1 and ${DEFAULT_MAX_BYTES}`);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const res = await fetchSafe(args.url, { maxBytes: args.maxBytes });
  const text = res.body.toString('utf8');
  process.stdout.write(`HTTP ${res.status} ${res.url}${res.truncated ? ` (truncated at ${args.maxBytes} bytes)` : ''}\n`);
  if (args.grep) {
    const re = new RegExp(args.grep, 'i');
    const reAll = new RegExp(args.grep, 'gi');
    const lines = text.split('\n');
    let n = 0;
    lines.forEach((l, i) => {
      if (!re.test(l)) return;
      n++;
      if (l.length <= 400) { process.stdout.write(`${i + 1}: ${l}\n`); return; }
      // Minified bundles are one huge line: show context around the first few matches instead.
      let shown = 0;
      for (const m of l.matchAll(reAll)) {
        if (shown++ >= 5) { process.stdout.write(`${i + 1}: …more matches\n`); break; }
        const from = Math.max(0, m.index - 150);
        process.stdout.write(`${i + 1}@${m.index}: …${l.slice(from, m.index + m[0].length + 150)}…\n`);
        if (m[0].length === 0) break;
      }
    });
    process.stdout.write(`${n} matching line(s) of ${lines.length}, ${res.body.length} bytes\n`);
  } else {
    process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
  }
}

module.exports = { checkUrl, isBlockedIp, resolveChecked, parseArgs, fetchSafe };

if (require.main === module) {
  main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
}
