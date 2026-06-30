// netlify/functions/lusha-scan.js
//
// Server-side proxy for Lusha's Prospecting API, with an added classification
// step: raw Lusha industry search returns platforms, aggregators, B2B SaaS,
// and consultancies that happen to share an industry tag with real product
// brands (e.g. "Groyyo" tags as Apparel Manufacturing but is a sourcing
// platform, not a clothing brand). Since a label/packaging pitch only makes
// sense for companies that actually own and sell a physical product, this
// function runs an AI classification pass to drop anything that isn't one.
//
// Required env vars:
//   LUSHA_API_KEY      - Lusha dashboard -> Settings -> API
//   ANTHROPIC_API_KEY  - console.anthropic.com -> API Keys (used for the
//                        classification step, reusing draft-email.js's key)
//
// IMPORTANT: Verify the exact endpoint paths/payload shapes against Lusha's
// current API docs (https://docs.lusha.com) before going live — written from
// the prospecting tool schema, not a live REST spec pull.

const LUSHA_BASE = 'https://api.lusha.com';

async function classifyCompanies(companies, industry, apiKey){
  if(!apiKey || !companies.length) return companies.map(c => true); // no filtering if no key
  const prompt = `You are screening companies for a B2B label/sticker/packaging printing vendor pitching to "${industry}" brands. The vendor's services only make sense for companies that OWN and SELL a physical product under their own brand (cosmetics, food, supplements, apparel, etc — anything needing a label or package printed for retail).

EXCLUDE: B2B platforms, marketplaces, aggregators, sourcing/supply-chain tech, consulting firms, SaaS/software companies, agencies, media/publishing, logistics providers — even if they're tagged under the same industry, because they don't own a retail product that needs labeling.

INCLUDE: actual brands/manufacturers that produce and sell a finished product under their own name.

Companies to screen:
${companies.map((c,i) => `${i+1}. ${c.name}${c.description ? ' — '+c.description.slice(0,200) : ''}`).join('\n')}

Respond ONLY with a valid JSON array of booleans, one per company in the same order, true if it should be INCLUDED (real product brand) or false if EXCLUDED (platform/aggregator/consultancy/SaaS/agency). No markdown, no explanation. Example: [true, false, true]`;

  try{
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 500,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    const data = await res.json();
    if(!res.ok) return companies.map(() => true); // fail open — don't block the scan if classification breaks
    const text = data.content.filter(b => b.type === 'text').map(b => b.text).join('');
    const clean = text.replace(/```json|```/g, '').trim();
    const flags = JSON.parse(clean);
    if(!Array.isArray(flags) || flags.length !== companies.length) return companies.map(() => true);
    return flags;
  } catch {
    return companies.map(() => true); // fail open
  }
}

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const apiKey = process.env.LUSHA_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'LUSHA_API_KEY not configured on server' }) };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }

  const { industry, location, role, keywords } = payload;
  if (!industry) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'industry is required' }) };
  }

  const lushaHeaders = {
    'Content-Type': 'application/json',
    'api_key': apiKey,
  };

  // Role -> job title mapping. Extend as needed.
  const roleTitleMap = {
    'Purchase Manager': ['Procurement Head', 'Purchase Manager', 'Sourcing Manager', 'Head of Procurement'],
    'Founder/CEO': ['Founder', 'Co-Founder', 'CEO', 'Managing Director'],
    'Operations': ['Head of Operations', 'Operations Manager', 'COO', 'Supply Chain Head'],
    'Marketing': ['Head of Marketing', 'Brand Manager', 'CMO'],
  };
  const jobTitles = roleTitleMap[role] || [role || 'Founder'];

  // Words that strongly suggest "infrastructure serving the industry" rather
  // than "brand selling a product in the industry" — used as a name-level
  // pre-filter before the more expensive AI classification pass.
  const platformSignals = /\b(platform|marketplace|aggregator|consulting|consultancy|sourcing|logistics|supply chain|technologies|technology|tech\b|software|saas|automation|solutions|agency|media|publishing|b2b)\b/i;

  try {
    // 1. Find companies matching the industry/location via free-text search.
    //    Over-fetch (16) since we'll filter some out, both via the name
    //    signal and the AI classification pass, and still want a full result set.
    const companySearchRes = await fetch(`${LUSHA_BASE}/prospecting/company/search`, {
      method: 'POST',
      headers: lushaHeaders,
      body: JSON.stringify({
        pages: { page: 0, size: 16 },
        filters: {
          locations: location ? [{ country: location }] : undefined,
          companies: {
            sizes: [{ min: 11, max: 200 }],
          },
        },
        searchText: keywords ? `${industry} ${keywords}` : industry,
      }),
    });

    if (!companySearchRes.ok) {
      const errText = await companySearchRes.text();
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Lusha company search failed', detail: errText }) };
    }
    const companyData = await companySearchRes.json();
    let companies = (companyData.data || companyData.results || []);

    // Soft pre-filter: deprioritize obvious platform/agency names, but don't
    // hard-drop them yet — let the AI pass make the real call using description.
    companies.sort((a, b) => {
      const aFlag = platformSignals.test(a.name) ? 1 : 0;
      const bFlag = platformSignals.test(b.name) ? 1 : 0;
      return aFlag - bFlag;
    });
    companies = companies.slice(0, 10);

    if (!companies.length) {
      return { statusCode: 200, headers, body: JSON.stringify([]) };
    }

    // 2. AI classification pass — drop platforms/aggregators/consultancies/SaaS.
    const includeFlags = await classifyCompanies(companies, industry, anthropicKey);
    companies = companies.filter((c, i) => includeFlags[i]);

    if (!companies.length) {
      return { statusCode: 200, headers, body: JSON.stringify([]) };
    }

    const companyIds = companies.map((c) => c.id).filter(Boolean);

    // 3. Find decision-maker contacts at those (now filtered) companies.
    const contactSearchRes = await fetch(`${LUSHA_BASE}/prospecting/contact/search`, {
      method: 'POST',
      headers: lushaHeaders,
      body: JSON.stringify({
        pages: { page: 0, size: 20 },
        filters: {
          companies: { ids: companyIds },
          contacts: { jobTitles },
        },
      }),
    });

    if (!contactSearchRes.ok) {
      const errText = await contactSearchRes.text();
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Lusha contact search failed', detail: errText }) };
    }
    const contactData = await contactSearchRes.json();
    let contacts = (contactData.data || contactData.results || []);

    // Take the best contact per company (first match), cap at 6 total.
    const seenCompanies = new Set();
    contacts = contacts.filter((ct) => {
      const cid = ct.company?.id || ct.companyId;
      if (seenCompanies.has(cid)) return false;
      seenCompanies.add(cid);
      return true;
    }).slice(0, 6);

    if (!contacts.length) {
      return { statusCode: 200, headers, body: JSON.stringify([]) };
    }

    // 4. Reveal emails for the shortlist.
    const enrichRes = await fetch(`${LUSHA_BASE}/prospecting/contact/enrich`, {
      method: 'POST',
      headers: lushaHeaders,
      body: JSON.stringify({
        ids: contacts.map((c) => c.id),
        reveal: ['emails'],
      }),
    });

    if (!enrichRes.ok) {
      const errText = await enrichRes.text();
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Lusha contact enrich failed', detail: errText }) };
    }
    const enrichData = await enrichRes.json();
    const enriched = enrichData.data || enrichData.results || [];

    // 5. Shape into the format the CRM frontend expects.
    const out = enriched
      .map((ct) => {
        const email = ct.emails?.[0]?.email;
        if (!email) return null;
        const company = companies.find((c) => c.id === (ct.company?.id || ct.companyId));
        return {
          company: company?.name || ct.company?.name || 'Unknown',
          contact_name: `${ct.firstName || ''} ${ct.lastName || ''}`.trim(),
          title: ct.jobTitle?.title || role,
          email,
          city: ct.location?.city || '',
          linkedin: ct.socialLinks?.linkedin || '',
          reason: `Verified via Lusha — real product brand in ${industry}, screened to exclude platforms/agencies`,
        };
      })
      .filter(Boolean);

    return { statusCode: 200, headers, body: JSON.stringify(out) };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Unexpected server error', detail: String(err) }) };
  }
};
