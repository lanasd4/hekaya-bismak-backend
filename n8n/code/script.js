// n8n Code node: "Write the script"  (mode: Run Once for All Items)
// Input: one item per claimed request (the body of POST /automation/claim -> data.items[]).
// Output: one item per request:  { requestId, ok: true, text }  or  { requestId, ok: false, error }
// Provider "mock" (default): the template filled with the child's values (the backend's suggestedScript). Nothing leaves n8n.
// Provider "openai" or "gemini": a model writes the story. The child's first name, friend, pet and city are sent to that service.
// (Gemini free tier: Google may use the content to improve its products - use it for demos, not for real children's data.)
const cfg = $('Settings').first().json;
const helpers = this.helpers;
const items = $input.all();
const out = [];

for (let i = 0; i < items.length; i++) {
  const r = items[i].json;
  try {
    const text = cfg.provider === 'openai' ? await openaiScript(r) : cfg.provider === 'gemini' ? await geminiScript(r) : r.suggestedScript;
    if (typeof text !== 'string' || text.trim().length < 50) throw new Error('The generated script is too short (the backend needs at least 50 characters)');
    out.push({ json: { requestId: r.requestId, ok: true, text: text.trim().slice(0, 19000) }, pairedItem: { item: i } });
  } catch (e) {
    out.push({ json: { requestId: r.requestId, ok: false, error: String((e && e.message) || e).slice(0, 400) }, pairedItem: { item: i } });
  }
}
return out;

function briefOf(r) {
  const p = r.personalization || {};
  const words = Math.round((r.durationMinutes || 5) * 120);
  const arabic = r.language !== 'en';
  const brief = [
    `Write in ${arabic ? 'simple, warm Arabic' : 'simple, warm English'}.`,
    `Length: about ${words} words (read aloud at a calm pace).`,
    `Hero: ${p.child_name}${p.gender ? ` (${p.gender === 'girl' ? 'a girl' : 'a boy'})` : ''}.`,
    p.friend_name ? `Best friend: ${p.friend_name}.` : '',
    p.pet_name ? `Pet: ${p.pet_name}${p.pet_type ? ` (${p.pet_type})` : ''}.` : '',
    p.city ? `City: ${p.city}.` : '',
    p.interest ? `Loves: ${p.interest}.` : '',
    p.dedication ? `End with this dedication: ${p.dedication}` : '',
    r.values && r.values.length ? `Gently teach these values: ${r.values.join(', ')}.` : '',
    p.custom_value ? `Also weave in this behaviour the parent asked for: ${p.custom_value}.` : '',
    r.reviewerNote ? `A reviewer rejected the previous version. Their note: ${r.reviewerNote}` : '',
    `Story idea (follow it): ${r.template.title}. ${r.template.summary || ''}`,
    `Draft to improve and extend (keep the same plot):\n${r.suggestedScript}`,
  ].filter(Boolean).join('\n');
  return brief;
}

function systemText() {
  return 'You write calm bedtime stories for young children. Output ONLY the story text: no title, no notes, no markdown. Nothing scary or violent. Happy ending.';
}

async function geminiScript(r) {
  const key = $env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set in n8n (and N8N_BLOCK_ENV_ACCESS_IN_NODE must be false)');
  const res = await helpers.httpRequest({
    method: 'POST',
    url: `${cfg.geminiBaseUrl}/v1beta/models/${cfg.geminiTextModel}:generateContent`,
    headers: { 'x-goog-api-key': key },
    body: { systemInstruction: { parts: [{ text: systemText() }] }, contents: [{ role: 'user', parts: [{ text: briefOf(r) }] }] },
    json: true,
  });
  const parts = res.candidates && res.candidates[0] && res.candidates[0].content && res.candidates[0].content.parts;
  return parts && parts.map((p) => p.text || '').join('');
}

async function openaiScript(r) {
  const key = $env.OPENAI_API_KEY;
  if (!key) throw new Error('OPENAI_API_KEY is not set in n8n (and N8N_BLOCK_ENV_ACCESS_IN_NODE must be false)');
  const brief = briefOf(r);
  const res = await helpers.httpRequest({
    method: 'POST',
    url: 'https://api.openai.com/v1/chat/completions',
    headers: { Authorization: `Bearer ${key}` },
    body: {
      model: cfg.textModel,
      messages: [
        { role: 'system', content: systemText() },
        { role: 'user', content: brief },
      ],
    },
    json: true,
  });
  return res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
}
