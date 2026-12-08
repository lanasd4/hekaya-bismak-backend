import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

/**
 * Runs against a RUNNING API with seeded data (see test/README.md).
 * Covers the endpoints added for the school, library, account and admin screens.
 */
const API = process.env.API_URL || 'http://localhost:3000';

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(API + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null;
  return { status: res.status, data: json?.data, meta: json?.meta, text };
}

const login = async (email: string, password: string): Promise<string> => (await call('POST', '/auth/login', undefined, { email, password })).data.accessToken;

let parent: string;
let school: string;
let admin: string;
let editor: string;

beforeAll(async () => {
  parent = await login('parent@hekaya.local', 'Parent@12345');
  school = await login('school@hekaya.local', 'School@12345');
  admin = await login('admin@hekaya.local', 'Admin@12345');
  editor = await login('editor@hekaya.local', 'Editor@12345');
});

describe('screen endpoints', () => {

  it('previews a story without spending a credit', async () => {
    const before = (await call('GET', '/credits/balance', parent)).data.remaining;
    const childId = (await call('GET', '/children', parent)).data[0].id;
    const templates = (await call('GET', '/templates?limit=50')).data;
    const narratorId = (await call('GET', '/narrators')).data[0].id;
    const previews = await Promise.all(templates.map((t: { id: number }) => call('POST', '/requests/preview', parent, { childId, templateId: t.id, narratorId })));
    const ok = previews.find((p) => p.status === 200);
    expect(ok?.data.title).toBeDefined();
    expect(ok?.text).not.toContain('{{');
    expect((await call('GET', '/credits/balance', parent)).data.remaining).toBe(before);
  });

  it('has the purchased and gifted library tabs', async () => {
    const res = await call('GET', '/library?status=gifted', parent);
    expect(res.status).toBe(200);
    expect(res.meta.counts).toHaveProperty('purchased');
    expect(res.meta.counts).toHaveProperty('gifted');
  });

  it('creates, serves and disables a class link', async () => {
    let org = (await call('GET', '/schools/mine', school)).data[0];
    if (!org) org = (await call('POST', '/schools', school, { name: 'Test School', type: 'school' })).data;
    await call('POST', `/manage/schools/${org.id}/approve`, admin);
    const room = (await call('POST', `/schools/${org.id}/classrooms`, school, { name: 'Class A' })).data;

    const { code } = (await call('POST', `/classrooms/${room.id}/link`, school)).data;
    const open = await call('GET', `/class/${code}`);
    expect(open.data.classroom).toBe('Class A');
    expect((await call('GET', `/classrooms/${room.id}/cards.html`, school)).text).toContain('Class A');
    expect((await call('GET', `/classrooms/${room.id}/cards.html`, parent)).status).toBe(403);

    await call('DELETE', `/classrooms/${room.id}/link`, school);
    expect((await call('GET', `/class/${code}`)).status).toBe(404);
  });

  it('shows admin tables to the admin only', async () => {
    for (const path of ['/admin/orders', '/admin/subscriptions', '/admin/gifts']) {
      expect((await call('GET', path, admin)).status).toBe(200);
      expect((await call('GET', path, parent)).status).toBe(403);
    }
    const stats = (await call('GET', '/admin/stats', admin)).data;
    expect(stats).toHaveProperty('activeUsers30d');
    expect(stats).toHaveProperty('latestOrders');
  });

  it('exports and then deletes an account', async () => {
    const email = `e2e-${Date.now()}@test.local`;
    const password = 'E2e-Password-123';
    const registered = await call('POST', '/auth/register', undefined, { email, password, name: 'E2E User', role: 'parent' });
    expect(registered.status).toBe(201);
    const token = registered.data.accessToken;

    expect((await call('GET', '/users/me/export', token)).data.account.email).toBe(email);
    expect((await call('DELETE', '/users/me', token, { password: 'wrong' })).status).toBe(403);
    expect((await call('DELETE', '/users/me', token, { password })).status).toBe(200);
    expect((await call('GET', '/users/me', token)).status).toBe(401);
    expect((await call('POST', '/auth/login', undefined, { email, password })).status).toBe(401);
  });

  it('sells a family plan with a monthly quota shared by the children', async () => {
    const plan = (await call('GET', '/plans')).data.find((p: { code: string }) => p.code === 'family-monthly');
    // a new family each run: buying again only extends an existing subscription
    const account = { email: `family-${Date.now()}@test.local`, password: 'E2e-Password-123', name: 'E2E Family', role: 'parent' };
    const parent = (await call('POST', '/auth/register', undefined, account)).data.accessToken;
    const child = (await call('POST', '/children', parent, { name: 'Sami', birthYear: new Date().getUTCFullYear() - 6, gender: 'boy', parentalConsent: true })).data;
    expect((await call('POST', '/orders', parent, { items: [{ planId: plan.id, childId: child.id }] })).status).toBe(400);

    const order = (await call('POST', '/orders', parent, { items: [{ planId: plan.id }] })).data;
    expect((await call('POST', `/orders/${order.id}/pay`, parent, {})).status).toBe(200);

    expect((await call('GET', '/credits/balance', parent)).data.remaining).toBe(4);
    const summary = (await call('GET', '/library/summary', parent)).data;
    expect(summary.plan.isFamily).toBe(true);
    expect(summary.monthlyQuota).toMatchObject({ used: 0, granted: 4 });
  });

  it('serves the dashboard overview and tables to the admin only', async () => {
    for (const path of ['/admin/overview', '/admin/overview?period=week', '/admin/overview?period=year', '/admin/story-requests?type=family', '/admin/stories?linkStatus=active', '/admin/accounts?type=school', '/admin/subscriptions?search=a', '/admin/gifts', '/admin/plans?type=school', '/admin/settings']) {
      expect([path, (await call('GET', path, admin)).status]).toEqual([path, 200]);
      expect([path, (await call('GET', path, parent)).status]).toEqual([path, 403]);
    }
    const overview = (await call('GET', '/admin/overview', admin)).data;
    expect(overview).toHaveProperty('listening.completionRate');
    const account = (await call('GET', '/admin/accounts?search=parent@hekaya', admin)).data[0];
    expect(account).toHaveProperty('credits.remaining');
    expect(account).not.toHaveProperty('passwordHash');
  });

  it('sends an announcement to parents', async () => {
    const res = await call('POST', '/admin/announcements', admin, { title: 'E2E notice', body: 'Hello families', audience: 'parents' });
    expect(res.data.recipients).toBeGreaterThan(0);
    expect((await call('GET', '/notifications', parent)).text).toContain('E2E notice');
  });

  it('turns gifting off and on again', async () => {
    const plan = (await call('GET', '/plans')).data.find((p: { code: string }) => p.code === 'single');
    const gift = { items: [{ planId: plan.id, gift: { recipientName: 'A friend' } }] };
    await call('PATCH', '/admin/settings', admin, { allowStoryGifting: false });
    expect((await call('POST', '/orders', parent, gift)).status).toBe(403);
    await call('PATCH', '/admin/settings', admin, { allowStoryGifting: true });
    expect((await call('POST', '/orders', parent, gift)).status).toBe(201);
  });

  it('deletes an unused package', async () => {
    const created = (await call('POST', '/manage/plans', admin, { code: `e2e-${Date.now()}`, kind: 'single_story', name: 'E2E plan', price: 1 })).data;
    expect((await call('DELETE', `/admin/plans/${created.id}`, admin)).data.deleted).toBe(true);
  });

  it('publishes the privacy policy', async () => {
    expect((await call('GET', '/privacy')).data.deletedChildPurgeDays).toBe(30);
  });
});


// ====================================================================================================================
// The production line: pending -> generating_script -> script_review -> generating_media -> media_review -> published
// ====================================================================================================================
const KEY = process.env.AUTOMATION_API_KEY ?? '';
const prisma = new PrismaClient();
afterAll(() => prisma.$disconnect());

async function automation(method: string, path: string, body?: unknown, form?: FormData) {
  const res = await fetch(API + path, { method, headers: { 'x-automation-key': KEY, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, json };
}

const SCRIPT = 'كان يا ما كان طفلٌ صغير يحب المغامرات، وفي ليلة هادئة وجد خريطة تدله على كنز من الحكايات الجميلة. '.repeat(2);
const wav = () => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(2000)]);
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500)]);
const mediaForm = () => {
  const f = new FormData();
  f.append('audio', new Blob([wav()], { type: 'audio/wav' }), 'story.wav');
  f.append('cover', new Blob([png()], { type: 'image/png' }), 'cover.png');
  f.append('durationSeconds', '120');
  return f;
};

/** Takes the next request of a stage; any OTHER request found on the way (left by other tests) is failed and cancelled. */
async function claimMine(stage: 'script' | 'media', requestId: number) {
  for (let i = 0; i < 20; i++) {
    const c = await automation('POST', '/automation/claim', { stage, limit: 5 });
    for (const it of (c.data?.items ?? []).filter((x: { requestId: number }) => x.requestId !== requestId)) {
      await automation('POST', `/automation/requests/${it.requestId}/fail`, { reason: 'e2e cleanup of an unrelated request' });
      await call('POST', `/production/requests/${it.requestId}/cancel`, editor, {});
    }
    const mine = (c.data?.items ?? []).find((x: { requestId: number }) => x.requestId === requestId);
    if (mine) return mine;
  }
  throw new Error(`request ${requestId} was never claimed`);
}

async function adminRequest(extra: Record<string, unknown> = {}) {
  const me = (await call('GET', '/users/me', parent)).data;
  const childId = (await call('GET', '/children', parent)).data[0].id;
  const template = (await call('GET', '/templates?limit=50')).data[0];
  const narratorId = (await call('GET', '/narrators')).data[0].id;
  const res = await call('POST', '/admin/story-requests', admin, { userId: me.id, childId, templateId: template.id, narratorId, ...extra });
  return { res, childId, templateId: template.id, narratorId, userId: me.id as number };
}

const status = async (id: number) => (await call('GET', `/production/requests/${id}`, editor)).data;

describe('production line (n8n + reviewers)', () => {
  // the credit tests need credits, and the concurrency test leaves the demo parent with none
  beforeAll(async () => {
    const me = (await call('GET', '/users/me', parent)).data;
    await prisma.credit.create({ data: { userId: me.id, source: 'admin_grant', granted: 3 } });
  });

  it('needs the service key and ignores a user login', async () => {
    expect((await fetch(API + '/automation/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"stage":"script"}' })).status).toBe(401);
    expect((await call('POST', '/automation/claim', parent, { stage: 'script' })).status).toBe(401);
  });

  it('an admin makes a story for a user without spending the credit', async () => {
    const before = (await call('GET', '/credits/balance', parent)).data.remaining;
    const { res } = await adminRequest();
    expect(res.status).toBe(201);
    expect(res.data.status).toBe('pending');
    expect((await call('GET', '/credits/balance', parent)).data.remaining).toBe(before);
    expect((await call('POST', '/admin/story-requests', parent, {})).status).toBe(403);
    await call('POST', `/production/requests/${res.data.id}/cancel`, editor, {});
  });

  it('a failed request keeps its stage and reason, can be retried, and a cancel returns the credit', async () => {
    const before = (await call('GET', '/credits/balance', parent)).data.remaining;
    const { res } = await adminRequest({ spendCredit: true });
    const id = res.data.id as number;
    expect((await call('GET', '/credits/balance', parent)).data.remaining).toBe(before - 1);

    await claimMine('script', id);
    const failed = await automation('POST', `/automation/requests/${id}/fail`, { reason: 'The text service returned an error' });
    expect(failed.data).toMatchObject({ status: 'failed', failedStage: 'script' });
    expect(await status(id)).toMatchObject({ status: 'failed', failedStage: 'script', failureReason: 'The text service returned an error' });

    expect((await call('POST', `/production/requests/${id}/retry`, editor, {})).status).toBe(200);
    expect((await status(id)).status).toBe('pending'); // back to the stage that failed
    expect((await call('POST', `/production/requests/${id}/retry`, editor, {})).status).toBe(409); // only a failed request

    await claimMine('script', id);
    await automation('POST', `/automation/requests/${id}/fail`, { reason: 'again' });
    expect((await call('POST', `/production/requests/${id}/cancel`, editor, { reason: 'Could not be generated' })).status).toBe(200);
    expect((await status(id)).status).toBe('cancelled');
    expect((await call('GET', '/credits/balance', parent)).data.remaining).toBe(before); // the credit came back
  });

  it('a parent can cancel a pending request (credit back) but not one that is being generated', async () => {
    const before = (await call('GET', '/credits/balance', parent)).data.remaining;
    const childId = (await call('GET', '/children', parent)).data[0].id;
    const template = (await call('GET', '/templates?limit=50')).data[0];
    const narratorId = (await call('GET', '/narrators')).data[0].id;
    const mk = async () => (await call('POST', '/requests', parent, { childId, templateId: template.id, narratorId })).data.id as number;

    const a = await mk();
    expect((await call('POST', `/requests/${a}/cancel`, parent, {})).status).toBe(200);
    expect((await call('GET', '/credits/balance', parent)).data.remaining).toBe(before);

    const b = await mk();
    await claimMine('script', b);
    expect((await call('POST', `/requests/${b}/cancel`, parent, {})).status).toBe(409);
    await automation('POST', `/automation/requests/${b}/fail`, { reason: 'e2e' });
    await call('POST', `/production/requests/${b}/cancel`, editor, {});
  });

  it('hands a request to another run after the lease, and fails it after too many attempts', async () => {
    const { res } = await adminRequest();
    const id = res.data.id as number;
    const first = await claimMine('script', id);
    expect(first.attempt).toBe(1);

    // the run vanished: the lease is over
    await prisma.$executeRawUnsafe(`UPDATE story_requests SET claimed_at = now() - interval '30 minutes' WHERE id = ${id}`);
    const second = await claimMine('script', id);
    expect(second.attempt).toBe(2);

    await prisma.$executeRawUnsafe(`UPDATE story_requests SET claimed_at = now() - interval '30 minutes', attempts = 5 WHERE id = ${id}`);
    await automation('POST', '/automation/claim', { stage: 'script' }); // sweeps the exhausted ones
    expect(await status(id)).toMatchObject({ status: 'failed', failedStage: 'script' });
    await call('POST', `/production/requests/${id}/cancel`, editor, {});
  });

  it('limits how many times the script can be regenerated', async () => {
    const { res } = await adminRequest();
    const id = res.data.id as number;
    for (let i = 1; i <= 3; i++) {
      await claimMine('script', id);
      expect((await automation('POST', `/automation/requests/${id}/script`, { text: SCRIPT })).status).toBe(200);
      expect((await call('POST', `/production/requests/${id}/script/regenerate`, editor, { note: `change ${i}` })).status).toBe(200);
    }
    await claimMine('script', id);
    await automation('POST', `/automation/requests/${id}/script`, { text: SCRIPT });
    const fourth = await call('POST', `/production/requests/${id}/script/regenerate`, editor, { note: 'once more' });
    expect(fourth.status).toBe(409);
    expect((await status(id)).regenerationsLeft.script).toBe(0);
    await call('POST', `/production/requests/${id}/cancel`, editor, {});
  });

  it('refuses moves that do not fit the status', async () => {
    const { res } = await adminRequest();
    const id = res.data.id as number;
    expect((await call('POST', `/production/requests/${id}/script/approve`, editor, {})).status).toBe(409); // still pending
    expect((await call('POST', `/production/requests/${id}/media/approve`, editor, {})).status).toBe(409);
    expect((await automation('POST', `/automation/requests/${id}/script`, { text: SCRIPT })).status).toBe(409); // not claimed
    await call('POST', `/production/requests/${id}/cancel`, editor, {});
  });

  it('turns a sample request into a public home page sample story', async () => {
    const template = (await call('GET', '/templates?limit=50')).data[0];
    const narratorId = (await call('GET', '/narrators')).data[0].id;
    const created = await call('POST', '/admin/sample-requests', admin, { heroName: 'Layla', gender: 'girl', templateId: template.id, narratorId, city: 'Amman' });
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({ status: 'pending', kind: 'sample' });
    const id = created.data.id as number;

    const claim = await claimMine('script', id);
    expect(claim.personalization.child_name).toBe('Layla');
    await automation('POST', `/automation/requests/${id}/script`, { text: SCRIPT });
    expect((await call('POST', `/production/requests/${id}/script/approve`, editor, {})).status).toBe(200);
    await claimMine('media', id);
    expect((await automation('POST', `/automation/requests/${id}/media`, undefined, mediaForm())).status).toBe(200);

    const before = (await call('GET', '/samples')).data.length;
    expect((await call('POST', `/production/requests/${id}/media/approve`, editor, {})).status).toBe(200);
    const samples = (await call('GET', '/samples')).data as { audioUrl: string; coverUrl: string }[];
    expect(samples.length).toBe(before + 1);
    const added = samples.find((x) => x.audioUrl.includes('/uploads/showcase/'));
    expect(added).toBeDefined();
    expect((await fetch(API + added!.audioUrl)).status).toBe(200); // public file
    expect((await fetch(API + added!.coverUrl)).status).toBe(200);
    expect((await status(id)).status).toBe('published');
  });
});
