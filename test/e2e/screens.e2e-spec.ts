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

describe('screen endpoints', () => {
  let parent: string;
  let school: string;
  let admin: string;

  beforeAll(async () => {
    parent = await login('parent@hekaya.local', 'Parent@12345');
    school = await login('school@hekaya.local', 'School@12345');
    admin = await login('admin@hekaya.local', 'Admin@12345');
  });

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
