// netlify/functions/draft-email.js
//
// Drafts a personalized cold email for a lead using Claude.
// POST body: { lead: {first,last,company,industry,title,notes}, client: {name,description,proof,tone,senderName} }
//
// Required env var: ANTHROPIC_API_KEY (from console.anthropic.com)
// Supports a single lead (draft-email) or an array of leads (bulk-draft-email
// uses this same function internally — see that file).

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'ANTHROPIC_API_KEY not configured on server' }) };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }
  const { lead, client } = payload;
  if (!lead || !lead.company) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'lead with at least a company is required' }) };
  }

  const prompt = `You are a senior B2B sales writer. Write a sharp, punchy cold email (under 130 words) from ${client?.senderName || client?.name || 'our team'} (${client?.description || 'a service provider'}). Notable proof points: ${client?.proof || 'strong track record with similar brands'}.

The recipient is ${lead.first || ''} ${lead.last || ''}${lead.title ? ', '+lead.title : ''} at ${lead.company}, in the ${lead.industry || 'their'} industry. ${lead.notes ? 'Additional context: '+lead.notes : ''}

Highlight a real pain point relevant to their industry, offer a specific insight or proof point, and close with a soft CTA for a short call. Tone: ${client?.tone || 'Direct and punchy'}. No fluff, no "I hope this email finds you well", no generic filler.

Respond ONLY with valid JSON, no markdown, no code fences: {"subject":"...","body":"..."}`;

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 600,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Claude API error', detail: data }) };
    }
    const text = data.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const clean = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(clean);

    return { statusCode: 200, headers, body: JSON.stringify(parsed) };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Unexpected server error', detail: String(err) }) };
  }
};
