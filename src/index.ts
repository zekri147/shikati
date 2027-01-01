import type { Env } from './env';
import { NO_RETRY_DEPOSITOR, NO_RETRY_PREFIX } from './modules/constants';
import { assertSameOrigin, errorResponse, HttpError, json, readJson } from './http';
import { audit } from './audit';
import { currentUser, login, logout, requireUser } from './auth';
import { handleAdmin } from './admin';
import { sectionsOf } from './sections';
import { canUse, modules } from './modules';
import { handleSetup, setupAvailable } from './setup';
import { loginOptions, loginVerify, registerOptions, registerVerify } from './passkey';
import { handlePush } from './push';
import { runScheduled } from './notify';
import { isTrial, trialMisconfigured } from './trial';
import { handleBankIngest } from './modules/bankmail';

async function handleApi(req: Request, env: Env, path: string): Promise<Response> {
  assertSameOrigin(req);

  if (path === '/api/login' && req.method === 'POST') return login(req, env);
  if (path === '/api/logout' && req.method === 'POST') return logout(req, env);
  if (path === '/api/setup' && req.method === 'POST') return handleSetup(req, env);
  // الدخول بالبصمة: الخياران والتحقق دون جلسة، والتفعيل لمن دخل بالرمز السري
  if (path === '/api/passkey/login/options' && req.method === 'POST') return loginOptions(req, env);
  if (path === '/api/passkey/login' && req.method === 'POST') return loginVerify(req, env);
  if (path === '/api/passkey/register/options' && req.method === 'POST') return registerOptions(req, env, await requireUser(req, env));
  if (path === '/api/passkey/register' && req.method === 'POST') return registerVerify(req, env, await requireUser(req, env));

  if (path === '/api/me' && req.method === 'GET') {
    const user = await requireUser(req, env);
    return json({
      user: { username: user.username, display_name: user.display_name, role: user.role, rep_code: user.rep_code || null, sections: sectionsOf(user) },
      modules: modules.filter((m) => canUse(m, user)).map((m) => ({ id: m.id, title: m.title })),
    });
  }

  // شاشة تعطّلت في هاتف: سطر في السجل يراه المدير، 10 في اليوم لكل مستخدم على الأكثر
  if (path === '/api/client-error' && req.method === 'POST') {
    const user = await requireUser(req, env);
    const b = await readJson<{ message?: unknown; where?: unknown }>(req);
    const seen = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE user_id = ? AND action = 'client.error' AND at > datetime('now', '-1 day')").bind(user.id).first<{ n: number }>();
    if ((seen?.n || 0) < 10) await audit(env, user, 'client.error', 'error', String(b.where ?? '').slice(0, 60), String(b.message ?? '').slice(0, 300));
    return json({ ok: true });
  }

  // إشعارات الهاتف: الاشتراك والإيقاف والتجربة، لكل مستخدم
  if (path.startsWith('/api/push/')) return handlePush(req, env, await requireUser(req, env), path.slice('/api/push'.length));

  if (path.startsWith('/api/admin/')) {
    const admin = await requireUser(req, env, ['admin']);
    return handleAdmin(req, env, admin, path.slice('/api/admin'.length));
  }

  const m = path.match(/^\/api\/m\/([a-z0-9-]+)(\/.*)?$/);
  if (m) {
    const mod = modules.find((x) => x.id === m[1]);
    if (!mod) throw new HttpError(404, 'غير موجود.');
    const user = await requireUser(req, env, mod.roles);
    if (!canUse(mod, user)) throw new HttpError(403, 'ليست لديك صلاحية لهذا القسم.');
    try {
      return await mod.handle(req, env, user, m[2] || '');
    } catch (e) {
      // انقطاع الرد بعد كتابة: النص المحفوظ في السجل يبقى للمدير، والمندوب يصله نص بلا زوهو
      if (user.role !== 'admin' && e instanceof HttpError && e.status === 504 && e.publicMessage.startsWith(NO_RETRY_PREFIX)) {
        throw new HttpError(504, NO_RETRY_DEPOSITOR);
      }
      throw e;
    }
  }

  throw new HttpError(404, 'غير موجود.');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (trialMisconfigured(env, url.hostname)) throw new HttpError(503, 'نسخة التجربة منشورة بإعداد نسخة العمل. أوقفها وراجع أمر النشر في TRIAL.md.');
      // إشعارات بنك AGB من سكربت غوغل: برمز سري لا بجلسة، فلا يمر بفحص الموقع نفسه (relay/agb-bank-mail.gs)
      if (url.pathname === '/api/bank/agb' && req.method === 'POST' && !isTrial(env)) return await handleBankIngest(req, env);
      if (url.pathname.startsWith('/api/')) return await handleApi(req, env, url.pathname);

      // الصفحات: من لم يسجّل الدخول يُحوَّل إلى صفحة الدخول
      if (url.pathname === '/' || url.pathname === '/admin') {
        const user = await currentUser(req, env);
        if (!user) return Response.redirect(new URL('/login', url).toString(), 302);
        // الإدارة قسم داخل التطبيق منذ 26/12/2026، والعنوان القديم (في إشعارات سابقة) يفتحه
        if (url.pathname === '/admin') return Response.redirect(new URL(user.role === 'admin' ? '/#s/admin' : '/', url).toString(), 302);
        return env.ASSETS.fetch(new Request(new URL('/app.html', url), req));
      }
      if (url.pathname === '/setup') {
        if (!(await setupAvailable(env))) return Response.redirect(new URL('/login', url).toString(), 302);
        return env.ASSETS.fetch(new Request(new URL('/setup.html', url), req));
      }
      if (url.pathname === '/help') {
        return env.ASSETS.fetch(new Request(new URL('/help.html', url), req));
      }
      if (url.pathname === '/login') {
        return env.ASSETS.fetch(new Request(new URL('/login.html', url), req));
      }
      // ملف غير موجود (شاشة من نسخة سابقة بعد النشر): حفظ الملفات سنة في ‎_headers لا يشمله، وإلا بقي الهاتف يرى الخطأ
      const res = await env.ASSETS.fetch(req);
      if (res.ok || res.status === 304) return res;
      const gone = new Response(res.body, res);
      gone.headers.set('Cache-Control', 'no-store');
      return gone;
    } catch (e) {
      return errorResponse(e);
    }
  },
  // المهمة المجدولة (wrangler.toml): إشعارات الشيكات المرفوضة والمتأخرة، وإشعارات البنك
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (isTrial(env)) return;
    ctx.waitUntil(runScheduled(env, new Date(event.scheduledTime)));
  },
} satisfies ExportedHandler<Env>;
