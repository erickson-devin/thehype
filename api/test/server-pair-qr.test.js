/* Reverse QR pairing (pair-requests.js + the /api/pair/{request,claim,info,approve,deny} routes):
   a TV asks, a signed-in user approves, the TV collects a bearer token. Real server.js in a child. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const ORIGIN = 'http://localhost:8080';

function mintSession(uid, sv = 0) {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}
const cookie = (uid, sv) => ({ Cookie: `gymsid=${mintSession(uid, sv)}` });
const SAME = { 'Sec-Fetch-Site': 'same-origin' };
const now = () => new Date().toISOString();
const USERS = [
  { id: 'u_qr_1', name: 'One', created: now() },
  { id: 'u_qr_2', name: 'Two', created: now() },
  { id: 'u_qr_admin', name: 'Boss', created: now() }
];

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-pairqr-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS, creds: [], subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost', AUDIT_LOG: '1', ADMIN_UIDS: 'u_qr_admin' }
  });
  const h = { api: '', log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.port = await boundPort(child, () => h.log);
  h.api = `http://127.0.0.1:${h.port}`;
  h.post = (p, headers, body) => fetch(`${h.api}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body ?? {}) });
  h.get = (p, headers) => fetch(`${h.api}${p}`, { headers });
  h.request = async (name) => { const r = await h.post('/api/pair/request', {}, name ? { name } : {}); assert.equal(r.status, 200); return r.json(); };
  h.claim = (q) => h.post('/api/pair/claim', {}, { code: q.code, secret: q.secret });
  h.audit = () => fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  return h;
}
const invalid = { error: 'invalid or expired code', code: 'pair-invalid' };

test('request, claim pending, approve, claim a working bearer token, then the code is spent', async t => {
  const h = await startServer(t);
  const q = await h.request('Living room TV');
  assert.match(q.code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(q.url, ORIGIN + '/?pair=' + q.code);
  assert.equal(q.expiresIn, 600);
  assert.equal(q.interval, 5);

  let r = await h.claim(q);
  assert.equal(r.status, 202);
  assert.deepEqual(await r.json(), { status: 'pending' });

  r = await h.get('/api/pair/info?code=' + q.code, cookie('u_qr_1'));
  assert.equal(r.status, 200);
  const info = await r.json();
  assert.equal(info.label, 'Living room TV');
  assert.equal(info.sameNetwork, true);
  assert.equal(info.approved, false);
  assert.ok(info.expiresIn > 590 && info.expiresIn <= 600 && info.age >= 0 && info.age < 5);
  assert.ok(!JSON.stringify(info).includes('127.0.0.1'));

  r = await h.post('/api/pair/approve', { ...cookie('u_qr_1'), ...SAME }, { code: q.code });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
  // idempotent
  assert.equal((await h.post('/api/pair/approve', { ...cookie('u_qr_1'), ...SAME }, { code: q.code })).status, 200);
  assert.equal((await (await h.get('/api/pair/info?code=' + q.code, cookie('u_qr_1'))).json()).approved, true);

  r = await h.claim(q);
  assert.equal(r.status, 200);
  const got = await r.json();
  assert.deepEqual(got.user, { id: 'u_qr_1', name: 'One', admin: false });
  const me = await h.get('/api/me', { Authorization: 'Bearer ' + got.token });
  assert.equal(me.status, 200);

  r = await h.claim(q);
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), invalid);
});

test('approve is not CSRF-exempt: cross-site and same-site are refused, no session is a 401, bearer passes', async t => {
  const h = await startServer(t);
  const approve = (headers, q) => h.post('/api/pair/approve', headers, { code: q.code });
  let q = await h.request();
  assert.equal((await approve({ ...cookie('u_qr_1'), 'Sec-Fetch-Site': 'cross-site' }, q)).status, 403);
  assert.equal((await approve({ ...cookie('u_qr_1'), 'Sec-Fetch-Site': 'same-site' }, q)).status, 403);
  assert.equal((await approve({ ...cookie('u_qr_1'), Origin: 'https://evil.example' }, q)).status, 403);
  assert.equal((await approve({ ...SAME }, q)).status, 401);
  assert.equal((await approve({ ...cookie('u_qr_1'), ...SAME }, q)).status, 200);
  // still pending until something legitimate approves it: a refused request changed nothing
  q = await h.request();
  assert.equal((await approve({ ...cookie('u_qr_1'), 'Sec-Fetch-Site': 'cross-site' }, q)).status, 403);
  assert.equal((await h.claim(q)).status, 202);
  assert.equal((await approve({ Authorization: 'Bearer ' + mintSession('u_qr_1') }, q)).status, 200);
  assert.equal((await h.post('/api/pair/deny', { ...cookie('u_qr_1'), 'Sec-Fetch-Site': 'cross-site' }, { code: q.code })).status, 403);
  assert.equal((await h.get('/api/pair/info?code=' + q.code)).status, 401);
});

test('request and claim carry their own credential: a cross-site browser origin is not refused', async t => {
  const h = await startServer(t);
  const x = { Origin: 'https://localhost', 'Sec-Fetch-Site': 'cross-site' };
  let r = await h.post('/api/pair/request', x, {});
  assert.equal(r.status, 200);
  const q = await r.json();
  r = await h.post('/api/pair/claim', x, { code: q.code, secret: q.secret });
  assert.equal(r.status, 202);
});

test('a wrong secret is refused and leaves the request alone', async t => {
  const h = await startServer(t);
  const q = await h.request();
  const r = await h.post('/api/pair/claim', {}, { code: q.code, secret: 'nope' });
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), invalid);
  assert.equal((await h.post('/api/pair/approve', { ...cookie('u_qr_1'), ...SAME }, { code: q.code })).status, 200);
  assert.equal((await h.post('/api/pair/claim', {}, { code: q.code, secret: 'nope' })).status, 400);
  assert.equal((await h.claim(q)).status, 200);
  const fails = h.audit().filter(e => e.ev === 'auth.pair.fail');
  assert.ok(fails.some(e => e.msg === 'secret-invalid'));
  // unknown code
  const r2 = await h.post('/api/pair/claim', {}, { code: 'AAAAAAAA', secret: 'x' });
  assert.deepEqual(await r2.json(), invalid);
  assert.ok(h.audit().some(e => e.ev === 'auth.pair.fail' && e.msg === 'code-invalid'));
});

test('deny: the claim says declined once, then the code is gone; denying an approved request works', async t => {
  const h = await startServer(t);
  let q = await h.request();
  assert.equal((await h.post('/api/pair/deny', { ...cookie('u_qr_1'), ...SAME }, { code: q.code })).status, 200);
  let r = await h.claim(q);
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { error: 'the request was declined', code: 'pair-denied' });
  r = await h.claim(q);
  assert.deepEqual(await r.json(), invalid);

  // another account cannot touch one that is approved by somebody else, nor undo a denial
  q = await h.request();
  await h.post('/api/pair/approve', { ...cookie('u_qr_1'), ...SAME }, { code: q.code });
  assert.equal((await h.post('/api/pair/approve', { ...cookie('u_qr_2'), ...SAME }, { code: q.code })).status, 400);
  assert.equal((await h.post('/api/pair/deny', { ...cookie('u_qr_2'), ...SAME }, { code: q.code })).status, 400);
  assert.equal((await h.get('/api/pair/info?code=' + q.code, cookie('u_qr_2'))).status, 400);
  assert.equal((await h.post('/api/pair/deny', { ...cookie('u_qr_1'), ...SAME }, { code: q.code })).status, 200);
  assert.equal((await (await h.claim(q)).json()).code, 'pair-denied');
  assert.ok(h.audit().some(e => e.ev === 'auth.pair.deny'));
});

test('sign out everywhere and an admin disable void an approval, and only that account\'s', async t => {
  const h = await startServer(t);
  const approved = async uid => {
    const q = await h.request();
    assert.equal((await h.post('/api/pair/approve', { ...cookie(uid), ...SAME }, { code: q.code })).status, 200);
    return q;
  };
  const a = await approved('u_qr_1');
  const other = await approved('u_qr_2');
  assert.equal((await h.post('/api/logout/all', { ...cookie('u_qr_1'), ...SAME })).status, 200);
  let r = await h.claim(a);
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), invalid);
  assert.equal((await h.claim(other)).status, 200);

  const b = await approved('u_qr_2');
  const keep = await approved('u_qr_admin');
  r = await h.post('/api/admin/user/disable', { ...cookie('u_qr_admin'), ...SAME }, { id: 'u_qr_2', disabled: true });
  assert.equal(r.status, 200);
  assert.equal((await h.claim(b)).status, 400);
  assert.equal((await h.claim(keep)).status, 200);
});

test('the 11th request from one address in ten minutes is a 429', async t => {
  const h = await startServer(t);
  for (let i = 0; i < 10; i++) assert.equal((await h.post('/api/pair/request', {}, {})).status, 200, 'request ' + (i + 1));
  const r = await h.post('/api/pair/request', {}, {});
  assert.equal(r.status, 429);
  assert.equal((await r.json()).code, 'locked');
  assert.ok(+r.headers.get('retry-after') > 0);
  // it spent nothing of the password budget
  assert.equal((await h.get('/api/health')).status, 200);
});

test('wrong codes on the signed-in routes pause approve, info and deny', async t => {
  const h = await startServer(t);
  const wrong = i => h.post('/api/pair/approve', { ...cookie('u_qr_1'), ...SAME }, { code: 'AAAAAAA' + 'ABCDEFGH'[i % 8] });
  for (let i = 0; i < 21; i++) assert.equal((await wrong(i)).status, 400, 'guess ' + (i + 1));
  let r = await wrong(0);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).code, 'locked');
  assert.equal((await h.get('/api/pair/info?code=AAAAAAAA', cookie('u_qr_2'))).status, 429);
  assert.equal((await h.post('/api/pair/deny', { ...cookie('u_qr_2'), ...SAME }, { code: 'AAAAAAAA' })).status, 429);
  // the anonymous side is not paused by it: the TV still polls
  const q = await h.request();
  assert.equal((await h.claim(q)).status, 202);
  assert.ok(h.audit().some(e => e.ev === 'auth.throttled' && e.msg === 'pair'));
});

test('the audit log has the approval and the QR sign-in', async t => {
  const h = await startServer(t);
  const q = await h.request('Bedroom TV');
  await h.post('/api/pair/approve', { ...cookie('u_qr_1'), ...SAME }, { code: q.code });
  await h.claim(q);
  const rows = h.audit();
  const ap = rows.find(e => e.ev === 'auth.pair.approve');
  assert.equal(ap.uid, 'u_qr_1');
  assert.equal(ap.msg, 'Bedroom TV');
  const ok = rows.find(e => e.ev === 'auth.pair.ok');
  assert.equal(ok.uid, 'u_qr_1');
  assert.equal(ok.msg, 'qr');
  assert.ok(!JSON.stringify(rows).includes(q.secret));
});
