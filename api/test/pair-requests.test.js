/* Reverse QR pairing bookkeeping (pair-requests.js): pure, clock injected. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  PAIR_CODE_ALPHABET, PAIR_REQUEST_TTL_MS, POLL_INTERVAL_S, MAX_PAIR_REQUESTS,
  createPairRequest, findPairRequest, checkSecret, approvePairRequest, denyPairRequest,
  dropPairRequests, sweep, cleanLabel, cleanPairCode
} from '../pair-requests.js';

test('constants', () => {
  assert.equal(PAIR_REQUEST_TTL_MS, 600000);
  assert.equal(POLL_INTERVAL_S, 5);
  assert.equal(MAX_PAIR_REQUESTS, 1000);
  assert.equal(PAIR_CODE_ALPHABET.length, 32);
  assert.doesNotMatch(PAIR_CODE_ALPHABET, /[01OI]/);
});

test('the alphabet is the one server.js uses for codes minted by a signed-in tab', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(src, /PAIR_CODE_ALPHABET[^;]*\.length/);
  assert.doesNotMatch(src, /PAIR_CODE_ALPHABET = '/, 'server.js must import it, not keep a copy');
});

test('a code is 8 characters of the alphabet and unique within the map', () => {
  const m = new Map();
  const codes = new Set();
  for (let i = 0; i < 300; i++) {
    const { code } = createPairRequest(m, { label: 'x', addr: 'a' }, 1000);
    assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    codes.add(code);
  }
  assert.equal(codes.size, 300);
  assert.equal(m.size, 300);
});

test('the secret is returned once and only its hash is stored', () => {
  const m = new Map();
  const { code, secret } = createPairRequest(m, { label: 'TV', addr: '1.2.3.4' }, 1000);
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
  const e = m.get(code);
  assert.equal(e.sh, crypto.createHash('sha256').update(secret).digest('hex'));
  assert.ok(!JSON.stringify(e).includes(secret));
  assert.equal(e.label, 'TV');
  assert.equal(e.addr, '1.2.3.4');
  assert.equal(e.created, 1000);
  assert.equal(e.exp, 1000 + PAIR_REQUEST_TTL_MS);
});

test('checkSecret: right, wrong, and anything that is not a string', () => {
  const m = new Map();
  const { code, secret } = createPairRequest(m, {}, 0);
  const e = m.get(code);
  assert.equal(checkSecret(e, secret), true);
  assert.equal(checkSecret(e, secret + 'x'), false);
  assert.equal(checkSecret(e, ''), false);
  for (const v of [undefined, null, 5, {}, [secret], true]) assert.equal(checkSecret(e, v), false);
  assert.equal(checkSecret(null, secret), false);
});

test('findPairRequest normalizes the code and treats expired as missing, and deletes it', () => {
  const m = new Map();
  const { code } = createPairRequest(m, {}, 0);
  const lower = code.slice(0, 4).toLowerCase() + '-' + code.slice(4);
  assert.equal(findPairRequest(m, lower, 1000), m.get(code));
  assert.equal(findPairRequest(m, 'ZZZZZZZZ', 1000), null);
  assert.equal(findPairRequest(m, 42, 1000), null);
  assert.equal(findPairRequest(m, code, PAIR_REQUEST_TTL_MS - 1) !== null, true);
  assert.equal(findPairRequest(m, code, PAIR_REQUEST_TTL_MS), null);
  assert.equal(m.has(code), false);
  assert.equal(cleanPairCode(' ab-12 '), 'AB12');
  assert.equal(cleanPairCode(null), '');
});

test('sweep drops only the expired', () => {
  const m = new Map();
  const a = createPairRequest(m, {}, 0).code;
  const b = createPairRequest(m, {}, 500000).code;
  sweep(m, PAIR_REQUEST_TTL_MS + 1);
  assert.equal(m.has(a), false);
  assert.equal(m.has(b), true);
});

test('when full, expired entries make room first; live ones are never evicted', () => {
  const m = new Map();
  for (let i = 0; i < MAX_PAIR_REQUESTS; i++) m.set('K' + i, { sh: '', exp: 10_000_000, created: 0 });
  const live = [...m.keys()];
  assert.equal(createPairRequest(m, {}, 0), null);
  assert.equal(m.size, MAX_PAIR_REQUESTS);
  assert.deepEqual([...m.keys()], live);
  // one expires: the sweep runs and the new request fits
  m.get('K5').exp = 100;
  const made = createPairRequest(m, {}, 200);
  assert.ok(made);
  assert.equal(m.has('K5'), false);
  assert.equal(m.size, MAX_PAIR_REQUESTS);
});

test('approve binds a user and session version, deny clears them', () => {
  const m = new Map();
  const { code } = createPairRequest(m, {}, 0);
  const e = m.get(code);
  approvePairRequest(e, 'u1', 3);
  assert.equal(e.uid, 'u1');
  assert.equal(e.sv, 3);
  denyPairRequest(e);
  assert.equal(e.denied, true);
  assert.equal(e.uid, undefined);
  assert.equal(e.sv, undefined);
  approvePairRequest(e, 'u2', 0);
  assert.equal(e.denied, undefined);
  assert.equal(e.uid, 'u2');
});

test('dropPairRequests removes what that user approved and nothing else', () => {
  const m = new Map();
  const a = createPairRequest(m, {}, 0).code, b = createPairRequest(m, {}, 0).code, c = createPairRequest(m, {}, 0).code;
  approvePairRequest(m.get(a), 'u1', 0);
  approvePairRequest(m.get(b), 'u2', 0);
  dropPairRequests(m, 'u1');
  assert.equal(m.has(a), false);
  assert.equal(m.has(b), true);
  assert.equal(m.has(c), true);
});

test('cleanLabel strips control and bidi characters, trims and caps at 40', () => {
  assert.equal(cleanLabel('  Living room TV  '), 'Living room TV');
  assert.equal(cleanLabel('a\u0000b\u001fc\u007fd\u0085e'), 'abcde');
  assert.equal(cleanLabel('x‮y⁦z‏w​v⁩'), 'xyzwv');
  assert.equal(cleanLabel('line\nbreak\tTV'), 'linebreakTV');
  assert.equal(cleanLabel('a'.repeat(100)).length, 40);
  for (const v of ['', '   ', '‮', undefined, null, 5, {}]) assert.equal(cleanLabel(v), '');
});
