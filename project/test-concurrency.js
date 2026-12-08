/**
 * Concurrency proof against a RUNNING API (npm run start:dev, after npm run db:seed). Node 18+ (global fetch).
 *   node test-concurrency.js            (API_URL defaults to http://localhost:3000)
 * Three races that would corrupt money or credits in a naive implementation:
 *   1) N+3 parallel "make my story" calls with N credits      -> exactly N succeed, 3 get 402
 *   2) 8 parallel payments of ONE order                       -> credits granted exactly once
 *   3) 8 parallel redemptions of ONE gift code                -> exactly one wins
 *   4) 8 parallel automation claims over 4 pending requests   -> no request is handed out twice
 */
try { require('dotenv').config(); } catch { /* the key can also come from the environment */ }
const API = process.env.API_URL || 'http://localhost:3000';
let failures = 0;
const KEY = process.env.AUTOMATION_API_KEY || '';

async function call(method, path, body, token) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, json };
}
const login = async (email, password) => (await call('POST', '/auth/login', { email, password })).data.accessToken;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!ok) failures++; };

(async () => {
  const parent = await login('parent@hekaya.local', 'Parent@12345');
  const children = (await call('GET', '/children', null, parent)).data;
  const child = children[0];
  const age = new Date().getUTCFullYear() - child.birthYear;
  const template = (await call('GET', `/templates?age=${age}&locale=ar&limit=1`)).data[0];
  const narrator = (await call('GET', '/narrators')).data[0];
  const plans = (await call('GET', '/plans')).data;
  const single = plans.find((p) => p.code === 'single');
  const monthly = plans.find((p) => p.code === 'monthly');

  // ---- 1) credits ----
  const before = (await call('GET', '/credits/balance', null, parent)).data.remaining;
  const burst = await Promise.all(
    Array.from({ length: before + 3 }, () => call('POST', '/requests', { childId: child.id, templateId: template.id, narratorId: narrator.id }, parent)),
  );
  const ok = burst.filter((r) => r.status === 201).length;
  const noCredit = burst.filter((r) => r.status === 402).length;
  const after = (await call('GET', '/credits/balance', null, parent)).data.remaining;
  check('1) credits: exactly N requests succeed', ok === before, `(balance ${before}, succeeded ${ok})`);
  check('1) credits: the other 3 get 402', noCredit === 3, `(got ${noCredit})`);
  check('1) credits: balance is exactly 0, never negative', after === 0, `(balance ${after})`);

  // ---- 2) double payment ----
  const order = (await call('POST', '/orders', { items: [{ planId: single.id, quantity: 1 }] }, parent)).data;
  const pays = await Promise.all(Array.from({ length: 8 }, () => call('POST', `/orders/${order.id}/pay`, {}, parent)));
  const granted = (await call('GET', '/credits/balance', null, parent)).data.remaining;
  check('2) payment: credits granted exactly once', granted === single.storiesIncluded, `(balance ${granted}, expected ${single.storiesIncluded})`);
  check('2) payment: no 5xx', pays.every((r) => r.status < 500), `(statuses ${[...new Set(pays.map((r) => r.status))]})`);

  // ---- 3) gift redemption ----
  const giftOrder = (await call('POST', '/orders', { items: [{ planId: single.id, gift: { recipientName: 'Test Friend' } }] }, parent)).data;
  const paid = (await call('POST', `/orders/${giftOrder.id}/pay`, {}, parent)).data;
  const code = paid.giftCards[0].code;
  const redeems = await Promise.all(Array.from({ length: 8 }, () => call('POST', '/gifts/redeem', { code }, parent)));
  const wins = redeems.filter((r) => r.status === 200).length;
  check('3) gift: exactly one redemption wins', wins === 1, `(wins ${wins}, statuses ${redeems.map((r) => r.status)})`);
  void monthly;

  // ---- 4) automation claims ----
  const admin = await login('admin@hekaya.local', 'Admin@12345');
  const me = (await call('GET', '/users/me', null, parent)).data;
  const made = await Promise.all(Array.from({ length: 4 }, () => call('POST', '/admin/story-requests', { userId: me.id, childId: child.id, templateId: template.id, narratorId: narrator.id }, admin)));
  const claim = () => fetch(API + '/automation/claim', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-automation-key': KEY }, body: JSON.stringify({ stage: 'script', limit: 2 }) }).then((r) => r.json());
  const claims = await Promise.all(Array.from({ length: 8 }, claim));
  const ids = claims.flatMap((c) => (c.data?.items ?? []).map((i) => i.requestId));
  check('4) claims: no request is handed out twice', ids.length > 0 && new Set(ids).size === ids.length, `(handed out ${ids.length}, distinct ${new Set(ids).size})`);
  check('4) claims: our 4 new requests all went to somebody', made.every((m) => ids.includes(m.data?.id)), `(created ${made.map((m) => m.data?.id)})`);
  // clean up: fail + cancel what this test claimed
  for (const id of ids) {
    await fetch(API + `/automation/requests/${id}/fail`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-automation-key': KEY }, body: JSON.stringify({ reason: 'concurrency test cleanup' }) });
    await call('POST', `/production/requests/${id}/cancel`, {}, admin);
  }

  console.log(failures === 0 ? '\nAll concurrency checks passed.' : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
