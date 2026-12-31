// حالة الربط (29/12/2026): هل يقرأ التطبيق زوهو، ومتى عملت المهمة المجدولة، ومتى وصل آخر إشعار من بريد البنك.
// يراها المدير في «التحقق»، ويصله إشعار إن انقطع زوهو ساعتين متتاليتين أو سكت بريد البنك أياماً. قراءة فقط.
import type { Env } from './env';
import { HttpError, json } from './http';
import { cacheGet, cachePut } from './zoho';
import { getView } from './modules/cheques';

const YEAR = 365 * 86_400;
const CRON_KEY = 'health:cron';
const ZOHO_KEY = 'health:zoho';
// عطلة نهاية الأسبوع يومان، ومعها عيد قصير: ما دون هذا قد يكون سكوتاً عادياً
export const BANK_QUIET_DAYS = 5;

interface ZohoState { ok_at: string | null; fails: number }
const now = () => new Date().toISOString();

export const markCron = (env: Env) => cachePut(env, CRON_KEY, now(), YEAR);

async function readZoho(read: () => Promise<unknown>): Promise<string> {
  try { await read(); return ''; } catch (e) {
    return e instanceof HttpError ? e.publicMessage : 'تعذّرت قراءة زوهو.';
  }
}

// في المهمة المجدولة: كم ساعة متتالية فشلت القراءة. يعيد النص حين تُكمل ساعتين. read: قراءة قائمة الشيكات، وما بعدها في المهمة يستعمل ما قرأته
export async function checkZoho(env: Env, read: () => Promise<unknown>): Promise<{ down: boolean; why: string; ok_at: string | null }> {
  const old = JSON.parse((await cacheGet(env, ZOHO_KEY)) || 'null') as ZohoState | null;
  const why = await readZoho(read);
  const next: ZohoState = why ? { ok_at: old?.ok_at || null, fails: (old?.fails || 0) + 1 } : { ok_at: now(), fails: 0 };
  await cachePut(env, ZOHO_KEY, JSON.stringify(next), YEAR);
  return { down: next.fails >= 2, why, ok_at: next.ok_at };
}

export async function lastBankMail(env: Env): Promise<{ at: string | null; quiet: boolean }> {
  const r = await env.DB.prepare(`SELECT MAX(received_at) AS at, MAX(received_at) < datetime('now', '-${BANK_QUIET_DAYS} days') AS quiet FROM bank_notices`).first<{ at: string | null; quiet: number | null }>();
  return { at: r?.at || null, quiet: !!r?.quiet };
}

// GET /api/admin/health
export async function handleHealth(env: Env): Promise<Response> {
  const [why, cron, bank] = await Promise.all([readZoho(() => getView(env, false)), cacheGet(env, CRON_KEY), lastBankMail(env)]);
  return json({
    zoho: { ok: !why, why },
    cron: { at: cron },
    bank: { on: String(env.BANK_MAIL_KEY || '').length >= 32, ...bank },
  });
}
