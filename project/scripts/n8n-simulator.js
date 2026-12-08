/**
 * Plays the part of n8n, so the dashboard and the frontend can be tried without n8n.
 *
 *   node scripts/n8n-simulator.js              keeps polling and answers every request (Ctrl+C to stop)
 *   node scripts/n8n-simulator.js --once       answers what is waiting now, then stops
 *   node scripts/n8n-simulator.js --create     first makes a test request (as the demo admin, for the demo parent)
 *
 * It writes the template's suggested script as the "generated" script and hands in a short tone + a plain picture as
 * the "generated" audio and cover. The reviewer steps (approve the script, approve the media) stay with a person.
 * Needs AUTOMATION_API_KEY (read from .env) and API_URL (default http://localhost:3000).
 */
try { require('dotenv').config(); } catch { /* the key can also come from the environment */ }
const zlib = require('zlib');

const API = process.env.API_URL || 'http://localhost:3000';
const KEY = process.env.AUTOMATION_API_KEY || '';
const once = process.argv.includes('--once');
if (!KEY) { console.error('AUTOMATION_API_KEY is missing (set it in .env or the environment)'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, path, { body, form, token } = {}) {
  const headers = { 'x-automation-key': KEY, ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, json };
}

// a 20 second C-E-G-E melody as a WAV file
function makeWav(seconds = 20, rate = 8000) {
  const samples = rate * seconds;
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const t = i / rate;
    const note = [261.6, 329.6, 392.0, 329.6][Math.floor(t * 2) % 4];
    pcm.writeInt16LE(Math.round(9000 * (0.5 + 0.5 * Math.sin(2 * Math.PI * t * 2)) * 0.5 * Math.sin(2 * Math.PI * note * t)), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// a plain coloured square as a PNG file (no image library needed)
function makePng(hex, size = 256) {
  const colour = typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#3a2fd1'; // the request may have no cover colour
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function createTestRequest() {
  const login = async (email, password) => (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then((r) => r.json())).data;
  const admin = await login('admin@hekaya.local', process.env.ADMIN_PASSWORD || 'Admin@12345');
  const parent = await login('parent@hekaya.local', process.env.DEMO_PASSWORD || 'Parent@12345');
  if (!admin || !parent) throw new Error('Could not log in as the demo admin / parent (set ADMIN_PASSWORD and DEMO_PASSWORD)');
  const get = (path, token) => fetch(API + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} }).then((r) => r.json());
  const child = (await get('/children', parent.accessToken)).data[0];
  const template = (await get('/templates?limit=1')).data[0];
  const narrator = (await get('/narrators')).data[0];
  const res = await api('POST', '/admin/story-requests', { token: admin.accessToken, body: { userId: parent.user.id, childId: child.id, templateId: template.id, narratorId: narrator.id } });
  console.log(res.status === 201 ? `Test request #${res.data.id} created (status ${res.data.status})` : `Could not create the test request: ${JSON.stringify(res.json)}`);
}

async function round() {
  let worked = 0;
  const script = await api('POST', '/automation/claim', { body: { stage: 'script', limit: 5 } });
  if (script.status !== 200) throw new Error(`claim failed: ${script.status} ${JSON.stringify(script.json)}`);
  for (const it of script.data.items) {
    const text = (it.suggestedScript || '').length >= 50 ? it.suggestedScript : `${it.suggestedScript} `.padEnd(60, '.');
    const r = await api('POST', `/automation/requests/${it.requestId}/script`, { body: { text } });
    console.log(`#${it.requestId} script ${r.status === 200 ? 'handed in -> script_review' : `refused: ${JSON.stringify(r.json)}`}`);
    worked++;
  }
  const media = await api('POST', '/automation/claim', { body: { stage: 'media', limit: 5 } });
  for (const it of media.data.items) {
    const form = new FormData();
    form.append('audio', new Blob([makeWav()], { type: 'audio/wav' }), 'story.wav');
    form.append('cover', new Blob([makePng(it.cover?.color)], { type: 'image/png' }), 'cover.png');
    form.append('durationSeconds', '20');
    const r = await api('POST', `/automation/requests/${it.requestId}/media`, { form });
    console.log(`#${it.requestId} media ${r.status === 200 ? 'handed in -> media_review' : `refused: ${JSON.stringify(r.json)}`}`);
    worked++;
  }
  return worked;
}

(async () => {
  if (process.argv.includes('--create')) await createTestRequest();
  console.log(`Simulating n8n against ${API} ${once ? '(once)' : '(Ctrl+C to stop)'}`);
  do {
    const n = await round();
    if (once) break;
    if (n === 0) await sleep(3000);
  } while (true);
})().catch((e) => { console.error(e.message); process.exit(1); });
