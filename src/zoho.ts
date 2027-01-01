import type { Env } from './env';
import { HttpError, nowSec } from './http';
import { isTrial, trialRefusal } from './trial';

// طلبات زوهو بوكس. طلبات الكتابة لا تُستعمل إلا من الوحدات المذكورة في CLAUDE.md (القاعدة 1)، وكلها تعبر zohoRequest أو zohoUpload.

const TOKEN_HINTS: Record<string, string> = {
  invalid_client: 'معرّف العميل أو سرّه غير صحيح، أو التطبيق في مركز بيانات آخر.',
  invalid_client_secret: 'سر العميل غير صحيح.',
  invalid_code: 'رمز التجديد غير صحيح أو أُلغي. أنشئ رمز تجديد جديداً.',
  access_denied: 'زوهو رفض الطلب. تحقق من حساب صاحب المفتاح.',
  'relay: forbidden': 'المفتاح المشترك مع الوسيط غير مطابق.',
  'relay: invalid_client': 'معرّف العميل أو سرّه في الوسيط غير صحيح.',
  'relay: invalid_code': 'رمز التجديد في الوسيط غير صحيح.',
  relay_unreachable: 'تعذّر الوصول إلى الوسيط في غوغل.',
  // زوهو يسمح بعدد محدود من تجديدات الرمز في كل 10 دقائق، ثم يرفض مؤقتاً برسالة «Access Denied»
  'relay: too_many_requests': 'زوهو يرفض مؤقتاً لكثرة طلبات تجديد الرمز. لا تحاول لمدة 15 دقيقة، ثم افتح التطبيق مرة واحدة.',
  'relay: zoho_refused': 'زوهو رفض تجديد الرمز دون سبب واضح، والأرجح كثرة الطلبات المتتالية. انتظر 15 دقيقة ثم حاول مرة واحدة. إن بقي الخطأ، شغّل الدالة checkSetup في الوسيط.',
  'relay: not_json': 'الوسيط في غوغل رد بصفحة بدل الرمز. تحقق أن النشر ما زال «Anyone»، وأن السكربت لم يتغيّر دون نشر جديد.',
};

// بعد فشل التجديد لا نطلب الوسيط من جديد لمدة دقيقة: كل طلب أثناء رفض زوهو يطيل مدة الرفض
const FAIL_KEY = 'zoho_token_fail';
const FAIL_TTL = 60;
// مهلة طلب الرمز: وسيط غوغل يرد عادة في ثانيتين إلى خمس. دون مهلة تبقى الشاشة تدور بلا نهاية
const TOKEN_TIMEOUT = 20_000;

let memToken: { token: string; exp: number } | null = null;

async function cacheGet(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT value FROM cache WHERE key = ? AND expires_at > ?')
    .bind(key, nowSec()).first<{ value: string }>();
  return row?.value ?? null;
}

// عدة مفاتيح باستعلام واحد: لكل تشغيل في كلاود فلير حد من استعلامات القاعدة
export async function cacheGetMany(env: Env, keys: string[]): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare('SELECT key, value FROM cache WHERE key IN (SELECT value FROM json_each(?)) AND expires_at > ?')
    .bind(JSON.stringify(keys), nowSec()).all<{ key: string; value: string }>();
  return new Map(results.map((r) => [r.key, r.value]));
}

// الحفظ المؤقت راحة لا شرط: إن فشل (قاعدة مشغولة، أو قائمة أكبر من حد السطر) تُعرض البيانات كما قُرئت ولا تسقط الشاشة
export const cachePut = (env: Env, key: string, value: string, ttlSec: number): Promise<void> => cachePutMany(env, [[key, value]], ttlSec);

export async function cachePutMany(env: Env, items: [key: string, value: string][], ttlSec: number): Promise<void> {
  if (!items.length) return;
  const until = nowSec() + ttlSec;
  try {
    await env.DB.prepare(
      `INSERT INTO cache (key, value, expires_at) VALUES ${items.map(() => '(?, ?, ?)').join(', ')} ` +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
    ).bind(...items.flatMap(([key, value]) => [key, value, until])).run();
  } catch (e) {
    console.error('cache put failed', items.map(([key, value]) => `${key} ${value.length}`).join(' '), e instanceof Error ? e.message : e);
  }
}

export { cacheGet };

type TokenReply = { access_token: string; expires_in?: number };

function tokenError(code: string): HttpError {
  const hint = TOKEN_HINTS[code] || 'حاول بعد قليل.';
  return new HttpError(502, `تعذّر الاتصال بزوهو (${code}). ${hint}`);
}

// تجديد مباشر من خادم رموز زوهو
async function direct(env: Env): Promise<TokenReply> {
  if (!env.ZOHO_REFRESH_TOKEN || !env.ZOHO_CLIENT_ID || !env.ZOHO_CLIENT_SECRET) {
    console.error('zoho: missing secrets');
    throw new HttpError(503, 'الربط مع زوهو غير مُعدّ بعد.');
  }
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${env.ZOHO_ACCOUNTS_URL}/oauth/v2/token`, {
      method: 'POST',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        refresh_token: env.ZOHO_REFRESH_TOKEN,
        client_id: env.ZOHO_CLIENT_ID,
        client_secret: env.ZOHO_CLIENT_SECRET,
        grant_type: 'refresh_token',
      }),
    });
    text = await res.text();
  } catch (e) {
    console.error('zoho token fetch failed', e instanceof Error ? e.name : e);
    throw tokenError('unreachable');
  }
  let data: { access_token?: string; expires_in?: number; error?: string } = {};
  try { data = JSON.parse(text); } catch { /* ليس رداً من زوهو */ }
  if (!res.ok || !data.access_token) {
    // رد غير JSON يأتي عادة من كلاود فلير نفسه، مثل: error code: 1016
    const cfCode = text.match(/error code:\s*(\d{3,5})/i)?.[1];
    console.error('zoho token refresh failed', res.status, data.error, cfCode ?? '');
    const code = /^[a-z_]{3,40}$/.test(String(data.error || ''))
      ? String(data.error)
      : `HTTP ${res.status}${cfCode ? ` / ${cfCode}` : ''}`;
    throw tokenError(code);
  }
  return { access_token: data.access_token, expires_in: data.expires_in };
}

// تجديد عبر الوسيط في غوغل، لأن كلاود فلير لا يصل إلى خادم الرموز الأمريكي
async function viaRelay(env: Env, force: boolean): Promise<TokenReply> {
  if (!env.ZOHO_RELAY_KEY) throw new HttpError(503, 'الربط مع زوهو غير مُعدّ بعد.');
  let res: Response;
  let text: string;
  try {
    res = await fetch(env.ZOHO_RELAY_URL!.trim(), {
      method: 'POST',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: env.ZOHO_RELAY_KEY.trim(), force }),
      redirect: 'follow',
    });
    text = await res.text();
  } catch (e) {
    console.error('relay fetch failed', e instanceof Error ? e.message : e);
    throw tokenError('relay_unreachable');
  }
  let data: { access_token?: string; expires_in?: number; error?: string } = {};
  let isJson = true;
  try { data = JSON.parse(text); } catch { isJson = false; /* صفحة غير متوقعة من غوغل */ }
  if (!data.access_token) {
    const err = String(data.error || '');
    // الوسيط يمرّر رمز خطأ زوهو كما هو، أو «HTTP 400» حين يرد زوهو بخطأ غير معروف (مثل «Access Denied» عند كثرة الطلبات)
    const code = !isJson ? 'relay: not_json'
      : /^[a-z_]{3,40}$/.test(err) ? `relay: ${err}`
        : /^HTTP \d{3}$/.test(err) ? 'relay: zoho_refused'
          : `relay: HTTP ${res.status}`;
    console.error('relay token failed', code);
    throw tokenError(code);
  }
  return { access_token: data.access_token, expires_in: data.expires_in };
}

async function accessToken(env: Env, force = false): Promise<string> {
  if (!force && memToken && memToken.exp > nowSec()) return memToken.token;
  if (!force) {
    const cached = await cacheGet(env, 'zoho_access_token');
    if (cached) {
      const { token, exp } = JSON.parse(cached) as { token: string; exp: number };
      memToken = { token, exp };
      return token;
    }
  }
  const failed = await cacheGet(env, FAIL_KEY);
  if (failed) throw tokenError(failed);
  let data: TokenReply;
  try {
    data = env.ZOHO_RELAY_URL ? await viaRelay(env, force) : await direct(env);
  } catch (e) {
    const code = e instanceof HttpError ? e.publicMessage.match(/\(([^)]+)\)/)?.[1] : null;
    if (code) await cachePut(env, FAIL_KEY, code, FAIL_TTL);
    throw e;
  }
  // نُبقي هامش 5 دقائق قبل انتهاء الرمز
  const ttl = Math.max(60, (data.expires_in ?? 3600) - 300);
  memToken = { token: data.access_token, exp: nowSec() + ttl };
  await cachePut(env, 'zoho_access_token', JSON.stringify(memToken), ttl);
  return data.access_token;
}

export class ZohoTimeout extends Error {}

type ZohoResult = { code?: number; message?: string };

// تعذّر الحصول على رمز الوصول قبل أن يخرج طلب الكتابة (أو بعد رد 401 أو 57 الذي لم ينفّذ شيئاً):
// رفض صريح لا انقطاع، فلا تبقى العملية «بانتظار التحقق» وهي لم تُرسل أصلاً
const notSent = (e: unknown) => {
  if (!(e instanceof HttpError)) throw e;
  return { status: 503, data: { code: -1, message: e.publicMessage } };
};

// طلب إلى زوهو بوكس. خطأ 401 يعني أن الطلب لم يُنفَّذ، فنجدّد الرمز ونعيده مرة واحدة.
// أي خطأ آخر لا يُعاد تلقائياً، خصوصاً في طلبات الكتابة.
export async function zohoRequest<T>(
  env: Env,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  opts: { params?: Record<string, string | number>; body?: unknown; timeoutMs?: number } = {},
): Promise<{ status: number; data: (ZohoResult & T) | null }> {
  if (method !== 'GET' && isTrial(env)) return trialRefusal() as { status: number; data: ZohoResult & T };
  const url = new URL(env.ZOHO_API_BASE + path);
  url.searchParams.set('organization_id', env.ZOHO_ORG_ID);
  for (const [k, v] of Object.entries(opts.params || {})) url.searchParams.set(k, String(v));

  for (let attempt = 0; attempt < 2; attempt++) {
    let token: string;
    try { token = await accessToken(env, attempt > 0); } catch (e) {
      if (method === 'GET') throw e;
      return notSent(e) as { status: number; data: ZohoResult & T };
    }
    const headers: Record<string, string> = { Authorization: `Zoho-oauthtoken ${token}` };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000),
      });
    } catch (e) {
      // انقطاع أو مهلة: لا نعرف إن كان زوهو نفّذ الطلب
      console.error('zoho request failed', method, path, e instanceof Error ? e.name : e);
      throw new ZohoTimeout(String(e));
    }
    if (res.status === 401 && attempt === 0) {
      memToken = null;
      continue;
    }
    const data = (await res.json().catch(() => null)) as (ZohoResult & T) | null;
    // الرمز 57 يعني «غير مصرّح»: الأرجح أن رمز الوصول المحفوظ أقدم من الصلاحيات الجديدة.
    // زوهو لم ينفّذ الطلب، فنطلب رمزاً جديداً ونعيده مرة واحدة.
    if (data?.code === 57 && attempt === 0) {
      memToken = null;
      await env.DB.prepare('DELETE FROM cache WHERE key = ?').bind('zoho_access_token').run();
      continue;
    }
    // 401 دون نص مفهوم: زوهو لم ينفّذ الطلب، فهو رفض صريح أيضاً
    if (!data && res.status === 401 && method !== 'GET') return { status: 401, data: { code: -1, message: 'زوهو لم يقبل رمز الوصول.' } as ZohoResult & T };
    return { status: res.status, data };
  }
  return { status: 401, data: null };
}

// تحميل ملف خام من زوهو (صورة مرفقة مثلاً)، مع تجديد الرمز مرة واحدة عند 401
export async function zohoFetchRaw(env: Env, path: string, params: Record<string, string> = {}): Promise<Response> {
  const url = new URL(env.ZOHO_API_BASE + path);
  url.searchParams.set('organization_id', env.ZOHO_ORG_ID);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await accessToken(env, attempt > 0);
    res = await fetch(url.toString(), {
      headers: { Authorization: `Zoho-oauthtoken ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status !== 401) return res;
    memToken = null;
  }
  return res!;
}

export async function zohoGet<T>(env: Env, path: string, params: Record<string, string | number> = {}): Promise<T> {
  let r;
  try {
    r = await zohoRequest<T>(env, 'GET', path, { params });
  } catch (e) {
    // 502 لا 504: الواجهة تقرأ 504 «كتابة انقطع ردها» فتمنع المحاولة، وهذه قراءة لم تكتب شيئاً
    if (e instanceof ZohoTimeout) throw new HttpError(502, 'زوهو لم يرد في الوقت المحدد. حاول مرة أخرى.');
    throw e;
  }
  if (r.status >= 400 || !r.data || r.data.code !== 0) {
    console.error('zoho GET failed', path, r.status, r.data?.code, r.data?.message);
    if (r.status === 429) throw new HttpError(503, 'زوهو مشغول الآن. حاول بعد دقيقة.');
    throw new HttpError(502, 'تعذّر جلب البيانات من زوهو.');
  }
  return r.data;
}

// كل صفحات قائمة في زوهو (200 في الصفحة): فحص التكرار يحتاج القائمة كاملة لا أولها
export async function zohoList<T>(env: Env, path: string, key: string, params: Record<string, string | number>, maxPages = 10): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const d = await zohoGet<Record<string, unknown> & { page_context?: { has_more_page?: boolean } }>(env, path, { ...params, per_page: 200, page });
    out.push(...((d[key] as T[] | undefined) || []));
    if (!d.page_context?.has_more_page) return out;
  }
  // قائمة ناقصة تعني شيكاً مسجّلاً لا نراه: يُرفض الطلب بدل أن يمرّ الفحص
  console.error('zoho list too long', path, maxPages);
  throw new HttpError(502, 'القائمة في زوهو أطول مما يقرؤه التطبيق. أخبر المدير.');
}

// رفع ملف إلى زوهو (صورة الشيك مرفقاً على الدفعة). عند 401 يُعاد مرة واحدة لأن زوهو لم ينفّذ الطلب.
export async function zohoUpload(
  env: Env,
  path: string,
  field: string,
  file: { name: string; type: string; bytes: Uint8Array },
): Promise<{ status: number; data: ZohoResult | null }> {
  if (isTrial(env)) return trialRefusal();
  const url = new URL(env.ZOHO_API_BASE + path);
  url.searchParams.set('organization_id', env.ZOHO_ORG_ID);
  for (let attempt = 0; attempt < 2; attempt++) {
    let token: string;
    try { token = await accessToken(env, attempt > 0); } catch (e) { return notSent(e); }
    const form = new FormData();
    form.append(field, new File([file.bytes], file.name, { type: file.type }));
    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: 'POST',
        headers: { Authorization: `Zoho-oauthtoken ${token}` },
        body: form,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new ZohoTimeout(String(e));
    }
    if (res.status === 401 && attempt === 0) {
      memToken = null;
      continue;
    }
    return { status: res.status, data: (await res.json().catch(() => null)) as ZohoResult | null };
  }
  return { status: 401, data: null };
}
