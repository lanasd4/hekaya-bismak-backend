// Runs at every start of the hosted n8n: writes the credential and the two workflows (with the settings from the
// environment) into /tmp/hekaya, ready for `n8n import:*`. Nothing secret is stored in the image or the repository.
const fs = require('fs');
const out = '/tmp/hekaya';
fs.mkdirSync(`${out}/workflows`, { recursive: true });

const key = process.env.AUTOMATION_API_KEY;
if (!key) { console.error('AUTOMATION_API_KEY is not set'); process.exit(1); }
fs.writeFileSync(`${out}/credentials.json`, JSON.stringify([{ id: 'hekayaAutomationKey', name: 'Hekaya automation key', type: 'httpHeaderAuth', data: { name: 'x-automation-key', value: key } }]));

const settings = {
  baseUrl: process.env.HEKAYA_API_URL, provider: process.env.AI_PROVIDER || 'mock', claimLimit: Number(process.env.CLAIM_LIMIT || 1),
  geminiTextModel: process.env.GEMINI_TEXT_MODEL, geminiTtsModel: process.env.GEMINI_TTS_MODEL, geminiVoice: process.env.GEMINI_VOICE, geminiImageModel: process.env.GEMINI_IMAGE_MODEL,
};
for (const [file, id] of [['hekaya-1-script.json', 'hekayaScript'], ['hekaya-2-media.json', 'hekayaMedia']]) {
  const wf = JSON.parse(fs.readFileSync(`/opt/hekaya/workflows/${file}`, 'utf8'));
  wf.id = id;
  const node = wf.nodes.find((n) => n.name === 'Settings');
  for (const a of node.parameters.assignments.assignments) if (settings[a.name] !== undefined && settings[a.name] !== '') a.value = settings[a.name];
  // a hosted n8n sleeps when idle: it is woken by the backend's webhook, so the every-minute timer is not needed
  wf.nodes = wf.nodes.filter((n) => n.name !== 'Every minute');
  delete wf.connections['Every minute'];
  fs.writeFileSync(`${out}/workflows/${id}.json`, JSON.stringify(wf));
}
console.log('prepared credential and workflows');
