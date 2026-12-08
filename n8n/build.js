// Builds the two importable n8n workflows from n8n/code/*.js:
//   node n8n/build.js            ->  n8n/workflows/hekaya-1-script.json and hekaya-2-media.json
// (the workflow files are committed, so you only run this after editing the code files)
const fs = require('fs');
const path = require('path');

const here = __dirname;
const code = (name) => fs.readFileSync(path.join(here, 'code', name), 'utf8');
const CREDENTIAL = { httpHeaderAuth: { id: 'hekayaAutomationKey', name: 'Hekaya automation key' } };
const DEFAULT_URL = 'https://hekaya-api-6e46.onrender.com';

const settings = (position) => ({
  id: 'settings', name: 'Settings', type: 'n8n-nodes-base.set', typeVersion: 3.4, position,
  notes: 'The only node you edit: the backend address and the provider (mock = no external service, gemini = free Google AI, openai = paid OpenAI).',
  notesInFlow: true,
  parameters: {
    assignments: {
      assignments: [
        { id: 'a1', name: 'baseUrl', value: DEFAULT_URL, type: 'string' },
        { id: 'a2', name: 'provider', value: 'mock', type: 'string' },
        { id: 'a3', name: 'claimLimit', value: 3, type: 'number' },
        { id: 'a4', name: 'textModel', value: 'gpt-4o-mini', type: 'string' },
        { id: 'a5', name: 'ttsModel', value: 'tts-1', type: 'string' },
        { id: 'a6', name: 'ttsVoice', value: 'alloy', type: 'string' },
        { id: 'a7', name: 'imageModel', value: 'gpt-image-1', type: 'string' },
        { id: 'a8', name: 'geminiBaseUrl', value: 'https://generativelanguage.googleapis.com', type: 'string' },
        { id: 'a9', name: 'geminiTextModel', value: 'gemini-2.5-flash', type: 'string' },
        { id: 'a10', name: 'geminiTtsModel', value: 'gemini-2.5-flash-preview-tts', type: 'string' },
        { id: 'a11', name: 'geminiVoice', value: 'Kore', type: 'string' },
        { id: 'a12', name: 'geminiImageModel', value: 'gemini-2.5-flash-image', type: 'string' },
      ],
    },
    options: {},
  },
});

const triggers = (y) => [
  { id: 'schedule', name: 'Every minute', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, y], parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 1 }] } } },
  { id: 'manual', name: 'Run now', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, y + 160], parameters: {} },
];

const kick = (stage, y) => ({
  id: 'kick', name: 'Kick from the backend', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, y], webhookId: `hekaya-kick-${stage}`, credentials: CREDENTIAL,
  notes: 'The backend calls this when a request waits (it also wakes a sleeping free-hosted n8n). Needs the same x-automation-key header.', notesInFlow: true,
  parameters: { httpMethod: 'POST', path: `hekaya-kick-${stage}`, authentication: 'headerAuth', responseMode: 'onReceived', options: {} },
});

const claim = (stage, position) => ({
  id: 'claim', name: `Claim ${stage} requests`, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position, credentials: CREDENTIAL,
  notes: 'Takes the next requests of this stage. Nobody else receives them.', notesInFlow: true,
  parameters: {
    method: 'POST',
    url: "={{ $json.baseUrl + '/automation/claim' }}",
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendBody: true, specifyBody: 'json',
    jsonBody: `={{ JSON.stringify({ stage: '${stage}', limit: $json.claimLimit }) }}`,
    options: {},
  },
});

const split = (position) => ({ id: 'split', name: 'One item per request', type: 'n8n-nodes-base.splitOut', typeVersion: 1, position, parameters: { fieldToSplitOut: 'data.items', options: {} } });

const codeNode = (name, file, position) => ({ id: 'code', name, type: 'n8n-nodes-base.code', typeVersion: 2, position, parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: code(file) } });

const ifNode = (id, name, position, left, operator, right) => ({
  id, name, type: 'n8n-nodes-base.if', typeVersion: 2, position,
  parameters: {
    conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, conditions: [{ id: `${id}-1`, leftValue: left, rightValue: right, operator }], combinator: 'and' },
    options: {},
  },
});
const isTrue = { type: 'boolean', operation: 'true', singleValue: true };
const gte = { type: 'number', operation: 'gte' };

const BASE = "$('Settings').first().json.baseUrl";
const FULL = { response: { response: { fullResponse: true, neverError: true } } };

function build(kind) {
  const media = kind === 'media';
  const prev = media ? 'Make audio and cover' : 'Write the script';
  const nodes = [
    ...triggers(120),
    kick(media ? 'media' : 'script', 440),
    settings([260, 200]),
    claim(media ? 'media' : 'script', [520, 200]),
    split([780, 200]),
    codeNode(prev, media ? 'media.js' : 'script.js', [1040, 200]),
    ifNode('ok', media ? 'Audio and cover ready?' : 'Script ready?', [1300, 200], '={{ $json.ok }}', isTrue, true),
    media
      ? {
          id: 'handin', name: 'Hand in audio and cover', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [1560, 120], credentials: CREDENTIAL,
          parameters: {
            method: 'POST', url: `={{ ${BASE} + '/automation/requests/' + $json.requestId + '/media' }}`,
            authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
            sendBody: true, contentType: 'multipart-form-data',
            bodyParameters: { parameters: [
              { parameterType: 'formBinaryData', name: 'audio', inputDataFieldName: 'audio' },
              { parameterType: 'formBinaryData', name: 'cover', inputDataFieldName: 'cover' },
              { name: 'durationSeconds', value: '={{ $json.durationSeconds }}' },
            ] },
            options: FULL,
          },
        }
      : {
          id: 'handin', name: 'Hand in the script', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [1560, 120], credentials: CREDENTIAL,
          parameters: {
            method: 'POST', url: `={{ ${BASE} + '/automation/requests/' + $json.requestId + '/script' }}`,
            authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
            sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ text: $json.text }) }}',
            options: FULL,
          },
        },
    ifNode('refused', 'Refused by the backend?', [1820, 120], '={{ $json.statusCode }}', gte, 400),
    {
      id: 'fail', name: 'Report failure', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [2080, 280], credentials: CREDENTIAL,
      notes: 'Tells the backend this run cannot finish: the request becomes "failed" and a reviewer can retry it from the dashboard.', notesInFlow: true,
      parameters: {
        method: 'POST',
        url: `={{ ${BASE} + '/automation/requests/' + ($json.requestId ?? $('${prev}').item.json.requestId) + '/fail' }}`,
        authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
        sendBody: true, specifyBody: 'json',
        jsonBody: `={{ JSON.stringify({ reason: $json.error ?? ('The backend refused the ${media ? 'media' : 'script'}: ' + $json.statusCode + ' ' + JSON.stringify(($json.body && $json.body.message) || '')) }) }}`,
        options: { response: { response: { neverError: true } } },
      },
    },
  ];
  const named = (id) => nodes.find((n) => n.id === id).name;
  const N = { claim: named('claim'), ok: named('ok'), handin: named('handin') };
  const to = (node) => ({ node, type: 'main', index: 0 });
  const connections = {
    'Every minute': { main: [[to('Settings')]] },
    'Run now': { main: [[to('Settings')]] },
    'Kick from the backend': { main: [[to('Settings')]] },
    Settings: { main: [[to(N.claim)]] },
    [N.claim]: { main: [[to('One item per request')]] },
    'One item per request': { main: [[to(prev)]] },
    [prev]: { main: [[to(N.ok)]] },
    [N.ok]: { main: [[to(N.handin)], [to('Report failure')]] }, // true: hand it in, false: report the failure
    [N.handin]: { main: [[to('Refused by the backend?')]] },
    'Refused by the backend?': { main: [[to('Report failure')], []] }, // true (status >= 400): report the failure
  };
  return {
    name: media ? 'Hekaya 2 - Audio and cover' : 'Hekaya 1 - Script',
    nodes: nodes.map(({ id, ...n }) => ({ id: `${kind}-${id}`, ...n })),
    connections,
    active: false,
    settings: { executionOrder: 'v1' },
    pinData: {},
  };
}

fs.mkdirSync(path.join(here, 'workflows'), { recursive: true });
for (const [kind, file] of [['script', 'hekaya-1-script.json'], ['media', 'hekaya-2-media.json']]) {
  fs.writeFileSync(path.join(here, 'workflows', file), JSON.stringify(build(kind), null, 2) + '\n');
  console.log('written', file);
}
