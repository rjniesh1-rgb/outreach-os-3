# Outreach OS — Netlify Deploy

## Setup
1. Deploy this whole folder to Netlify (drag-and-drop the zip on app.netlify.com, or connect via Git — Git is recommended now since `package.json` needs `npm install` to run, which Netlify Drop does NOT do automatically).
2. In Netlify dashboard: Site settings -> Environment variables -> add the variables listed below.
3. Redeploy after adding env vars (Netlify only injects them on a fresh build).

## Required environment variables

| Variable | Where to get it |
|---|---|
| `LUSHA_API_KEY` | Lusha dashboard -> Settings -> API |
| `ANTHROPIC_API_KEY` | console.anthropic.com -> API Keys |
| `GMAIL_CLIENT_ID` | Google Cloud Console -> OAuth 2.0 Client ID |
| `GMAIL_CLIENT_SECRET` | same place as above |
| `GMAIL_REDIRECT_URI` | `https://YOUR-SITE.netlify.app/.netlify/functions/gmail-auth-callback` |

## Gmail OAuth setup (one-time, in Google Cloud Console)
1. console.cloud.google.com -> create or select a project
2. APIs & Services -> Library -> enable "Gmail API"
3. APIs & Services -> OAuth consent screen -> External -> fill basic info -> add your own Gmail as a "test user" (fine for personal/single-user use, no Google review needed)
4. APIs & Services -> Credentials -> Create Credentials -> OAuth client ID -> Application type: Web application
5. Under "Authorized redirect URIs" add exactly: `https://YOUR-SITE.netlify.app/.netlify/functions/gmail-auth-callback`
6. Copy the Client ID and Client Secret into Netlify env vars as above

## Using it
- Settings -> Email -> "Connect Gmail" -> Google consent screen -> redirects back, shows connected
- Lead detail / row -> Email icon -> "AI draft" pre-fills subject+body via Claude -> review -> "Send via Gmail" actually sends from your real inbox
- Leads table -> select multiple via checkboxes -> "Draft & review" bar appears -> generates a draft per lead -> review/edit each -> send individually or "Send all ready"
- Nothing sends without you clicking Send on each one (or "Send all ready" once you've reviewed) — there is no fully autonomous auto-send, by design
- Scanner now screens out platforms, aggregators, consultancies, and SaaS companies that share an industry tag with real product brands (e.g. a B2B sourcing platform tagged under "Apparel Manufacturing" gets filtered out, since it doesn't own a product needing labels) — uses an AI classification pass on top of the raw Lusha results before contacts are pulled

## Structure
- index.html                                  -> the CRM itself
- package.json                                 -> declares @netlify/blobs dependency
- netlify/functions/lusha-scan.js              -> Lusha prospecting proxy (Scanner tab)
- netlify/functions/draft-email.js             -> Claude-powered email drafting
- netlify/functions/gmail-auth-start.js        -> begins Gmail OAuth
- netlify/functions/gmail-auth-callback.js     -> completes OAuth, stores refresh token in Netlify Blobs
- netlify/functions/gmail-status.js            -> frontend checks connection status
- netlify/functions/gmail-send.js              -> sends email via Gmail API

## If something fails after deploy
Open browser dev tools -> Network tab -> find the failing request -> check the response body for a `detail`/`error` field with the real upstream error (Lusha, Claude, or Google's actual error message). Endpoint shapes were written from API schemas, not a live pull against every provider — first real call may need a small field-name tweak; paste me the error and I'll patch it fast.

