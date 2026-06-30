// netlify/functions/gmail-auth-callback.js
//
// Step 2 of Gmail OAuth: Google redirects here with a ?code=... param.
// We exchange that code for an access_token + refresh_token, then store the
// refresh_token in Netlify Blobs (server-side key-value store) so future
// sends don't need the user to re-auth.
//
// Required env vars:
//   GMAIL_CLIENT_ID
//   GMAIL_CLIENT_SECRET
//   GMAIL_REDIRECT_URI
//
// Note: this is built for single-user use (one Gmail account for the whole
// tool). The refresh token is stored under a fixed key. If you ever need
// multi-user support, key storage by a session/user id instead.

const { getStore } = require('@netlify/blobs');

exports.handler = async (event) => {
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  const redirectUri = process.env.GMAIL_REDIRECT_URI;

  const code = event.queryStringParameters && event.queryStringParameters.code;
  if (!code) {
    return { statusCode: 400, body: 'Missing authorization code from Google.' };
  }
  if (!clientId || !clientSecret || !redirectUri) {
    return { statusCode: 500, body: 'Gmail OAuth env vars not configured on server.' };
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const tokenData = await tokenRes.json();

    if (!tokenRes.ok) {
      return { statusCode: 502, body: `Google token exchange failed: ${JSON.stringify(tokenData)}` };
    }
    if (!tokenData.refresh_token) {
      // Happens if the user already granted consent before and Google skips
      // issuing a new refresh_token. Re-auth with prompt=consent (already set
      // in gmail-auth-start.js) should avoid this, but just in case:
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'text/html' },
        body: `<html><body style="font-family:sans-serif;padding:40px">
          <h2>No refresh token returned</h2>
          <p>Google didn't issue a refresh token — this usually means you've already authorized this app before.
          Go to <a href="https://myaccount.google.com/permissions" target="_blank">Google Account permissions</a>,
          remove access for this app, then try connecting again.</p>
        </body></html>`,
      };
    }

    // Fetch the connected email address for display purposes.
    const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = await profileRes.json();

    const store = getStore('gmail-auth');
    await store.setJSON('account', {
      refresh_token: tokenData.refresh_token,
      email: profile.email || 'unknown',
      connectedAt: new Date().toISOString(),
    });

    // Redirect back to the app's root with a success flag the frontend reads.
    const appUrl = redirectUri.replace('/.netlify/functions/gmail-auth-callback', '');
    return {
      statusCode: 302,
      headers: { Location: `${appUrl}/?gmail=connected&email=${encodeURIComponent(profile.email || '')}` },
      body: '',
    };
  } catch (err) {
    return { statusCode: 500, body: `Unexpected error: ${String(err)}` };
  }
};
