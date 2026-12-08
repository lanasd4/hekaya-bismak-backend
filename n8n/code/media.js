// n8n Code node: "Make audio and cover"  (mode: Run Once for All Items)
// Input: one item per claimed request (POST /automation/claim with stage "media").
// Output: { json: { requestId, ok: true, durationSeconds }, binary: { audio, cover } }  or  { json: { requestId, ok: false, error } }
// Provider "mock" (default): a short melody and a plain gradient picture in the cover colour. Nothing leaves n8n.
// Provider "gemini": Gemini speech (raw 24 kHz PCM, wrapped into WAV here) and a Gemini image model for the cover.
// Provider "openai": text-to-speech for the approved script (the voice is voice.voiceId) and an image model for the cover.
const cfg = $('Settings').first().json;
const helpers = this.helpers;
const items = $input.all();
const out = [];

for (let i = 0; i < items.length; i++) {
  const r = items[i].json;
  try {
    const p = cfg.provider;
    const audio = p === 'openai' ? await openaiAudio(r) : p === 'gemini' ? await geminiAudio(r) : mockAudio();
    const cover = p === 'openai' ? await openaiCover(r) : p === 'gemini' ? await geminiCover(r) : { buffer: mockCover(r.cover && r.cover.color), mime: 'image/png', ext: 'png' };
    out.push({
      json: { requestId: r.requestId, ok: true, durationSeconds: audio.durationSeconds },
      binary: {
        audio: await helpers.prepareBinaryData(audio.buffer, 'story.wav', 'audio/wav'),
        cover: await helpers.prepareBinaryData(cover.buffer, `cover.${cover.ext}`, cover.mime),
      },
      pairedItem: { item: i },
    });
  } catch (e) {
    out.push({ json: { requestId: r.requestId, ok: false, error: String((e && e.message) || e).slice(0, 400) }, pairedItem: { item: i } });
  }
}
return out;

// ---------------------------------------------------------------- WAV helpers
function wavFile(pcm, rate, channels, bits) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE((rate * channels * bits) / 8, 28); h.writeUInt16LE((channels * bits) / 8, 32); h.writeUInt16LE(bits, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// reads the format and the sound data of a WAV file (also when the length fields are "streaming" placeholders)
function parseWav(buf) {
  if (buf.length < 44 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') throw new Error('The speech service did not return a WAV file');
  let pos = 12, fmt = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('latin1', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (id === 'fmt ') fmt = { channels: buf.readUInt16LE(start + 2), rate: buf.readUInt32LE(start + 4), bits: buf.readUInt16LE(start + 14) };
    if (id === 'data') {
      const end = size === 0xffffffff || start + size > buf.length ? buf.length : start + size;
      if (!fmt) throw new Error('WAV file without a format chunk');
      return { fmt, pcm: buf.subarray(start, end) };
    }
    pos = start + size + (size % 2);
  }
  throw new Error('WAV file without sound data');
}

// ---------------------------------------------------------------- mock provider
function mockAudio() {
  const rate = 8000, seconds = 20, pcm = Buffer.alloc(rate * seconds * 2);
  for (let i = 0; i < rate * seconds; i++) {
    const t = i / rate;
    const note = [261.6, 329.6, 392.0, 329.6][Math.floor(t * 2) % 4];
    pcm.writeInt16LE(Math.round(9000 * (0.5 + 0.5 * Math.sin(2 * Math.PI * t * 2)) * 0.5 * Math.sin(2 * Math.PI * note * t)), i * 2);
  }
  return { buffer: wavFile(pcm, rate, 1, 16), durationSeconds: seconds };
}

// a PNG without a compression library: uncompressed ("stored") deflate blocks
function mockCover(hex) {
  const colour = typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#3a2fd1';
  const [r, g, b] = [1, 3, 5].map((k) => parseInt(colour.slice(k, k + 2), 16));
  const size = 256, row = 1 + size * 3, raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < size; x++) {
      const mix = ((x + y) / (2 * size)) * 0.45; // lighter towards the bottom-right corner
      const o = y * row + 1 + x * 3;
      raw[o] = Math.round(r + (255 - r) * mix); raw[o + 1] = Math.round(g + (255 - g) * mix); raw[o + 2] = Math.round(b + (255 - b) * mix);
    }
  }
  const table = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  const crc32 = (buf) => { let c = 0xffffffff; for (const x of buf) c = table[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  let a1 = 1, b1 = 0;
  for (const x of raw) { a1 = (a1 + x) % 65521; b1 = (b1 + a1) % 65521; }
  const blocks = [Buffer.from([0x78, 0x01])];
  for (let p = 0; p < raw.length; p += 65535) {
    const part = raw.subarray(p, Math.min(p + 65535, raw.length));
    const head = Buffer.alloc(5);
    head[0] = p + 65535 >= raw.length ? 1 : 0; head.writeUInt16LE(part.length, 1); head.writeUInt16LE(~part.length & 0xffff, 3);
    blocks.push(head, part);
  }
  const adler = Buffer.alloc(4); adler.writeUInt32BE(((b1 << 16) | a1) >>> 0);
  blocks.push(adler);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', Buffer.concat(blocks)), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- OpenAI provider
function splitText(text, max) {
  const pieces = String(text).split(/(?<=[.!?؟\n])\s+/);
  const chunks = [];
  let cur = '';
  for (const s of pieces) {
    if ((cur + ' ' + s).length > max && cur) { chunks.push(cur); cur = s; } else cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) chunks.push(cur);
  return chunks.flatMap((c) => (c.length > max ? c.match(new RegExp(`.{1,${max}}`, 'gs')) : [c]));
}

function geminiVoices() {
  return ['zephyr','puck','charon','kore','fenrir','leda','orus','aoede','callirrhoe','autonoe','enceladus','iapetus','umbriel','algieba','despina','erinome','algenib','rasalgethi','laomedeia','achernar','alnilam','schedar','gacrux','pulcherrima','achird','zubenelgenubi','vindemiatrix','sadachbia','sadaltager','sulafat'];
}

function geminiPrompt(r) {
  const style = r.narrator && r.narrator.name ? `in the warm voice of a storyteller named ${r.narrator.name}` : 'in a warm, calm voice';
  return (text) => `Read this bedtime story slowly ${style}:\n${text}`;
}

async function geminiAudio(r) {
  const key = $env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set in n8n (and N8N_BLOCK_ENV_ACCESS_IN_NODE must be false)');
  const wanted = String((r.voice && r.voice.voiceId) || '').toLowerCase();
  const voice = geminiVoices().includes(wanted) ? wanted.charAt(0).toUpperCase() + wanted.slice(1) : cfg.geminiVoice;
  const wrap = geminiPrompt(r);
  const parts = [];
  for (const input of splitText(r.approvedScript, 3000)) {
    const res = await helpers.httpRequest({
      method: 'POST',
      url: `${cfg.geminiBaseUrl}/v1beta/models/${cfg.geminiTtsModel}:generateContent`,
      headers: { 'x-goog-api-key': key },
      body: {
        contents: [{ parts: [{ text: wrap(input) }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      },
      json: true,
    });
    const part = res.candidates && res.candidates[0] && res.candidates[0].content && res.candidates[0].content.parts && res.candidates[0].content.parts.find((x) => x.inlineData && x.inlineData.data);
    if (!part) throw new Error('Gemini returned no audio');
    parts.push(Buffer.from(part.inlineData.data, 'base64')); // 16-bit mono PCM, 24000 Hz
  }
  const pcm = Buffer.concat(parts);
  return { buffer: wavFile(pcm, 24000, 1, 16), durationSeconds: Math.max(10, Math.round(pcm.length / 48000)) };
}

async function geminiCover(r) {
  const key = $env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set in n8n (and N8N_BLOCK_ENV_ACCESS_IN_NODE must be false)');
  const style = r.artStyle ? r.artStyle.name : 'soft children storybook illustration';
  const prompt = `A warm, friendly cover illustration for a children's bedtime story. Style: ${style}. ${r.cover && r.cover.color ? `Dominant colour: ${r.cover.color}. ` : ''}Story: ${r.template.title}. Do not write any text or letters in the image.`;
  const res = await helpers.httpRequest({
    method: 'POST',
    url: `${cfg.geminiBaseUrl}/v1beta/models/${cfg.geminiImageModel}:generateContent`,
    headers: { 'x-goog-api-key': key },
    body: { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'] } },
    json: true,
  });
  const part = res.candidates && res.candidates[0] && res.candidates[0].content && res.candidates[0].content.parts && res.candidates[0].content.parts.find((x) => x.inlineData && x.inlineData.data);
  if (!part) throw new Error('Gemini returned no picture');
  const mime = part.inlineData.mimeType || 'image/png';
  return { buffer: Buffer.from(part.inlineData.data, 'base64'), mime, ext: mime.includes('jpeg') ? 'jpg' : 'png' };
}

async function openaiAudio(r) {
  const key = $env.OPENAI_API_KEY;
  if (!key) throw new Error('OPENAI_API_KEY is not set in n8n (and N8N_BLOCK_ENV_ACCESS_IN_NODE must be false)');
  const voice = (r.voice && r.voice.voiceId) || cfg.ttsVoice;
  const parts = [];
  let fmt = null;
  for (const input of splitText(r.approvedScript, 3800)) {
    const res = await helpers.httpRequest({
      method: 'POST',
      url: 'https://api.openai.com/v1/audio/speech',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: cfg.ttsModel, voice, input, response_format: 'wav' }),
      encoding: 'arraybuffer',
      json: false,
    });
    const wav = parseWav(Buffer.from(res));
    fmt = fmt || wav.fmt;
    parts.push(wav.pcm);
  }
  const pcm = Buffer.concat(parts);
  const durationSeconds = Math.max(10, Math.round(pcm.length / ((fmt.rate * fmt.channels * fmt.bits) / 8)));
  return { buffer: wavFile(pcm, fmt.rate, fmt.channels, fmt.bits), durationSeconds };
}

async function openaiCover(r) {
  const key = $env.OPENAI_API_KEY;
  if (!key) throw new Error('OPENAI_API_KEY is not set in n8n (and N8N_BLOCK_ENV_ACCESS_IN_NODE must be false)');
  const style = r.artStyle ? `${r.artStyle.name}${r.artStyle.description ? ` (${r.artStyle.description})` : ''}` : 'soft children storybook illustration';
  const prompt = [
    'A warm, friendly cover illustration for a children\'s bedtime story.',
    `Style: ${style}.`,
    r.cover && r.cover.color ? `Dominant colour: ${r.cover.color}.` : '',
    `Story: ${r.template.title}.`,
    'Do not write any text or letters in the image.',
  ].filter(Boolean).join(' ');
  const body = { model: cfg.imageModel, prompt, size: '1024x1024', n: 1 };
  if (String(cfg.imageModel).startsWith('dall-e')) body.response_format = 'b64_json';
  const res = await helpers.httpRequest({ method: 'POST', url: 'https://api.openai.com/v1/images/generations', headers: { Authorization: `Bearer ${key}` }, body, json: true });
  const img = res.data && res.data[0];
  if (!img) throw new Error('The image service returned no picture');
  if (img.b64_json) return { buffer: Buffer.from(img.b64_json, 'base64'), mime: 'image/png', ext: 'png' };
  if (img.url) return { buffer: Buffer.from(await helpers.httpRequest({ method: 'GET', url: img.url, encoding: 'arraybuffer', json: false })), mime: 'image/png', ext: 'png' };
  throw new Error('Unexpected answer from the image service');
}
