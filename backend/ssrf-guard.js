/**
 * Outbound HTTP requests to user-configured URLs (webhooks), safe against SSRF.
 *
 * The address is checked when the socket connects, through the `lookup` hook,
 * so the IP that is checked is the IP that is used. Checking DNS first and
 * connecting later would let a DNS server answer with a public address for
 * the check and a private one for the connection (DNS rebinding).
 */
const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');

const blocked = new net.BlockList();
// IPv4: "this network", private, CGNAT, loopback, link-local, IETF protocol
// assignments, benchmarking, multicast, reserved and broadcast.
for (const [addr, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(addr, prefix, 'ipv4');
// IPv6: unspecified, loopback, unique local, link-local, multicast.
for (const [addr, prefix] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) blocked.addSubnet(addr, prefix, 'ipv6');

/** Returns the IPv4 address embedded in an IPv4-mapped or NAT64 IPv6 address. */
function embeddedIPv4(address) {
  const m = /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(address);
  if (!m) return null;
  if (m[1]) return m[1];
  const hi = parseInt(m[2], 16);
  const lo = parseInt(m[3], 16);
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

/** True when the address must not be reached from the server. Unparseable input counts as blocked. */
function isBlockedAddress(address) {
  const ip = String(address || '').replace(/^\[|\]$/g, '').split('%')[0];
  const family = net.isIP(ip);
  if (family === 4) return blocked.check(ip, 'ipv4');
  if (family === 6) {
    const v4 = embeddedIPv4(ip);
    if (v4) return blocked.check(v4, 'ipv4');
    return blocked.check(ip, 'ipv6');
  }
  return true;
}

/** dns.lookup replacement that refuses blocked addresses. */
function guardedLookup(hostname, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  const opts = typeof options === 'number' ? { family: options } : { ...options };
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const bad = addresses.find((a) => isBlockedAddress(a.address));
    if (bad || addresses.length === 0) {
      const e = new Error(`Blocked request to a private address (${bad ? bad.address : 'none'})`);
      e.code = 'EBLOCKEDADDRESS';
      return callback(e);
    }
    if (opts.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

/**
 * POSTs a body to an http(s) URL unless it points at a private address.
 * Redirects are not followed. Resolves to { status } or rejects.
 */
function postSafely(rawUrl, body, headers = {}, { timeoutMs = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(String(rawUrl).trim()); } catch { return reject(new Error('Invalid URL')); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return reject(new Error('Only http and https URLs are allowed'));
    if (url.username || url.password) return reject(new Error('URLs with credentials are not allowed'));
    // Node connects to IP literals without calling lookup, so check them here.
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && isBlockedAddress(host)) {
      const e = new Error(`Blocked request to a private address (${host})`);
      e.code = 'EBLOCKEDADDRESS';
      return reject(e);
    }
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      lookup: guardedLookup,
      timeout: timeoutMs,
    }, (res) => {
      res.resume(); // discard the body, release the socket
      res.on('end', () => resolve({ status: res.statusCode }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Webhook request timed out')));
    req.on('error', reject);
    req.end(body);
  });
}

module.exports = { isBlockedAddress, postSafely };
