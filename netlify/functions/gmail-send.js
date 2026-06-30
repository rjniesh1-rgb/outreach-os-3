// netlify/functions/gmail-send.js
//
// Sends an email through the connected Gmail account.
// POST body: { to, subject, body, fromName }
//
// Required env vars: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET

const { getStore } = require('@netlify/blobs');

function base64UrlEncode(str) {
  return Buffer.from(str, 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function getAccessToken(refreshToken) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID,
      client_secret: process.env.GMAIL_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Failed to refresh access token: ${JSON.stringify(data)}`);
  return data.access_token;
}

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

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }
  const { to, subject, body, fromName } = payload;
  if (!to || !subject || !body) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'to, subject, and body are required' }) };
  }

  try {
    const store = getStore('gmail-auth');
    const account = await store.get('account', { type: 'json' });
    if (!account || !account.refresh_token) {
      return { statusCode: 401, headers, body: JSON.stringify({ error: 'Gmail not connected. Connect it in Settings first.' }) };
    }

    const accessToken = await getAccessToken(account.refresh_token);

    const fromHeader = fromName ? `${fromName} <${account.email}>` : account.email;
    const rawMessage = [
      `From: ${fromHeader}`,
      `To: ${to}`,
      `Subject: ${subject}`,
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      body,
    ].join('\r\n');

    const sendRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: base64UrlEncode(rawMessage) }),
    });
    const sendData = await sendRes.json();

    if (!sendRes.ok) {
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Gmail send failed', detail: sendData }) };
    }

    return { statusCode: 200, headers, body: JSON.stringify({ success: true, messageId: sendData.id }) };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Unexpected server error', detail: String(err) }) };
  }
};
