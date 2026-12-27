// R2 temporary credentials for one account's prefix t/<accountId>/ (Cloudflare API; the response has no
// expiry, so it is ours). Cached in the account object's storage, refreshed early, one refresh at a time.
const LIFETIME = 3600;
const REFRESH_BEFORE = 600;

export const r2Configured = (env) => !!(env.FILES && env.R2_BUCKET && env.CF_ACCOUNT_ID && env.R2_API_TOKEN && env.R2_PARENT_KEY_ID);

// The data centers that host Durable Objects in the Americas and in Europe (https://where.durableobjects.live); any other is Asia-Pacific.
const REGIONS = { enam: 'ATL BOS DEN DFW EWR IAD IAH LAX MIA ORD PDX PHX SEA SJC YUL YVR YYZ',
  weur: 'AMS ARN BRU BUD CDG CPH DUB DUS FRA HEL LHR LIS MAD MAN MRS MUC MXP OSL OTP PRG SOF VIE WAW ZRH' };

// With R2_REGIONS (`apac,enam,weur`, the first is the default) an account's files go to the bucket `<R2_BUCKET>-<region>` near
// its object, whose data center `colo()` names; looked up once, so its computers and Apps always share one bucket. `moved()`: the account's credentials are now for another bucket.
export function createFiles(env, storage, colo, moved) {
  let pending = null;
  let locating = null;
  const regions = (env.R2_REGIONS || '').split(',').filter(Boolean);

  async function locate() {
    let region = await storage.get('region');
    if (!region) {
      const code = await colo().catch(() => '');
      if (!code) return `${env.R2_BUCKET}-${regions[0]}`; // the next wake-up looks again
      region = Object.keys(REGIONS).find((name) => REGIONS[name].includes(code)) || regions[0];
      await storage.put('region', region);
    }
    return `${env.R2_BUCKET}-${regions.includes(region) ? region : regions[0]}`;
  }
  const bucketOf = () => (regions.length ? locating ||= locate().catch((error) => { locating = null; throw error; }) : env.R2_BUCKET);

  async function info(accountId) {
    if (!r2Configured(env) || !/^[0-9a-f]{16}$/.test(accountId)) return null;
    return { bucket: await bucketOf(), region: 'auto', accountId, endpoint: `https://${env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com` };
  }

  async function issue(accountId, bucket) {
    const issuedAt = Date.now() / 1000;
    const reply = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/r2/temp-access-credentials`, {
      method: 'POST', headers: { authorization: `Bearer ${env.R2_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ bucket, parentAccessKeyId: env.R2_PARENT_KEY_ID, permission: 'object-read-write',
        ttlSeconds: LIFETIME, prefixes: [`t/${accountId}/`] }) });
    const result = reply.ok ? (await reply.json()).result : null;
    if (!result?.accessKeyId) throw new Error(`R2 credentials not issued (${reply.status})`);
    const value = { accessKeyId: result.accessKeyId, secretAccessKey: result.secretAccessKey, sessionToken: result.sessionToken,
      expiresAt: Math.floor(issuedAt + LIFETIME - 30) };
    await storage.put('files', { accountId, bucket, ...value });
    return value;
  }

  // null when R2 is not configured; the old credentials while they last if a refresh fails (429, 5xx).
  async function credentials(accountId) {
    const bucket = (await info(accountId))?.bucket;
    if (!bucket) return null;
    const cached = await storage.get('files'); // not 'r2': versions before regions read that whatever its bucket
    const move = cached?.bucket !== bucket;
    const now = Date.now() / 1000;
    const usable = cached?.accountId === accountId && cached.bucket === bucket && cached.expiresAt > now;
    if (usable && cached.expiresAt - now > REFRESH_BEFORE) return strip(cached);
    pending ||= issue(accountId, bucket).then((value) => { if (move) moved(accountId); return value; }).finally(() => { pending = null; });
    try {
      return await pending;
    } catch (error) {
      if (usable) return strip(cached);
      throw error;
    }
  }
  return { info, credentials };
}

const strip = ({ accountId, bucket, ...value }) => value;
