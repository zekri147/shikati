import type { Env, Role, User } from './env';
import { HttpError, json, readJson } from './http';
import { hashPassword } from './crypto';
import { audit } from './audit';
import { handleDiag } from './diag';
import { listDeposits, releaseDeposit } from './modules/deposit';
import { handleReconcile } from './modules/reconcile';
import { listStuck, resolveStuck } from './modules/stuck';
import { handleDay } from './modules/day';
import { handleHealth } from './health';
import { actOnBankNotice, listBankNotices } from './modules/bankmail';
import { probeImage } from './modules/image';
import { handleNotifyAdmin } from './notifysettings';
import { importReps, listMissingReps } from './reps';
import { getView } from './modules/cheques';
import { LOCATIONS, STATUS } from './modules/constants';
import { custodyHeld } from './modules/custody';
import { isStaffBox, listBoxes } from './modules/box';
import { handleBoxes, linkRows, newBoxes, unlinkRows } from './modules/boxaccess';
import { boxOpen } from './modules/boxheld';
import { handleAccounts, newAccounts } from './modules/expenseaccounts';
import { handleOthers, newOthers } from './modules/otheraccounts';
import { setUserAccess, setUserPay, startRows, userAccess, type Start } from './useraccess';
import { isSection, SECTIONS, sectionsOf, sectionsSql } from './sections';

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const ROLES: Role[] = ['admin', 'rep'];
// رمز المندوب كما في الحقل «Owner» في زوهو: أحرف لاتينية كبيرة، مثل AMINE
const REP_CODE_RE = /^[A-Z][A-Z0-9 _-]{1,31}$/;

function validateRepCode(v: unknown, role: Role): string | null {
  const code = String(v ?? '').trim().toUpperCase();
  if (!code) {
    if (role === 'rep') throw new HttpError(400, 'المندوب يحتاج رمزاً يطابق حقل «Owner» في زوهو، مثل AMINE.');
    return null;
  }
  if (!REP_CODE_RE.test(code)) throw new HttpError(400, 'رمز المندوب: أحرف لاتينية كما في حقل «Owner» في زوهو، مثل AMINE.');
  return code;
}

// رمز المندوب لحساب واحد فقط (24/11/2026): حسابان بالرمز نفسه يخلطان العملاء بينهما.
// فحص في الخادم لا فهرس فريد في القاعدة، حتى لا يفشل النشر إن كان في القاعدة تكرار قديم.
async function assertRepCodeFree(env: Env, code: string | null, exceptId = 0): Promise<void> {
  if (!code) return;
  const other = await env.DB.prepare('SELECT display_name FROM users WHERE UPPER(TRIM(rep_code)) = ? AND id != ?')
    .bind(code, exceptId).first<{ display_name: string }>();
  if (other) throw new HttpError(409, `الرمز ${code} لحساب «${other.display_name}» من قبل. لكل مندوب رمز واحد، ولكل رمز حساب واحد.`);
}

function validatePassword(pw: unknown): string {
  const s = String(pw ?? '');
  if (s.length < 8 || s.length > 128) throw new HttpError(400, 'الرمز السري يجب أن يكون بين 8 و128 حرفاً.');
  return s;
}

export async function handleAdmin(req: Request, env: Env, admin: User, path: string): Promise<Response> {
  // GET /api/admin/users
  if (req.method === 'GET' && path === '/users') {
    const { results } = await env.DB.prepare(
      `SELECT id, username, display_name, role, rep_code, box_account, branch, ${sectionsSql('users')}, active, created_at, (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = users.id) AS passkeys, (SELECT COUNT(*) FROM push_subs s WHERE s.user_id = users.id) AS push FROM users ORDER BY id`,
    ).all<User>();
    return json({ users: results.map((u) => ({ ...u, sections: sectionsOf(u) })) });
  }

  // POST /api/admin/users
  if (req.method === 'POST' && path === '/users') {
    const b = await readJson<{ username?: string; display_name?: string; role?: string; password?: string; rep_code?: string } & Start>(req);
    const username = String(b.username || '').trim().toLowerCase();
    const display = String(b.display_name || '').trim();
    const role = b.role as Role;
    if (!USERNAME_RE.test(username)) {
      throw new HttpError(400, 'اسم المستخدم: من 3 إلى 32 حرفاً لاتينياً صغيراً أو رقماً.');
    }
    if (!display || display.length > 60) throw new HttpError(400, 'أدخل الاسم الظاهر.');
    if (!ROLES.includes(role)) throw new HttpError(400, 'الدور غير صالح.');
    const repCode = validateRepCode(b.rep_code, role);
    await assertRepCodeFree(env, repCode);
    const password = validatePassword(b.password);
    if (await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(username).first()) throw new HttpError(409, 'اسم المستخدم موجود مسبقاً.');
    // المدير يرى كل شيء: لا أذونات تُنسخ له، وصندوقه يُربط من صفحته
    const start = role === 'rep' ? await startRows(env, username, b) : { rows: [], note: '' };
    const pw = await hashPassword(password);
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users (username, display_name, role, rep_code, pw_hash, pw_salt, pw_iter) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(username, display, role, repCode, pw.hash, pw.salt, pw.iter),
        ...start.rows,
      ]);
    } catch (e) {
      console.error('user create', e instanceof Error ? e.message : e);
      throw new HttpError(409, 'لم يُضف الموظف. حدّث الشاشة وأعد المحاولة: قد يكون اسم الدخول أو الصندوق أُخذ للتو.');
    }
    await audit(env, admin, 'user.create', 'ok', username, [repCode ? `${role} ${repCode}` : role, start.note].filter(Boolean).join('، '));
    return json({ ok: true, id: await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first<number>('id') }, 201);
  }

  // ما يصرف فيه الموظف ومن يسلّم إليه وما يراه، لصفحته
  const acc = path.match(/^\/users\/(\d+)\/access$/);
  if (acc && req.method === 'GET') return userAccess(env, Number(acc[1]));
  if (acc && req.method === 'POST') return setUserAccess(req, env, admin, Number(acc[1]));

  // مصروفه الشخصي، ودفع الراتب من صندوقه
  const pay = path.match(/^\/users\/(\d+)\/pay$/);
  if (pay && req.method === 'POST') return setUserPay(req, env, admin, Number(pay[1]));

  // POST /api/admin/users/:id/(disable|enable|password|rep|name|passkeys|push|section|box)
  const m = path.match(/^\/users\/(\d+)\/(disable|enable|password|rep|name|passkeys|push|section|box)$/);
  if (req.method === 'POST' && m) {
    const id = Number(m[1]);
    const action = m[2];
    const target = await env.DB.prepare('SELECT id, username, display_name, role, rep_code, box_account FROM users WHERE id = ?')
      .bind(id).first<{ id: number; username: string; display_name: string; role: Role; rep_code: string | null; box_account: string | null }>();
    if (!target) throw new HttpError(404, 'المستخدم غير موجود.');

    const noOpenBox = async (t: typeof target, what: string) => {
      const n = await boxOpen(env, t.box_account);
      if (!n.handovers && !n.expenses) return;
      await audit(env, admin, 'user.' + action, 'denied', t.username, `لم ينتهِ: تسليم نقد ${n.handovers}، ومصروف ${n.expenses}`);
      throw new HttpError(409, n.handovers
        ? `${what} لـ ${t.display_name} الآن: له تسليم نقد لم ينتهِ (${n.handovers}). يُؤكَّد أو يُلغى أولاً من «الصندوق».`
        : `${what} لـ ${t.display_name} الآن: له مصروف لم ينتهِ (${n.expenses}). وافق عليه أو ارفضه أولاً من «الصندوق»، أو احسمه من «التحقق».`);
    };

    // رمز المندوب: يُغيَّر للمندوب، ويُضاف أو يُحذف للمدير. يسري من الطلب التالي دون خروج.
    if (action === 'rep') {
      const b = await readJson<{ rep_code?: string }>(req);
      const code = validateRepCode(b.rep_code, target.role);
      await assertRepCodeFree(env, code, id);
      await env.DB.prepare('UPDATE users SET rep_code = ? WHERE id = ?').bind(code, id).run();
      await audit(env, admin, 'user.rep', 'ok', target.username, code || '—');
      return json({ ok: true });
    }

    // إذن كل قسم (26/12/2026، بطلب ZEKRI وموافقته): مفتوح أو مغلق. المدير له الكل دائماً. يسري من الطلب التالي دون خروج
    if (action === 'section') {
      if (target.role === 'admin') throw new HttpError(400, 'المدير له كل الأقسام دائماً.');
      const b = await readJson<{ section?: string; on?: boolean }>(req);
      const { section, on } = b;
      if (!isSection(section) || typeof on !== 'boolean') throw new HttpError(400, 'القسم غير صالح.');
      if (on && section === 'customers' && !(target.rep_code || '').trim()) throw new HttpError(409, 'أضف رمز المندوب أولاً: منه يُعرف زبائنه.');
      if (on && section === 'box' && !target.box_account) throw new HttpError(409, 'اربطه بصندوقه أولاً، من «صندوقه» في صفحته.');
      if (!on && section === 'cheques') {
        // من يحمل شيكاً لا يُغلق له القسم: لا يستطيع بعده إيداعه ولا تسليمه. القائمة جديدة من زوهو، لا المحفوظة
        const view = await getView(env, true);
        const k = await custodyHeld(env, id, new Set(view.all.filter((c) => c.status === STATUS.IN_HAND).map((c) => c.id)));
        if (k.held || k.pending) {
          await audit(env, admin, 'user.section', 'denied', target.username, `${SECTIONS[section]}: في عهدته ${k.held}، وتسليم معلّق ${k.pending}`);
          const why = [k.held ? `في عهدته ${k.held === 1 ? 'شيك واحد' : `شيكات عددها ${k.held}`}` : '', k.pending ? `له تسليم لم يُؤكَّد (${k.pending})` : ''].filter(Boolean).join('، و');
          throw new HttpError(409, `لا يُغلق قسم الشيكات لـ ${target.display_name} الآن: ${why}. يسلّم ما عنده لزميل أو يودعه، ويكتمل كل تسليم، ثم أغلقه.`);
        }
      }
      // تسليم نقد أو مصروف لم ينتهِ: يُحسم قبل إغلاق القسم
      if (!on && section === 'box') await noOpenBox(target, 'لا يُغلق قسم الصندوق');
      await (on
        ? env.DB.prepare('INSERT OR IGNORE INTO user_sections (user_id, section) VALUES (?, ?)').bind(id, section)
        : env.DB.prepare('DELETE FROM user_sections WHERE user_id = ? AND section = ?').bind(id, section)).run();
      await audit(env, admin, 'user.section', 'ok', target.username, `${SECTIONS[section]}: ${on ? 'فُتح' : 'أُغلق'}`);
      return json({ ok: true });
    }

    // ربط الموظف بصندوقه في زوهو (26/12/2026، بموافقة ZEKRI): في قاعدة التطبيق وحدها. الفارغ يلغي الربط ويغلق القسم.
    // ومعه فرعه (1/1/2027): موقع مصاريفه في زوهو
    if (action === 'box') {
      const b = await readJson<{ account?: string; branch?: string }>(req);
      const account = String(b.account || '');
      const branch = String(b.branch || '');
      if (account && !Object.hasOwn(LOCATIONS, branch)) throw new HttpError(400, 'اختر فرعه: منه يُعرف موقع مصاريفه في زوهو.');
      if (account !== (target.box_account || '')) await noOpenBox(target, 'لا يُغيَّر ربط الصندوق');
      if (account) {
        const box = (await listBoxes(env)).data.find((b) => b.id === account);
        if (!box || !isStaffBox(box)) throw new HttpError(400, 'هذا الحساب ليس صندوق موظف.');
        const taken = await env.DB.prepare('SELECT display_name FROM users WHERE box_account = ? AND id != ?').bind(account, id).first<{ display_name: string }>();
        if (taken) throw new HttpError(409, `هذا الصندوق مربوط بـ ${taken.display_name}. ألغِ ربطه هناك أولاً.`);
        // الصندوق نفسه وفرع آخر: لا يُفتح قسم أغلقه المدير
        await (account === target.box_account ? env.DB.prepare('UPDATE users SET branch = ? WHERE id = ?').bind(branch, id).run() : env.DB.batch(linkRows(env, target.username, account, branch)));
        await audit(env, admin, 'user.box', 'ok', target.username, `${box.name}، ${LOCATIONS[branch].label}`);
      } else {
        await env.DB.batch(unlinkRows(env, id));
        await audit(env, admin, 'user.box', 'ok', target.username, '—');
      }
      return json({ ok: true });
    }

    // الاسم الظاهر (10/11/2026، بطلب ZEKRI): في القائمة والسجل الجديد وصفحة الشيك. يسري من الطلب التالي دون خروج.
    // العمليات القديمة تبقى بالاسم الذي سُجّلت به.
    if (action === 'name') {
      const b = await readJson<{ display_name?: string }>(req);
      const name = String(b.display_name || '').trim().replace(/\s+/g, ' ');
      if (!name || name.length > 60) throw new HttpError(400, 'أدخل الاسم الظاهر، 60 حرفاً على الأكثر.');
      await env.DB.prepare('UPDATE users SET display_name = ? WHERE id = ?').bind(name, id).run();
      await audit(env, admin, 'user.name', 'ok', target.username, name);
      return json({ ok: true });
    }

    // حذف أجهزة البصمة: هاتف ضاع أو تغيّر. يبقى الدخول بالرمز السري
    if (action === 'passkeys') {
      await env.DB.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(id).run();
      await audit(env, admin, 'passkey.clear', 'ok', target.username);
      return json({ ok: true });
    }

    // حذف أجهزة الإشعارات (10/11/2026، بطلب ZEKRI): مثل البصمة. تُحفظ عناوينها في push_revoked
    // حتى لا يعيدها التأكيد التلقائي عند فتح التطبيق، ويستطيع هو تفعيلها من جديد من «إشعارات الهاتف»
    if (action === 'push') {
      await env.DB.batch([
        env.DB.prepare('INSERT OR REPLACE INTO push_revoked (endpoint, user_id) SELECT endpoint, user_id FROM push_subs WHERE user_id = ?').bind(id),
        env.DB.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(id),
      ]);
      await audit(env, admin, 'push.clear', 'ok', target.username);
      return json({ ok: true });
    }

    if (action === 'disable') {
      if (target.id === admin.id) throw new HttpError(400, 'لا يمكنك إيقاف حسابك أنت.');
      // الإيقاف فوري: نحذف كل جلساته المفتوحة
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET active = 0 WHERE id = ?').bind(id),
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
      ]);
    } else if (action === 'enable') {
      await env.DB.prepare('UPDATE users SET active = 1 WHERE id = ?').bind(id).run();
    } else {
      const b = await readJson<{ password?: string }>(req);
      const pw = await hashPassword(validatePassword(b.password));
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, pw_iter = ? WHERE id = ?')
          .bind(pw.hash, pw.salt, pw.iter, id),
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
      ]);
    }
    await audit(env, admin, `user.${action}`, 'ok', target.username);
    return json({ ok: true });
  }

  // الصناديق: صاحب كل صندوق، ومن يسلّم إليه، ومن يرى رصيده
  if (path === '/boxes' || path.startsWith('/boxes/')) return handleBoxes(req, env, admin, path);
  // ما أُضيف في زوهو وينتظر قراره، حسابات وصناديق. ما تعذّرت قراءته لا يُخفي الآخر
  if (req.method === 'GET' && path === '/accounts/count') {
    const [a, b, c] = await Promise.all([newAccounts(env), newBoxes(env).catch(() => []), newOthers(env)]);
    return json({ n: a.length + b.length + c.length, boxes: b.length, others: c.length });
  }

  // الحسابات الأخرى: ما يحوّل إليه المدير النقد
  if (path === '/others' || path.startsWith('/others/')) return handleOthers(req, env, admin, path);
  // حسابات المصروف النقدي: من يسجّل في كل حساب
  if (path === '/accounts' || path.startsWith('/accounts/')) return handleAccounts(req, env, admin, path);

  // المندوبون في زوهو بلا حساب، وإضافتهم
  if (req.method === 'GET' && path === '/reps') return listMissingReps(env);
  if (req.method === 'POST' && path === '/reps') return importReps(req, env, admin);

  // GET /api/admin/deposits
  // إعدادات الإشعارات والإشعار اليدوي
  if (path === '/notify' || path.startsWith('/notify/')) return handleNotifyAdmin(req, env, admin, path);

  if (req.method === 'GET' && path === '/deposits') return listDeposits(env);
  // POST /api/admin/deposits/:id/release
  const rel = path.match(/^\/deposits\/(\d+)\/release$/);
  if (req.method === 'POST' && rel) return releaseDeposit(env, admin, rel[1]);

  // العمليات بانتظار التحقق من كل الأنواع، وحسمها بعد التحقق في زوهو (في قاعدة التطبيق وحدها)
  if (req.method === 'GET' && path === '/stuck') return listStuck(env);
  if (req.method === 'POST' && path === '/stuck/resolve') return resolveStuck(req, env, admin);
  // إشعارات بنك AGB بالبريد: ما يحتاج المراجعة وآخر ما حُصّل
  if (req.method === 'GET' && path === '/bank') return listBankNotices(env);
  if (req.method === 'POST' && path === '/bank') return actOnBankNotice(req, env, admin);

  // نشاط يوم واحد لكل موظف، وحالة الربط
  if (req.method === 'GET' && path === '/day') return handleDay(req, env);
  if (req.method === 'GET' && path === '/health') return handleHealth(env);

  // GET /api/admin/reconcile
  if (req.method === 'GET' && path === '/reconcile') return handleReconcile(env);


  // GET /api/admin/diag?image=<payment_id>
  if (req.method === 'GET' && path === '/diag') {
    const pid = new URL(req.url).searchParams.get('image');
    if (pid && /^\d{10,25}$/.test(pid)) return probeImage(env, pid);
  }
  // GET /api/admin/diag
  if (req.method === 'GET' && path === '/diag') return handleDiag(env, new URL(req.url).searchParams.get('refresh') === '1');

  // GET /api/admin/audit
  if (req.method === 'GET' && path === '/audit') {
    // before: الأقدم من آخر سطر معروض. user: موظف واحد
    const q = new URL(req.url).searchParams;
    const before = Number(q.get('before')) || Number.MAX_SAFE_INTEGER;
    const who = Number(q.get('user')) || 0;
    const { results } = await env.DB.prepare(
      'SELECT a.id, a.at, a.username, u.display_name, a.action, a.target, a.result, a.details FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ' +
      `WHERE a.id < ?1 ${who ? 'AND a.user_id = ?2' : ''} ORDER BY a.id DESC LIMIT 101`,
    ).bind(...(who ? [before, who] : [before])).all();
    return json({ entries: results.slice(0, 100), more: results.length > 100 });
  }

  throw new HttpError(404, 'غير موجود.');
}
