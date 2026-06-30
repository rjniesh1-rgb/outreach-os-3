// netlify/functions/gmail-auth-start.js
//
// Step 1 of Gmail OAuth: redirects the browser to Google's consent screen.
//
// Required env vars:
//   GMAIL_CLIENT_ID      - from Google Cloud Console (OAuth 2.0 Client ID, type "Web application")
//   GMAIL_REDIRECT_URI   - e.g. https://your-site.netlify.app/.netlify/functions/gmail-auth-callback
//
// Setup in Google Cloud Console:
//   1. Create/select a project at console.cloud.google.com
//   2. Enable the "Gmail API" under APIs & Services
//   3. Configure the OAuth consent screen (External, add your email as a test user
//      while in "Testing" mode — fine for personal/single-user use)
//   4. Create OAuth 2.0 Client ID (Web application)
//   5. Add GMAIL_REDIRECT_URI above as an "Authorized redirect URI"
//   6. Copy Client ID and Client Secret into Netlify env vars

exports.handler = async () => {
  const clientId = process.env.GMAIL_CLIENT_ID;
  const redirectUri = process.env.GMAIL_REDIRECT_URI;

  if (!clientId || !redirectUri) {
    return {
      statusCode: 500,
      body: 'GMAIL_CLIENT_ID or GMAIL_REDIRECT_URI not configured on server.',
    };
  }

  const scopes = [
    'https://www.googleapis.com/auth/gmail.send',
    'https://www.googleapis.com/auth/userinfo.email',
  ].join(' ');

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes,
    access_type: 'offline',
    prompt: 'consent', // forces refresh_token to be issued every time
  });

  return {
    statusCode: 302,
    headers: {
      Location: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    },
    body: '',
  };
};
