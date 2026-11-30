/* Reverse QR pairing: a TV asks, a signed-in phone approves.
 *
 * A TV has no keyboard and no passkey, so it starts instead: it asks for a short code and a secret,
 * shows the code as a QR of a link, and polls with both. A signed-in user opens the link on their
 * phone, sees what is asking, and approves. The next poll gets a bearer token, exactly like
 * redeeming a code from POST /api/pair/create.
 *
 *   - the code is what the QR carries, so it travels through a camera and a browser and is the
 *     thing a bystander can see; it proves nothing on its own. 8 characters from the pairing
 *     alphabet, the same as a code minted by a signed-in tab;
 *   - the secret never leaves the TV and the server: 256 random bits, kept only as a SHA-256 (a
 *     copy of this Map holds nothing that works), compared in constant time. Whoever scans the
 *     QR cannot collect the token, because they never see the secret;
 *   - an entry lives PAIR_REQUEST_TTL_MS, is one-shot (claimed, it is gone) and bound to the
 *     session version of the account that approved it, so "sign out everywhere" kills it.
 *
 * Pure bookkeeping on a Map the caller owns; the routes, the throttles and the audit are
 * server.js's. `now` is injectable so the tests can walk the clock. */
import crypto from 'node:crypto';

export const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I — read off a screen
const CODE_LENGTH = 8;

// Long enough to find the phone, unlock it and scan; short enough that a QR photographed off a
// screen is dead by the time anyone could use it.
export const PAIR_REQUEST_TTL_MS = 10 * 60000;
// What the TV is told to wait between polls.
export const POLL_INTERVAL_S = 5;
// Anyone can ask, so the Map is bounded. Live entries are never evicted to make room.
export const MAX_PAIR_REQUESTS = 1000;
const LABEL_MAX = 40;

const sha256 = s => crypto.createHash('sha256').update(String(s)).digest();
// Spaces, dashes and case are how a person would type it, not part of it.
export const cleanPairCode = code => (typeof code === 'string' ? code : '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// What the TV calls itself, shown to the person approving: no control or bidi characters that
// could rearrange the line around it, and short.
export function cleanLabel(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, LABEL_MAX).trim();
}

export function sweep(map, now = Date.now()) {
  for (const [k, v] of map) if (v.exp <= now) map.delete(k);
}

function makeCode(map) {
  let code;
  do {
    // 256 is a multiple of 32, so the modulo is unbiased.
    code = Array.from(crypto.randomBytes(CODE_LENGTH), b => PAIR_CODE_ALPHABET[b % PAIR_CODE_ALPHABET.length]).join('');
  } while (map.has(code));
  return code;
}

// → { code, secret }, or null when the Map is full of live entries. The secret is returned once
// and only its hash is kept.
export function createPairRequest(map, { label, addr } = {}, now = Date.now()) {
  if (map.size >= MAX_PAIR_REQUESTS) {
    sweep(map, now);
    if (map.size >= MAX_PAIR_REQUESTS) return null;
  }
  const code = makeCode(map);
  const secret = crypto.randomBytes(32).toString('base64url');
  map.set(code, {
    sh: sha256(secret).toString('hex'), label: cleanLabel(label), addr: String(addr || ''),
    created: now, exp: now + PAIR_REQUEST_TTL_MS
  });
  return { code, secret };
}

// The live entry a code belongs to, or null — unknown and expired look the same. An expired one
// is dropped here.
export function findPairRequest(map, code, now = Date.now()) {
  const k = cleanPairCode(code);
  const e = map.get(k);
  if (!e) return null;
  if (e.exp <= now) { map.delete(k); return null; }
  return e;
}

export function checkSecret(entry, secret) {
  if (!entry || typeof secret !== 'string') return false;
  return crypto.timingSafeEqual(sha256(secret), Buffer.from(entry.sh, 'hex'));
}

// `sv` is the approving account's session version: a sign-out everywhere in between makes the
// claim refuse (server.js compares it again at claim time).
export function approvePairRequest(entry, uid, sv) {
  entry.uid = uid;
  entry.sv = sv;
  delete entry.denied;
}

export function denyPairRequest(entry) {
  entry.denied = true;
  delete entry.uid;
  delete entry.sv;
}

// Everything this account had approved and not yet had claimed.
export function dropPairRequests(map, uid) {
  for (const [k, v] of map) if (v.uid === uid) map.delete(k);
}
