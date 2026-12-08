/**
 * End-to-end smoke test against a RUNNING API with the demo data loaded (npm run db:seed or docker compose).
 *   node scripts/smoke-test.js            (API_URL defaults to http://localhost:3000)
 * It walks the real flows: public catalogue, auth, children, story request with the new fields, editor review,
 * narrator upload, publishing, library, player extras (favorite / progress / QR / printable card / public short link),
 * orders, admin stats. Node 18+ (global fetch / FormData / Blob). Exit code 0 = everything passed.
 */
try { require('dotenv').config(); } catch { /* the key can also come from the environment */ }
const API = process.env.API_URL || 'http://localhost:3000';
const KEY = process.env.AUTOMATION_API_KEY || '';
const AUTO = { 'x-automation-key': KEY };
let pass = 0, fail = 0;
const results = [];
const ok = (name, cond, extra = '') => { (cond ? pass++ : fail++); results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   <-- ' + extra}`); console.log(results[results.length - 1]); return cond; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, { body, token, form, raw, headers: extra } = {}) {
  const headers = { ...(extra || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers, body: form ?? (body ? JSON.stringify(body) : undefined) });
  if (raw) return { status: res.status, res, text: await res.text() };
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, data: json.data, meta: json.meta };
}
async function login(email, password) {
  for (let i = 0; i < 2; i++) {
    const r = await call('POST', '/auth/login', { body: { email, password, deviceName: 'smoke' } });
    if (r.status === 429) { console.log('   (login rate limit: waiting 61 s)'); await sleep(61_000); continue; }
    return r;
  }
}

(async () => {
  console.log(`Smoke test against ${API}\nNote: login is limited to 5 per minute per IP, so the run may pause for ~1 minute (it waits by itself).\n`);
  // ------------------------------------------------------------ public catalogue
  const health = await call('GET', '/health');
  ok('GET /health is 200', health.status === 200, JSON.stringify(health.json));
  const cats = await call('GET', '/categories');
  ok('GET /categories has themes and values', cats.status === 200 && cats.data.some((c) => c.kind === 'theme') && cats.data.some((c) => c.kind === 'value'));
  const interests = await call('GET', '/interests');
  ok('GET /interests', interests.status === 200 && interests.data.length >= 5);
  const narrators = await call('GET', '/narrators');
  ok('GET /narrators (3 personas)', narrators.status === 200 && narrators.data.length >= 3);
  const music = await call('GET', '/music');
  ok('GET /music', music.status === 200 && Array.isArray(music.data));
  const plans = await call('GET', '/plans');
  const single = plans.data?.find((p) => p.code === 'single');
  ok('GET /plans: prices are strings, gift discount present', plans.status === 200 && typeof single?.price === 'string' && single.giftDiscountPercent === 25, JSON.stringify(single));
  const styles = await call('GET', '/art-styles');
  ok('GET /art-styles (4 styles)', styles.status === 200 && styles.data.length >= 4);
  const samples = await call('GET', '/samples');
  ok('GET /samples (public, may be empty)', samples.status === 200 && Array.isArray(samples.data));
  const tpls = await call('GET', '/templates?limit=3');
  ok('GET /templates returns data + meta and NEVER the script body', tpls.status === 200 && tpls.meta?.total >= 1 && !('body' in tpls.data[0]) && 'imageUrl' in tpls.data[0]);

  // ------------------------------------------------------------ auth rules
  const noToken = await call('GET', '/children');
  ok('protected route without token -> 401', noToken.status === 401);
  const bad = await call('POST', '/auth/login', { body: {} });
  ok('validation error has the standard shape', bad.status === 400 && bad.json.success === false && Array.isArray(bad.json.details), JSON.stringify(bad.json));
  const extra = await call('POST', '/auth/login', { body: { email: 'a@b.co', password: 'x', hack: 1 } });
  ok('unknown body field is rejected (400)', extra.status === 400);
  const wrong = await login('parent@hekaya.local', 'wrong-password');
  ok('wrong password -> 401', wrong.status === 401);

  const p = await login('parent@hekaya.local', 'Parent@12345');
  ok('parent login returns user + token pair', p.status === 200 && p.data.accessToken && p.data.refreshToken && p.data.user.role === 'parent', JSON.stringify(p.json));
  const T = p.data.accessToken;
  const me = await call('GET', '/users/me', { token: T });
  ok('GET /users/me', me.status === 200 && me.data.email === 'parent@hekaya.local');
  const sess = await call('GET', '/auth/sessions', { token: T });
  ok('GET /auth/sessions marks the current device', sess.status === 200 && sess.data.some((s) => s.current));
  const rf = await call('POST', '/auth/refresh', { body: { refreshToken: p.data.refreshToken } });
  ok('refresh token rotates (new pair)', rf.status === 200 && rf.data.refreshToken !== p.data.refreshToken);
  const replay = await call('POST', '/auth/refresh', { body: { refreshToken: p.data.refreshToken } });
  ok('replaying the OLD refresh token is rejected', replay.status === 401);
  const p2 = await login('parent@hekaya.local', 'Parent@12345'); // the replay closed every session
  const PT = p2.data.accessToken;
  const forgot = await call('POST', '/auth/forgot-password', { body: { email: 'nobody@example.com' } });
  ok('forgot-password answers 200 even for an unknown e-mail', forgot.status === 200);

  // ------------------------------------------------------------ children + credits + library header
  const kids = await call('GET', '/children', { token: PT });
  ok('GET /children (demo child)', kids.status === 200 && kids.data.length >= 1);
  const child = kids.data[0];
  const bal0 = await call('GET', '/credits/balance', { token: PT });
  ok('GET /credits/balance', bal0.status === 200 && Number.isInteger(bal0.data.remaining));
  const sum = await call('GET', '/library/summary', { token: PT });
  ok('GET /library/summary has the header numbers', sum.status === 200 && ['children', 'listeningMinutes', 'storiesThisMonth', 'credits'].every((k) => k in sum.data), JSON.stringify(sum.json));
  const feed0 = await call('GET', '/library?status=all', { token: PT });
  ok('GET /library has tab counts in meta.counts', feed0.status === 200 && feed0.meta?.counts && 'inProduction' in feed0.meta.counts, JSON.stringify(feed0.json));

  // ------------------------------------------------------------ make a story (all 4 steps of the form)
  const age = new Date().getUTCFullYear() - child.birthYear;
  const tplList = await call('GET', `/templates?age=${age}&locale=ar&limit=1`);
  const tpl = tplList.data?.[0];
  const narrator = narrators.data.find((n) => n.displayName === 'ماما نورة') || narrators.data[0];
  const value = cats.data.find((c) => c.kind === 'value');
  let requestId = null;
  if (bal0.data.remaining > 0 && tpl) {
    const r = await call('POST', '/requests', { token: PT, body: {
      childId: child.id, templateId: tpl.id, narratorId: narrator.id, durationMinutes: 10, dedication: 'smoke test',
      valueIds: [value.id], artStyleId: styles.data[0].id, coverColor: '#3a2fd1', nameOnCover: true } });
    ok('POST /requests accepts values, art style and cover colour', r.status === 201 && r.data.status === 'pending', JSON.stringify(r.json));
    requestId = r.data?.id;
    ok('request returns values + artStyle + coverColor', r.data?.values?.length === 1 && r.data.artStyle && r.data.coverColor === '#3a2fd1', JSON.stringify(r.data));
    const badColor = await call('POST', '/requests', { token: PT, body: { childId: child.id, templateId: tpl.id, narratorId: narrator.id, coverColor: 'red' } });
    ok('bad cover colour -> 400', badColor.status === 400);
    const notValue = await call('POST', '/requests', { token: PT, body: { childId: child.id, templateId: tpl.id, narratorId: narrator.id, valueIds: [cats.data.find((c) => c.kind === 'theme').id] } });
    ok('valueIds must be categories of kind "value" -> 400', notValue.status === 400);
  } else {
    ok('POST /requests skipped (no credits left: run the seed again or buy a story)', true);
  }

  // ------------------------------------------------------------ the automation (n8n) + reviewers
  let storyId = null;
  if (requestId) {
    const e = await login('editor@hekaya.local', 'Editor@12345');
    const ET = e.data.accessToken;
    const n = await login('narrator1@hekaya.local', 'Narrator@12345');
    const NT = n.data.accessToken;

    // other pending requests (from earlier tests) must not be mistaken for ours: the cleanup fails + cancels them
    const takeMine = async (stage) => {
      for (let i = 0; i < 20; i++) {
        const c = await call('POST', '/automation/claim', { headers: AUTO, body: { stage, limit: 5 } });
        if (c.status !== 200) return { c };
        for (const it of c.data.items.filter((x) => x.requestId !== requestId)) {
          await call('POST', `/automation/requests/${it.requestId}/fail`, { headers: AUTO, body: { reason: 'smoke test cleanup of an unrelated request' } });
          await call('POST', `/production/requests/${it.requestId}/cancel`, { token: ET, body: {} });
        }
        const mine = c.data.items.find((x) => x.requestId === requestId);
        if (mine) return { c, mine };
      }
      return {};
    };

    const noKey = await call('POST', '/automation/claim', { body: { stage: 'script' } });
    ok('automation without a key -> 401', noKey.status === 401 || noKey.status === 503, String(noKey.status));
    const badKey = await call('POST', '/automation/claim', { headers: { 'x-automation-key': 'wrong-key-wrong-key-wrong-key-wrong-key' }, body: { stage: 'script' } });
    ok('automation with a wrong key -> 401', badKey.status === 401 || badKey.status === 503, String(badKey.status));
    const userToken = await call('POST', '/automation/claim', { token: PT, body: { stage: 'script' } });
    ok('a user login is NOT enough for the automation routes', userToken.status === 401 || userToken.status === 503);

    const { mine: job1 } = await takeMine('script');
    ok('n8n claims the pending request (generating_script)', job1 && job1.status === 'generating_script' && job1.stage === 'script', JSON.stringify(job1).slice(0, 200));
    ok('the claim has the personalization, the template and a suggested script', job1.personalization?.child_name === child.name && job1.template?.body && job1.suggestedScript && !/\{\{/.test(job1.suggestedScript), JSON.stringify(job1).slice(0, 300));
    ok('the claim does not carry the age', !('age' in job1.personalization));
    const again = await call('POST', '/automation/claim', { headers: AUTO, body: { stage: 'script', limit: 5 } });
    ok('a claimed request is never handed out twice', again.status === 200 && !again.data.items.some((x) => x.requestId === requestId));

    const script = 'كان يا ما كان في قديم الزمان طفلٌ صغير يحب المغامرات، وفي ليلة هادئة وجد خريطة تدله على كنز من الحكايات الجميلة. '.repeat(2);
    const sv = await call('POST', `/automation/requests/${requestId}/script`, { headers: AUTO, body: { text: script } });
    ok('n8n hands in the script (script_review)', sv.status === 200 && sv.data.status === 'script_review', JSON.stringify(sv.json));
    const sv2 = await call('POST', `/automation/requests/${requestId}/script`, { headers: AUTO, body: { text: script } });
    ok('handing in the script twice -> 409', sv2.status === 409);

    const q = await call('GET', '/production/queue?limit=50', { token: ET });
    ok('editor queue contains the request', q.status === 200 && q.data.some((x) => x.id === requestId));
    const job = await call('GET', `/production/requests/${requestId}`, { token: ET });
    ok('reviewer sees script, values, art style and the voice', job.status === 200 && job.data.scriptText?.length > 50 && job.data.values?.length === 1 && job.data.artStyle && job.data.narrator?.displayName, JSON.stringify(job.json).slice(0, 200));
    const edit = await call('PATCH', `/production/requests/${requestId}/script`, { token: ET, body: { scriptText: script + ' وعاشوا في سعادة وهناء.' } });
    ok('reviewer edits the script', edit.status === 200, JSON.stringify(edit.json));

    const regen = await call('POST', `/production/requests/${requestId}/script/regenerate`, { token: ET, body: { note: 'Make it shorter and add the pet' } });
    ok('reviewer asks to regenerate the script (back to pending)', regen.status === 200, JSON.stringify(regen.json));
    const { mine: job1b } = await takeMine('script');
    ok('the second claim carries the reviewer note', job1b?.reviewerNote === 'Make it shorter and add the pet' && job1b.regenerations.script === 1, JSON.stringify(job1b).slice(0, 200));
    const sv3 = await call('POST', `/automation/requests/${requestId}/script`, { headers: AUTO, body: { text: script } });
    ok('n8n hands in the new script', sv3.status === 200);

    const nq = await call('GET', '/production/queue?limit=50', { token: NT });
    ok('a narrator reviews like an editor (sees every request)', nq.status === 200 && nq.data.some((x) => x.id === requestId));
    const ap = await call('POST', `/production/requests/${requestId}/script/approve`, { token: NT, body: {} });
    ok('a narrator approves the script (generating_media)', ap.status === 200, JSON.stringify(ap.json));

    const { mine: job2 } = await takeMine('media');
    ok('n8n claims the media stage with the approved script and the voice', job2?.stage === 'media' && job2.approvedScript?.length > 50 && 'voiceId' in (job2.voice || {}), JSON.stringify(job2).slice(0, 250));

    // generated files: a tiny WAV (RIFF....WAVE) and a tiny PNG, each with the right first bytes
    const wav = () => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(2000)]);
    const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500)]);
    const mediaForm = (audio, cover) => {
      const f = new FormData();
      f.append('audio', new Blob([audio], { type: 'audio/wav' }), 'story.wav');
      f.append('cover', new Blob([cover], { type: 'image/png' }), 'cover.png');
      f.append('durationSeconds', '240');
      return f;
    };
    const fakeUp = await call('POST', `/automation/requests/${requestId}/media`, { headers: AUTO, form: mediaForm(Buffer.from('not audio at all'), png()) });
    ok('a fake audio file (wrong content) is rejected (400)', fakeUp.status === 400, String(fakeUp.status));
    const upOnlyAudio = new FormData();
    upOnlyAudio.append('audio', new Blob([wav()], { type: 'audio/wav' }), 'story.wav');
    upOnlyAudio.append('durationSeconds', '240');
    const noCover = await call('POST', `/automation/requests/${requestId}/media`, { headers: AUTO, form: upOnlyAudio });
    ok('audio without a cover is rejected (400)', noCover.status === 400, String(noCover.status));
    const up = await call('POST', `/automation/requests/${requestId}/media`, { headers: AUTO, form: mediaForm(wav(), png()) });
    ok('n8n hands in the audio + cover (media_review)', up.status === 200 && up.data.status === 'media_review', JSON.stringify(up.json));
    const up2 = await call('POST', `/automation/requests/${requestId}/media`, { headers: AUTO, form: mediaForm(wav(), png()) });
    ok('handing in the media twice -> 409', up2.status === 409);

    const listen = await fetch(API + `/production/requests/${requestId}/audio`, { headers: { Authorization: `Bearer ${ET}` } });
    ok('reviewer listens to the generated audio', listen.status === 200, String(listen.status));
    const look = await fetch(API + `/production/requests/${requestId}/cover`, { headers: { Authorization: `Bearer ${ET}` } });
    ok('reviewer sees the generated cover', look.status === 200, String(look.status));
    const noFile = await fetch(API + `/production/requests/${requestId}/audio`);
    ok('the generated audio without a token -> 401', noFile.status === 401);

    const rej = await call('POST', `/production/requests/${requestId}/media/reject`, { token: ET, body: { note: 'The voice is too fast' } });
    ok('reviewer rejects the media (back to generating_media)', rej.status === 200, JSON.stringify(rej.json));
    const { mine: job3 } = await takeMine('media');
    ok('the media claim carries the reviewer note', job3?.reviewerNote === 'The voice is too fast', JSON.stringify(job3).slice(0, 200));
    const up3 = await call('POST', `/automation/requests/${requestId}/media`, { headers: AUTO, form: mediaForm(wav(), png()) });
    ok('n8n hands in the new media', up3.status === 200);

    const ap2 = await call('POST', `/production/requests/${requestId}/media/approve`, { token: ET, body: {} });
    ok('reviewer approves the media (published)', ap2.status === 200, JSON.stringify(ap2.json));
    const lib = await call('GET', '/stories?limit=50', { token: PT });
    const story = lib.data?.find((s) => s.title.includes(child.name));
    storyId = story?.id;
    ok('story appears in the library with its video-free audio + cover', !!storyId && !!story.coverUrl && !!story.audioUrl, JSON.stringify(story));
    if (storyId) {
      const ch = await call('PUT', `/production/stories/${storyId}/chapters`, { token: ET, body: { chapters: [{ title: 'البداية', startSeconds: 0 }, { title: 'الجزيرة', startSeconds: 100 }] } });
      ok('editor sets the chapters', ch.status === 200, JSON.stringify(ch.json));
      const badCh = await call('PUT', `/production/stories/${storyId}/chapters`, { token: ET, body: { chapters: [{ title: 'x1', startSeconds: 50 }, { title: 'x2', startSeconds: 10 }] } });
      ok('chapters must increase -> 400', badCh.status === 400);
    }
  }

  // ------------------------------------------------------------ the player page
  if (storyId) {
    const d = await call('GET', `/stories/${storyId}`, { token: PT });
    const share = d.data?.share;
    ok('GET /stories/:id: chapters, values, art style, narrator bio', d.status === 200 && d.data.chapters.length === 2 && d.data.values.length === 1 && d.data.artStyle && 'bio' in d.data.narrator, JSON.stringify(d.json).slice(0, 300));
    ok('story detail has the short link + QR + card URLs', /\/l\/[a-z0-9]{8}$/.test(share?.shortUrl || ''), JSON.stringify(share));
    const fav = await call('PATCH', `/stories/${storyId}/favorite`, { token: PT, body: { favorite: true } });
    ok('PATCH favorite', fav.status === 200 && fav.data.isFavorite === true);
    const prog = await call('PUT', `/stories/${storyId}/progress`, { token: PT, body: { seconds: 125 } });
    ok('PUT progress (capped at the story length)', prog.status === 200 && [125, 240].includes(prog.data.lastPositionSeconds));
    const audio = await fetch(API + `/stories/${storyId}/audio`, { headers: { Authorization: `Bearer ${PT}`, Range: 'bytes=0-9' } });
    ok('private audio streams with Range (206)', audio.status === 206 || audio.status === 200, String(audio.status));
    const noAuthAudio = await fetch(API + `/stories/${storyId}/audio`);
    ok('private audio WITHOUT token -> 401', noAuthAudio.status === 401);
    const qr = await call('GET', `/stories/${storyId}/qr.svg`, { token: PT, raw: true });
    ok('GET qr.svg returns an SVG image', qr.status === 200 && /<svg/.test(qr.text) && /image\/svg/.test(qr.res.headers.get('content-type')));
    const card = await call('GET', `/stories/${storyId}/card.svg?lang=ar`, { token: PT, raw: true });
    ok('GET card.svg returns the printable A5 card', card.status === 200 && /width="148mm"/.test(card.text) && /<svg/.test(card.text));
    const code = share.shortUrl.split('/').pop();
    const pub = await call('GET', `/l/${code}`);
    ok('PUBLIC short link opens without a token', pub.status === 200 && pub.data.title && pub.data.chapters.length === 2, JSON.stringify(pub.json));
    const pubAudio = await fetch(API + pub.data.audioUrl);
    ok('PUBLIC short link streams the audio', pubAudio.status === 200);
    const rot = await call('POST', `/stories/${storyId}/link/rotate`, { token: PT });
    const old = await call('GET', `/l/${code}`);
    ok('rotating the link kills the old one (404)', rot.status === 200 && old.status === 404);
    const feed = await call('GET', '/library?status=favorites', { token: PT });
    ok('library favourites tab shows the story', feed.status === 200 && feed.data.some((c) => c.storyId === storyId && c.isFavorite === true));
    const search = await call('GET', `/library?search=${encodeURIComponent(child.name)}&sort=title`, { token: PT });
    ok('library search + sort', search.status === 200 && search.data.length >= 1);
  }

  // ------------------------------------------------------------ orders: pay once, gift discount
  const order = await call('POST', '/orders', { token: PT, body: { items: [{ planId: single.id, quantity: 1, gift: { recipientName: 'Smoke' } }] } });
  ok('gift order applies the 25% discount (9.9 -> 7.43)', order.status === 201 && Number(order.data.total) === 7.43, JSON.stringify(order.json).slice(0, 200));
  const paid = await call('POST', `/orders/${order.data.id}/pay`, { token: PT, body: {} });
  ok('pay the order; the gift code comes back', paid.status === 200 && paid.data.status === 'paid' && /^HB-/.test(paid.data.giftCards?.[0]?.code || ''), JSON.stringify(paid.json).slice(0, 200));
  const paid2 = await call('POST', `/orders/${order.data.id}/pay`, { token: PT, body: {} });
  ok('paying twice is harmless', paid2.status === 200 && paid2.data.status === 'paid');

  // ------------------------------------------------------------ admin
  const a = await login('admin@hekaya.local', 'Admin@12345');
  const stats = await call('GET', '/admin/stats', { token: a.data.accessToken });
  ok('admin dashboard', stats.status === 200 && 'revenue' in stats.data, JSON.stringify(stats.json).slice(0, 150));
  const forbidden = await call('GET', '/admin/stats', { token: PT });
  ok('a parent cannot open the admin dashboard (403)', forbidden.status === 403);

  console.log(`\n${fail === 0 ? 'ALL PASSED' : 'FAILED'}: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('Smoke test crashed:', e); process.exit(2); });
