// Free tier: a few AI workouts per rolling 7 days. Pro (RevenueCat entitlement) is unlimited.
// Only enforced when REVENUECAT_SECRET_KEY is set AND the app sends X-PocketCoach-Paywall: 1
// (so older app versions without a paywall are never blocked).

export const FREE_LIMIT = 3;
const WINDOW_DAYS = 7;
const ENDPOINT = 'workout-generated';
const ENTITLEMENT = 'pro';

export function quotaApplies(req) {
  return !!process.env.REVENUECAT_SECRET_KEY && req.headers['x-pocketcoach-paywall'] === '1';
}

function authHeaders(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` };
}

async function countRecent(req) {
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const r = await fetch(
    `${process.env.SUPABASE_URL}/rest/v1/api_usage?select=id&endpoint=eq.${ENDPOINT}&created_at=gte.${encodeURIComponent(since)}&limit=${FREE_LIMIT + 1}`,
    { headers: authHeaders(req) }
  );
  if (!r.ok) throw new Error('quota lookup failed: ' + r.status);
  const rows = await r.json();
  return Array.isArray(rows) ? rows.length : 0;
}

async function hasPro(userId) {
  const r = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${process.env.REVENUECAT_SECRET_KEY}` },
  });
  if (!r.ok) throw new Error('RevenueCat lookup failed: ' + r.status);
  const data = await r.json();
  const ent = data?.subscriber?.entitlements?.[ENTITLEMENT];
  if (!ent) return false;
  return !ent.expires_date || new Date(ent.expires_date).getTime() > Date.now();
}

// Returns { allowed, pro, used }. Fails open on lookup errors so paying users are never blocked by an outage.
export async function checkQuota(req, user) {
  let used = 0;
  try {
    used = await countRecent(req);
  } catch (e) {
    console.error(e.message);
    return { allowed: true, pro: false, used: 0 };
  }
  if (used < FREE_LIMIT) return { allowed: true, pro: false, used };
  try {
    const pro = await hasPro(user.id);
    return { allowed: pro, pro, used };
  } catch (e) {
    console.error(e.message);
    return { allowed: true, pro: false, used };
  }
}

// Log one successful generation against the free quota.
export async function recordGeneration(req) {
  try {
    const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/api_usage`, {
      method: 'POST',
      headers: { ...authHeaders(req), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ endpoint: ENDPOINT }),
    });
    if (!r.ok) throw new Error('quota insert failed: ' + r.status);
  } catch (e) {
    console.error(e.message);
  }
}
