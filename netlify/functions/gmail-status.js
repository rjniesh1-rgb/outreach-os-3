// netlify/functions/gmail-status.js
//
// Tells the frontend whether Gmail is connected and which address.

const { getStore } = require('@netlify/blobs');

exports.handler = async () => {
  try {
    const store = getStore('gmail-auth');
    const account = await store.get('account', { type: 'json' });
    if (!account || !account.refresh_token) {
      return { statusCode: 200, body: JSON.stringify({ connected: false }) };
    }
    return {
      statusCode: 200,
      body: JSON.stringify({ connected: true, email: account.email, connectedAt: account.connectedAt }),
    };
  } catch {
    return { statusCode: 200, body: JSON.stringify({ connected: false }) };
  }
};
