import type { Env, User } from './env';
import { zohoGet } from './zoho';
import { getView, type ChequesView } from './modules/cheques';
import { getNotifySettings, type NotifySettings } from './notifysettings';
import { STATUS, todayAlgiers } from './modules/constants';
import { countStuck } from './modules/stuck';
import { BANK_QUIET_DAYS, checkZoho, lastBankMail, markCron } from './health';
import { getSnapshot, isOld, normRep, refreshOwners } from './modules/collect';
import { hasSubscribers, notifyMany, notifySafe, type PushMessage } from './push';
import { processBankNotices } from './modules/bankmail';
import { cleanPhotos } from './modules/cashexpense';
import { newBoxes } from './modules/boxaccess';
import { newAccounts, syncAccounts } from './modules/expenseaccounts';
import { newOthers } from './modules/otheraccounts';
import { SALARY } from './modules/salary';
import { closeStates, syncCloses } from './modules/boxclose';
import { admins as adminIds, confirmers } from './modules/cashhandover';
import { isTrial } from './trial';
import { can, sectionsSql } from './sections';

// ما يُرسل من إشعارات (8/11/2026، بطلب ZEKRI). النص يذكر اسم العميل والمبلغ (اختيار ZEKRI).
// - فوراً، من الخادم عند العملية: شيك سُلّم إليك (وحين يؤكد المستلم أو يرفض، يصل من سلّمه). التسليم لعدة شيكات بإشعار واحد.
//   هذه الثلاثة برنّة (chime): بصوت الهاتف، أو برنّة داخل التطبيق إن كان مفتوحاً أمامه (24/11/2026، بطلب ZEKRI).
//   والنقد مثلها (26/12/2026): تسليم إليك، ثم تأكيده أو رفضه أو إلغاؤه لمن سلّم، وما ينقله المدير من خزنة أو إليها لصاحب الصندوق.
// - صباحاً مع التأخر: تذكير المستلم بما سُلّم إليه ولم يؤكد استلامه، مرة في اليوم.
// - كل ساعة من 7:05 إلى 20:05 بتوقيت الجزائر (المهمة المجدولة في wrangler.toml):
//   · شيك صار «مرفوضاً»: للمدير، ولمندوب العميل (cf_owner)، ولمن سجّله، ولمن كان في عهدته.
//   · صباحاً (8:00 افتراضياً): لكل من في عهدته شيكات تأخر إيداعها (أكثر من 7 أيام افتراضياً)، وللمدير ملخص التنبيهات.
//   · مرة في اليوم: مندوب كل عميل من أرصدة زوهو، لتصفية «عملائي»، حتى دون مشتركين في الإشعارات.
//   · السادسة مساءً: من تحرّك صندوقه ولم يُقفله. والفرق عند الإقفال للمدير فوراً، وقراره للموظف (29/12/2026).
// كل إشعار مجدول له مفتاح في notify_sent، فلا يتكرر إن تكررت المهمة. قراءة فقط من زوهو.

// المواعيد وتشغيل كل نوع وأيام التأخر من إعدادات المدير (src/notifysettings.ts، صفحة الإدارة)

// ——— النصوص ———

// فاصل الآلاف مسافة لا تنكسر (U+00A0): في اتجاه النص الثنائي هي فاصل أرقام لا مسافة عادية،
// فيبقى «521 900» رقماً واحداً في الإشعار العربي ولا ينقلب إلى «900 521» (بطلب ZEKRI يوم 24/11/2026)
export function money(n: number): string {
  const [i, d] = (Math.round(n * 100) / 100).toFixed(2).split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (d === '00' ? '' : ',' + d) + ' دج';
}
// العدد مع المعدود بالعربية: شيك واحد، شيكان، 3 شيكات، 11 شيكاً
function count(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  return `${n} ${n % 100 >= 3 && n % 100 <= 10 ? few : many}`;
}
const cheques = (n: number) => count(n, 'شيك واحد', 'شيكان', 'شيكات', 'شيكاً');
const days = (n: number) => count(n, 'يوم واحد', 'يومين', 'أيام', 'يوماً');
const chequeUrl = (id: string) => '/#cheques/c/' + id;

// ——— الوقت بتوقيت الجزائر ———

const algiersHour = (now: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Algiers', hour: '2-digit', hourCycle: 'h23' })
  .formatToParts(now).find((p) => p.type === 'hour')?.value);

// يحجز مفتاح الإشعار: true للمرة الأولى فقط، حتى لو تزامنت مهمتان
async function claim(env: Env, key: string): Promise<boolean> {
  const r = await env.DB.prepare('INSERT OR IGNORE INTO notify_sent (key) VALUES (?)').bind(key).run();
  return r.meta.changes > 0;
}

// عدة مفاتيح باستعلام واحد: يعيد ما حُجز منها الآن لأول مرة
async function claimMany(env: Env, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const { results } = await env.DB.prepare('INSERT OR IGNORE INTO notify_sent (key) SELECT value FROM json_each(?) RETURNING key').bind(JSON.stringify(keys)).all<{ key: string }>();
  return new Set(results.map((r) => r.key));
}

// ما أُرسل من قبل من هذه المفاتيح، دون حجز
async function sentOf(env: Env, keys: string[]): Promise<Set<string>> {
  const { results } = await env.DB.prepare('SELECT key FROM notify_sent WHERE key IN (SELECT value FROM json_each(?))').bind(JSON.stringify(keys)).all<{ key: string }>();
  return new Set(results.map((r) => r.key));
}

type UserRow = Pick<User, 'id' | 'role' | 'rep_code' | 'display_name' | 'sections'>;
async function activeUsers(env: Env): Promise<UserRow[]> {
  const { results } = await env.DB.prepare(`SELECT id, role, rep_code, display_name, ${sectionsSql('users')} FROM users WHERE active = 1`).all<UserRow>();
  return results;
}

// ——— فوراً: العهدة ———

// نص الشيكات في الإشعار: «شيك العميل بمبلغ…» لشيك واحد، و«3 شيكات مجموعها…» لأكثر،
// من قائمة الشيكات المخزّنة
async function chequesBrief(env: Env, pids: string[]): Promise<string> {
  try {
    const view = await getView(env, false);
    const list = pids.map((id) => view.all.find((x) => x.id === id)).filter((c): c is NonNullable<typeof c> => !!c);
    if (pids.length === 1 && list.length === 1) return `شيك ${list[0].customer} بمبلغ ${money(list[0].amount)}`;
    if (list.length === pids.length) return `${cheques(pids.length)} مجموعها ${money(list.reduce((t, c) => t + c.amount, 0))}`;
  } catch { /* نكمل بنص عام */ }
  return pids.length === 1 ? 'شيك' : cheques(pids.length);
}

// ‎items: الشيكات التي تمت عليها العملية، ومن سلّمها (لتأكيد الاستلام والرفض)
export async function notifyCustody(env: Env, actor: User, action: string, items: { pid: string; giver: number | null }[], to: number | null): Promise<void> {
  try {
    if (!items.length || !(await getNotifySettings(env)).handover) return;
    if (action === 'give' && to) {
      const one = items.length === 1;
      const brief = await chequesBrief(env, items.map((x) => x.pid));
      await notifySafe(env, [to], {
        title: one ? 'شيك سُلّم إليك' : 'شيكات سُلّمت إليك',
        body: `سلّمك ${actor.display_name} ${brief}. أكّد استلام${one ? 'ه' : 'ها'} في التطبيق إن كان${one ? '' : 'ت'} في يدك، ولا ${one ? 'يُودَع' : 'تُودَع'} قبل ذلك.`,
        url: '/#cheques', tag: 'custody-in', chime: true,
      });
      return;
    }
    if (action !== 'accept' && action !== 'refuse') return;
    // لمن سلّمها: يعرف أن المستلم أكّد أو رفض. كل مسلِّم بإشعار يجمع شيكاته
    const byGiver = new Map<number, string[]>();
    for (const x of items) if (x.giver && x.giver !== actor.id) byGiver.set(x.giver, [...(byGiver.get(x.giver) || []), x.pid]);
    for (const [giver, pids] of byGiver) {
      const brief = await chequesBrief(env, pids);
      const one = pids.length === 1;
      await notifySafe(env, [giver], action === 'accept'
        ? { title: 'أُكّد الاستلام', body: `أكّد ${actor.display_name} استلام ${brief}، فصار${one ? '' : 'ت'} في عهدته.`, url: one ? chequeUrl(pids[0]) : '/#cheques', tag: 'custody-out', chime: true }
        : { title: 'رُفض الاستلام', body: `رفض ${actor.display_name} استلام ${brief}، فبقي${one ? '' : 'ت'} في عهدتك.`, url: one ? chequeUrl(pids[0]) : '/#cheques', tag: 'custody-out', chime: true });
    }
  } catch (e) {
    console.error('notify custody', e instanceof Error ? e.message : e);
  }
}

// ——— فوراً: تسليم النقد بين الصناديق (26/12/2026) ———

type CashRow = { amount: number; from_name: string; to_name: string; display_name: string | null };
const CASH_URL = '/#box';

export async function notifyCash(env: Env, actor: User, kind: 'give' | 'accept' | 'refuse' | 'cancel' | 'direct', r: CashRow, to: (number | undefined)[]): Promise<void> {
  try {
    const ids = to.filter((x): x is number => !!x && x !== actor.id);
    if (!ids.length || isTrial(env) || !(await getNotifySettings(env)).handover) return;
    const m = money(r.amount);
    const text: Record<typeof kind, [string, string]> = {
      give: ['نقد سُلّم إليك', `سلّمك ${r.display_name} ${m}. عُدّ المبلغ، ثم أكّد الاستلام في التطبيق.`],
      accept: ['أُكّد استلام النقد', `أكّد ${actor.display_name} استلام ${m}، فخرج المبلغ من صندوقك.`],
      refuse: ['رُفض استلام النقد', `رفض ${actor.display_name} استلام ${m}، فبقي المبلغ في صندوقك.`],
      cancel: ['أُلغي تسليم النقد', `ألغى ${actor.display_name} تسليم ${m}، فبقي المبلغ في صندوقك.`],
      direct: ['نقد سجّله المدير', `نقل ${actor.display_name} ${m} من \u2068${r.from_name}\u2069 إلى \u2068${r.to_name}\u2069.`],
    };
    await notifySafe(env, ids, { title: text[kind][0], body: text[kind][1], url: CASH_URL, tag: kind === 'give' ? 'cash-in' : 'cash-out', chime: true });
  } catch (e) {
    console.error('notify cash', e instanceof Error ? e.message : e);
  }
}

// ——— فوراً: مصروف فوق الحد (26/12/2026): للمدير حين يُطلب، وللموظف حين يُوافَق عليه أو يُرفض ———

const EXPENSE_URL = '/#box';

export async function notifyExpense(env: Env, actor: User, kind: 'ask' | 'approve' | 'refuse' | 'done', r: { amount: number; kind: string; note: string; to_account: string | null; display_name: string | null; message: string | null }, to: number[]): Promise<void> {
  try {
    const ids = to.filter((x) => x !== actor.id);
    if (!ids.length || isTrial(env) || !(await getNotifySettings(env)).handover) return;
    const m = money(r.amount);
    const name = r.to_account ? 'مصروف شخصي' : `\u2068${r.kind}\u2069`;
    const note = `\u2068${r.note}\u2069`;
    const salary = r.kind === SALARY.kind;
    const text: Record<typeof kind, [string, string]> = {
      ask: ['مصروف ينتظر موافقتك', `${r.display_name}: ${name}، ${m}. ${r.to_account ? `${note}. فوق رصيد حسابه الجاري: وافق أو ارفض.` : salary ? 'فوق ما بقي له: وافق أو ارفض.' : 'راجع الوصف والوصل، ثم وافق أو ارفض.'}`],
      // ضمن رصيد الحساب الجاري، أو ما بقي من الراتب: سُجّل دون موافقة، فيعرف به المدير
      done: salary ? [r.kind, `دفع له ${r.display_name} ${m} من صندوقه.`] : ['مصروف شخصي', `سجّل ${r.display_name} ${m}: ${note}. من رصيد حسابه الجاري.`],
      approve: ['وُوفق على مصروفك', `وافق ${actor.display_name} على ${name}، ${m}، فخرج المبلغ من صندوقك.`],
      refuse: ['رُفض مصروفك', `رفض ${actor.display_name} ${name}، ${m}${r.message ? `: ${r.message}` : ''}. لم يُسجَّل شيء.`],
    };
    await notifySafe(env, ids, { title: text[kind][0], body: text[kind][1], url: EXPENSE_URL, tag: kind === 'done' ? (salary ? 'expense-salary' : 'expense-personal') : kind === 'ask' ? 'expense-in' : 'expense-out', chime: kind !== 'done' });
  } catch (e) {
    console.error('notify expense', e instanceof Error ? e.message : e);
  }
}

// ——— فوراً: حُصّل الشيك (29/12/2026) ———
// لمن أودع الشيك أو سجّل التحويل، من تحصيل المدير أو إشعار بريد البنك. المدير يصله إشعار التحصيل الآلي من bankmail.ts

export async function notifyCollected(env: Env, actorId: number | null, r: { pid: string; customer: string; amount: number; transfer: boolean }): Promise<void> {
  try {
    if (isTrial(env) || !(await getNotifySettings(env)).collected) return;
    const by = await env.DB.prepare(`SELECT user_id FROM ${r.transfer ? 'transfers' : 'deposits'} WHERE payment_id = ? AND state = 'done'`).bind(r.pid).first<{ user_id: number | null }>();
    const u = by?.user_id && by.user_id !== actorId ? (await activeUsers(env)).find((x) => x.id === by.user_id) : undefined;
    if (!u || u.role === 'admin' || !can(u, r.transfer ? 'transfers' : 'cheques')) return;
    // مرة واحدة لكل شيك، حتى إن تراجع المدير عن التحصيل ثم أعاده
    if (!(await claim(env, 'collected:' + r.pid))) return;
    await notifySafe(env, [u.id], {
      title: r.transfer ? 'حُصّل تحويل سجّلته' : 'حُصّل شيك أودعته',
      body: `${r.transfer ? 'تحويل' : 'شيك'} ${r.customer} بمبلغ ${money(r.amount)} دخل البنك.`,
      url: chequeUrl(r.pid), tag: 'collected-' + r.pid,
    });
  } catch (e) {
    console.error('notify collected', e instanceof Error ? e.message : e);
  }
}

// ——— إقفال الصندوق (29/12/2026) ———

export const gapText = (diff: number) => `${diff < 0 ? 'ناقص' : 'زائد'} ${money(Math.abs(diff))}`;

const sendBox = async (env: Env, to: number[], msg: Parameters<typeof notifySafe>[2]) => {
  try { if (!isTrial(env) && (await getNotifySettings(env)).box_close) await notifySafe(env, to, msg); }
  catch (e) { console.error('notify box', e instanceof Error ? e.message : e); }
};
// فوراً للمدير: عدّ موظف صندوقه وفيه فرق لا يسجّله بنفسه
export const notifyBoxGap = async (env: Env, box: { id: string; name: string }, g: { id: number; diff: number; counted: number }) => sendBox(env, await adminIds(env), {
  title: `فرق في ${box.name}`, body: `${gapText(g.diff)}. عدّ في يده ${money(g.counted)}. لا يُقفل صندوقه حتى تقرر.`, url: `/#box/gap/${g.id}`, tag: 'box-gap-' + box.id, chime: true,
});
// وللموظف قرار المدير فيه
export const notifyBoxDecision = (env: Env, actor: User, what: 'settled' | 'recount', diff: number, to: number) => sendBox(env, [to], what === 'settled'
  ? { title: 'أُقفل صندوقك', body: `سجّل ${actor.display_name} الفرق: ${gapText(diff)}. صار الفرق 0.`, url: CASH_URL, tag: 'box-close', chime: true }
  : { title: 'أعد عدّ صندوقك', body: `طلب ${actor.display_name} أن تعدّ النقد من جديد. آخر عدّ: ${gapText(diff)}.`, url: CASH_URL, tag: 'box-close', chime: true });
// فُتحت آخر مطابقة للتصحيح: للمدير إن فتحها الموظف، وللموظف إن فتحها المدير
export const notifyBoxOpened = (env: Env, actor: User, box: { id: string; name: string }, day: string, to: number[]) => sendBox(env, to, {
  title: `فُتحت مطابقة ${box.name}`, body: `فتح ${actor.display_name} مطابقة يوم ${day.split('-').reverse().map(Number).join('/')} للتصحيح. تُقفل بعدّ جديد.`, url: CASH_URL, tag: 'box-open-' + box.id, chime: true,
});

// السادسة مساءً: صندوق تحرّك اليوم ولم يُقفل، أو تغيّر بعد إقفاله، أو طلب المدير عدّه من جديد
const CLOSE_HOUR = 18;
async function notifyBoxClose({ today, closes, out }: Run): Promise<void> {
  const all = await closes();
  for (const c of all) {
    // من له أكثر من صندوق يُسمّى له
    const name = all.filter((x) => x.id === c.id).length > 1 ? `${c.title}: ` : '';
    const again = c.close.state === 'changed' || c.close.state === 'recount';
    const { days, locked } = c.close;
    if (!again && !((c.moved || days > 1) && ['open', 'never'].includes(c.close.state))) continue;
    out.push({ key: `boxclose:${today}:${c.id}:${c.box}`, to: [c.id], msg: {
      title: again ? 'أعد عدّ صندوقك' : 'أقفل صندوقك',
      body: name + (locked ? `لم تعدّه منذ ${days} أيام، فتوقف «صرفت» و«سلّمت». عُدّ النقد الآن ليعودا.` : again ? (c.close.state === 'recount' ? 'طلب المدير أن تعدّ النقد من جديد.' : 'سُجّلت حركة بعد إقفالك. عُدّ النقد الذي في يدك من جديد.') : 'عُدّ النقد الذي في يدك، واكتبه في «الصندوق» قبل أن تنهي يومك.' + (days === 2 ? ' اليوم آخر أجل: غداً يتوقف «صرفت» و«سلّمت» حتى تعدّ.' : '')),
      url: CASH_URL, tag: 'box-close-' + c.box,
    } });
  }
}

// كل صباح للمدير: مصاريف لم يُجب عنها
async function notifyExpensePending({ env, users, today, out }: Run): Promise<void> {
  const s = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM cash_expenses WHERE state = 'waiting' AND created_at <= datetime('now', '-1 hour')").first<{ n: number; amount: number }>();
  if (!s?.n) return;
  for (const u of users.filter((x) => x.role === 'admin')) {
    out.push({ key: `expense:${today}:${u.id}`, to: [u.id], msg: {
      title: 'مصاريف تنتظر موافقتك',
      body: `${s.n === 1 ? 'مصروف واحد' : `${count(s.n, '', 'مصروفان', 'مصاريف', 'مصروفاً')} مجموعها`} ${money(s.amount)}. وافق عليها أو ارفضها من «الصندوق».`,
      url: EXPENSE_URL, tag: 'expense-in',
    } });
  }
}

// حساب جديد في زوهو، مصروفاً كان أو من الحسابات الأخرى: مغلق حتى يقرر المدير. مرة واحدة لكل حساب جديد
async function notifyNewAccounts({ env, users, out }: Run): Promise<void> {
  const [spend, boxes, others] = await Promise.all([newAccounts(env), newBoxes(env).catch(() => []), newOthers(env)]);
  const list = [...spend.map((a) => ({ id: a.account_id, name: a.name })), ...others.map((a) => ({ id: a.id, name: a.title }))].sort((a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1));
  const admins = users.filter((x) => x.role === 'admin');
  // والصندوق الجديد مثله: لا يراه موظف حتى يقرر المدير
  if (boxes.length) {
    const last = boxes.map((b) => b.id).sort().pop();
    for (const u of admins) out.push({ key: `boxes:${last}:${u.id}`, to: [u.id], msg: {
      title: boxes.length === 1 ? 'صندوق جديد في زوهو' : 'صناديق جديدة في زوهو',
      body: `${boxes.map((b) => b.name).join('، ').slice(0, 120)}. ${boxes.length === 1 ? 'مغلق' : 'مغلقة'} حتى تقرر مع من ${boxes.length === 1 ? 'هو' : 'هي'}.`,
      url: '/#admin/boxes', tag: 'boxes-new',
    } });
  }
  if (!list.length) return;
  const one = list.length === 1;
  for (const u of admins) {
    out.push({ key: `accounts:${list[list.length - 1].id}:${u.id}`, to: [u.id], msg: {
      title: one ? 'حساب جديد في زوهو' : 'حسابات جديدة في زوهو',
      body: `${list.map((a) => a.name).join('، ').slice(0, 120)}. ${one ? 'مغلق' : 'مغلقة'} حتى ${one ? 'تفتحه' : 'تفتحها'}.`,
      url: '/#admin/accounts', tag: 'accounts-new',
    } });
  }
}

// كل صباح: نقد سُلّم ولم يُؤكَّد استلامه. لصاحب الصندوق، وللمدير إن لم يكن للصندوق موظف في التطبيق
async function notifyCashPending({ env, users, today, out }: Run): Promise<void> {
  const [{ results }, who] = await Promise.all([
    env.DB.prepare("SELECT to_box, amount FROM cash_handovers WHERE state = 'waiting' AND created_at <= datetime('now', '-1 hour')").all<{ to_box: string; amount: number }>(),
    confirmers(env),
  ]);
  const sums = new Map<number, { n: number; amount: number }>();
  for (const r of results) {
    const c = who.get(r.to_box);
    for (const uid of c ? [c.id] : users.filter((u) => u.role === 'admin').map((u) => u.id)) {
      const s = sums.get(uid) || { n: 0, amount: 0 };
      sums.set(uid, { n: s.n + 1, amount: s.amount + r.amount });
    }
  }
  for (const [uid, s] of sums) {
    out.push({ key: `cash:${today}:${uid}`, to: [uid], msg: {
      title: 'نقد ينتظر تأكيدك',
      body: `${s.n === 1 ? 'سُلّم إليك' : `${count(s.n, '', 'تسليمان', 'تسليمات', 'تسليماً')} مجموعها`} ${money(s.amount)} ولم تؤكد الاستلام. أكّد ما وصلك، وارفض ما لم يصلك.`,
      url: CASH_URL, tag: 'cash-in',
    } });
  }
}

// ——— كل صباح: تسليم ينتظر تأكيد المستلم (بطلب ZEKRI يوم 23/11/2026) ———

async function notifyHandoverPending({ env, users, today, view: read, out }: Run): Promise<void> {
  // ما سُلّم قبل ساعة على الأقل، فلا يصل تذكير بعد التسليم بدقائق
  const { results } = await env.DB.prepare(
    "SELECT payment_id, to_id FROM custody WHERE to_id IS NOT NULL AND since <= datetime('now', '-1 hour')",
  ).all<{ payment_id: string; to_id: number }>();
  if (!results.length) return;
  const view = await read();
  const inHand = new Map(view.all.filter((c) => c.status === STATUS.IN_HAND).map((c) => [c.id, c]));
  const byUser = new Map<number, { amount: number }[]>();
  for (const r of results) {
    const c = inHand.get(r.payment_id);
    if (c) byUser.set(r.to_id, [...(byUser.get(r.to_id) || []), c]);
  }
  for (const [uid, list] of byUser) {
    if (!users.some((u) => u.id === uid && can(u, 'cheques'))) continue;
    const one = list.length === 1;
    out.push({ key: `handover:${today}:${uid}`, to: [uid], msg: {
      title: 'استلام ينتظر تأكيدك',
      body: `${one ? 'سُلّم' : 'سُلّمت'} إليك ${cheques(list.length)} ${one ? 'بمبلغ' : 'مجموعها'} ${money(list.reduce((t, c) => t + c.amount, 0))} ولم تؤكد استلام${one ? 'ه' : 'ها'}. لا ${one ? 'يُودَع' : 'تُودَع'} قبل التأكيد.`,
      url: '/#cheques', tag: 'custody-in',
    } });
  }
}

// ——— كل ساعة: الشيكات المرفوضة ———

async function customerOwner(env: Env, customerId: string | undefined): Promise<string> {
  if (!customerId) return '';
  try {
    const r = await zohoGet<{ contact?: { cf_owner?: string; custom_field_hash?: Record<string, string> } }>(env, `/contacts/${customerId}`);
    return normRep(r.contact?.cf_owner ?? r.contact?.custom_field_hash?.cf_owner);
  } catch (e) {
    console.error('notify owner', e instanceof Error ? e.message : e);
    return '';
  }
}

async function notifyRejected({ env, users, view: read, out }: Run, send: boolean): Promise<void> {
  const view = await read();
  const rejected = view.all.filter((c) => c.status === STATUS.REJECTED);
  // أول تشغيل: الشيكات المرفوضة من قبل لا تُرسل، فلا يصل سيل إشعارات قديمة
  if (!(await env.DB.prepare("SELECT 1 FROM notify_sent WHERE key = 'seed:rejected'").first())) {
    await env.DB.batch([
      ...rejected.map((c) => env.DB.prepare('INSERT OR IGNORE INTO notify_sent (key) VALUES (?)').bind('rejected:' + c.id)),
      env.DB.prepare("INSERT OR IGNORE INTO notify_sent (key) VALUES ('seed:rejected')"),
    ]);
    return;
  }
  const admins = users.filter((u) => u.role === 'admin').map((u) => u.id);
  const key = (c: { id: string }) => 'rejected:' + c.id;
  if (!send) { await claimMany(env, rejected.map(key)); return; }
  const sent = await sentOf(env, rejected.map(key));
  const fresh = rejected.filter((c) => !sent.has(key(c)));
  if (!fresh.length) return;
  // من سجّل كل شيك، ومن هو في عهدته
  const { results: hands } = await env.DB.prepare(
    "WITH p AS (SELECT value FROM json_each(?)) SELECT payment_id, user_id AS id FROM registrations WHERE state = 'done' AND payment_id IN p UNION ALL SELECT payment_id, holder_id FROM custody WHERE payment_id IN p",
  ).bind(JSON.stringify(fresh.map((c) => c.id))).all<{ payment_id: string; id: number | null }>();
  for (const c of fresh) {
    const to = new Set(admins);
    const owner = await customerOwner(env, c.customer_id);
    if (owner) for (const u of users) if (normRep(u.rep_code) === owner) to.add(u.id);
    for (const h of hands) if (h.payment_id === c.id && h.id) to.add(h.id);
    // من أُغلق له القسم لا يصله إشعار عن شيكاته
    for (const id of to) if (!users.some((u) => u.id === id && can(u, c.transfer ? 'transfers' : 'cheques'))) to.delete(id);
    out.push({ key: key(c), to, msg: {
      title: 'شيك مرفوض',
      body: `رُفض شيك ${c.customer}${c.cheque_number ? ' رقم ' + c.cheque_number : ''} بمبلغ ${money(c.amount)}. تابعه مع الزبون.`,
      url: chequeUrl(c.id), tag: 'rejected-' + c.id,
    } });
  }
}

// ——— 8:00: الشيكات التي تأخر إيداعها، لكل من هي في عهدته ———

async function notifyLate({ env, users, today, view: read, out }: Run, lateDays: number): Promise<void> {
  const view = await read();
  const late = view.all.filter((c) => c.status === STATUS.IN_HAND && c.days > lateDays);
  if (!late.length) return;
  const { results } = await env.DB.prepare('SELECT payment_id, holder_id FROM custody WHERE holder_id IS NOT NULL').all<{ payment_id: string; holder_id: number }>();
  const holder = new Map(results.map((r) => [r.payment_id, r.holder_id]));
  for (const u of users.filter((x) => can(x, 'cheques'))) {
    const mine = late.filter((c) => holder.get(c.id) === u.id).sort((a, b) => b.days - a.days);
    if (!mine.length) continue;
    const total = mine.reduce((s, c) => s + c.amount, 0);
    const msg: PushMessage = mine.length === 1
      ? { title: 'شيك تأخر إيداعه', body: `شيك ${mine[0].customer} بمبلغ ${money(mine[0].amount)} في عهدتك منذ ${days(mine[0].days)} ولم يُودَع.`, url: chequeUrl(mine[0].id) }
      : { title: 'شيكات تأخر إيداعها', body: `في عهدتك ${cheques(mine.length)} تأخر إيداعها، مجموعها ${money(total)}. أقدمها: ${mine[0].customer} منذ ${days(mine[0].days)}.`, url: '/#cheques' };
    out.push({ key: `late:${today}:${u.id}`, to: [u.id], msg: { ...msg, tag: 'late' } });
  }
}

// ——— كل أحد صباحاً: ديون تجاوزت 90 يوماً، لكل مندوب زبائنه (29/12/2026) ———
// العدد والمجموع كما في رأس شاشة «ديون الزبائن»، فيجد المندوب ما ذكره الإشعار

async function notifyDebts({ env, users, today, out }: Run): Promise<void> {
  if (new Date(today + 'T12:00:00Z').getUTCDay() !== 0) return;
  const reps = users.filter((u) => normRep(u.rep_code) && can(u, 'customers'));
  if (!reps.length) return;
  const { customers } = await getSnapshot(env, false);
  for (const u of reps) {
    const old = customers.filter((c) => c.owner === normRep(u.rep_code) && isOld(c)).sort((a, b) => b.balance - a.balance);
    if (!old.length) continue;
    const who = count(old.length, 'زبون واحد تجاوز دينه', 'زبونان تجاوز دينهما', 'زبائن تجاوز دينهم', 'زبوناً تجاوز دينهم');
    out.push({ key: `debts:${today}:${u.id}`, to: [u.id], msg: {
      title: 'ديون قديمة هذا الأسبوع',
      body: old.length === 1 ? `${old[0].name}: ${money(old[0].balance)}، تجاوز 90 يوماً.`
        : `${who} 90 يوماً، والمجموع ${money(old.reduce((t, c) => t + c.balance, 0))}. الأكبر: ${old[0].name}، ${money(old[0].balance)}.`,
      url: '/#coll', tag: 'debts',
    } });
  }
}

// ——— 8:00: ملخص تنبيهات المدير ———

const ADMIN_LINES: [string, string][] = [
  ['rejected', 'شيكات مرفوضة'],
  ['endorse_incomplete', 'تظهير لم يكتمل'],
  ['collect_late', 'مودعة في البنك ولم تُحصَّل'],
  ['late', 'في الحوزة وتأخر إيداعها'],
  ['wrong_account', 'في حساب خطأ في زوهو'],
  ['box', 'صندوق غير مطابق'],
];

async function notifyAdmin({ env, users, today, view: read, closes, out }: Run, lateDays: number, boxes: boolean): Promise<void> {
  const key = (u: UserRow) => `admin:${today}:${u.id}`;
  const all = users.filter((u) => u.role === 'admin');
  if (!all.length) return;
  // من وصله ملخص اليوم لا يُحسب له من جديد كل ساعة
  const sent = await sentOf(env, all.map(key));
  const admins = all.filter((a) => !sent.has(key(a)));
  if (!admins.length) return;
  const view = await read();
  const ids = new Map<string, Set<string>>();
  const add = (k: string, id: string) => { if (!ids.has(k)) ids.set(k, new Set()); ids.get(k)!.add(id); };
  for (const a of view.alerts) add(a.kind, a.id);
  for (const c of view.all) if (c.status === STATUS.IN_HAND && c.days > lateDays) add('late', c.id);
  const lines = ADMIN_LINES
    .map(([k, label]) => [label, ids.get(k)?.size || 0] as const)
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `${label}: ${n}`);
  // ما يُحسم في «التحقق»: كل العمليات المنقطعة من كل الأنواع، وإشعارات البنك التي لم تُحصَّل آلياً
  const inCheques = lines.length > 0;
  const stuck = await countStuck(env);
  const bank = (await env.DB.prepare("SELECT COUNT(*) AS n FROM bank_notices WHERE state = 'review'").first<{ n: number }>())?.n || 0;
  if (bank) lines.unshift(`إشعارات البنك للمراجعة: ${bank}`);
  if (stuck) lines.unshift(`عمليات بانتظار التحقق: ${stuck}`);
  const only = !lines.length;
  // من لم يُقفل صندوقه أمس، وما ينتظر قراره من الفروق. إن تعذّرت القراءة يصل الباقي دونه
  if (boxes) {
    const open = (await closes().catch(() => [])).filter((c) => c.late).map((c) => c.name);
    const gaps = (await env.DB.prepare("SELECT COUNT(*) AS n FROM cash_counts WHERE state = 'diff'").first<number>('n')) || 0;
    if (open.length) lines.push(`صناديق لم تُقفل: ${open.join('، ')}`);
    if (gaps) lines.push(`فروق صناديق تنتظر قرارك: ${gaps}`);
  }
  if (!lines.length) return;
  for (const a of admins) {
    out.push({ key: key(a), to: [a.id], msg: { title: 'تنبيهات اليوم', body: lines.join('\n'), url: only ? CASH_URL : inCheques ? '/#cheques' : '/#admin/verify', tag: 'admin-daily' } });
  }
}

// ——— الربط: زوهو انقطع ساعتين متتاليتين، أو بريد البنك سكت (29/12/2026) ———
// تعمل دائماً ولا تُوقَف من الإعدادات: من دونها يظن المدير أن كل شيء بخير لأن الإشعارات سكتت

async function notifyHealth({ env, users, today, view, out }: Run): Promise<void> {
  const admins = users.filter((u) => u.role === 'admin').map((u) => u.id);
  if (!admins.length) return;
  const z = await checkZoho(env, view);
  if (z.down) {
    out.push({ key: `zohodown:${today}`, to: admins, msg: {
      title: 'ميداني لا يصل إلى زوهو',
      body: `${z.why} لا تسجيل من التطبيق حتى يعود. التفاصيل في «الإدارة»، ثم «التحقق».`,
      url: '/#admin/verify', tag: 'zoho-down',
    } });
  }
  const b = await lastBankMail(env);
  if (b.quiet) {
    out.push({ key: `bankquiet:${b.at}`, to: admins, msg: {
      title: 'لا إشعارات من بريد البنك',
      body: `لم يصل إشعار من AGB منذ أكثر من ${BANK_QUIET_DAYS} أيام. إن كانت في الحساب حركة، فتحقق من سكربت غوغل.`,
      url: '/#admin/verify', tag: 'bank-quiet',
    } });
  }
}

// ——— المهمة المجدولة ———

async function step(name: string, fn: () => Promise<void>) {
  try { await fn(); } catch (e) { console.error('notify ' + name, e instanceof Error ? e.message : e); }
}

// ما يحسبه تشغيل واحد لكل خطواته: القائمة وحالة الصناديق تُقرآن مرة، والإشعارات تُجمع في out ثم تُرسل معاً.
// لكل تشغيل في كلاود فلير حد من استعلامات القاعدة (50 في الخطة المجانية)، فلا خطوة تستعلم لكل شخص أو لكل صندوق وحده (31/12/2026)
interface Run {
  env: Env; users: UserRow[]; today: string;
  view: () => Promise<ChequesView>;
  closes: () => ReturnType<typeof closeStates>;
  // key: مفتاح الإشعار في notify_sent، يُحجز عند الإرسال
  out: { key: string; to: Iterable<number>; msg: PushMessage }[];
}

// ما نجح يُحفظ لبقية التشغيل، وما فشل يُعاد عند الحاجة إليه
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let saved: Promise<T> | null = null;
  return () => (saved ||= load().catch((e) => { saved = null; throw e; }));
}

async function flush({ env, out }: Run): Promise<void> {
  const list = out.splice(0);
  const fresh = await claimMany(env, list.map((o) => o.key));
  await notifyMany(env, list.filter((o) => fresh.has(o.key)));
}

// تنظيف قاعدة التطبيق: واحد كل ساعة بالدور، فيعمل كل منها ثلاث مرات في اليوم على الأقل
const CHORES: ((env: Env, sec: number) => Promise<unknown>)[] = [
  // ما انتهت مدته: المحفوظ مؤقتاً، وعدّاد محاولات الدخول
  (env, t) => env.DB.batch([
    env.DB.prepare('DELETE FROM cache WHERE expires_at < ?').bind(t - 86_400),
    env.DB.prepare('DELETE FROM login_attempts WHERE first_at < ? AND locked_until < ?').bind(t - 86_400, t),
  ]),
  // سجل العمليات: يُحفظ سنة واحدة (24/11/2026)، حتى لا يكبر دون حد
  (env) => env.DB.prepare("DELETE FROM audit_log WHERE at < datetime('now', '-365 days')").run(),
  // صور وصولات المصاريف التي لم يبقَ لها استعمال
  (env) => cleanPhotos(env),
  // حسابات المصاريف من زوهو: الجديد يدخل مغلقاً، والاسم المتغيّر والموقوف
  (env) => syncAccounts(env),
  // مفاتيح الإشعارات القديمة
  (env) => env.DB.prepare("DELETE FROM notify_sent WHERE at < datetime('now', '-120 days') AND key NOT LIKE 'seed:%' AND key NOT LIKE 'rejected:%'").run(),
];

// المهمة تعمل ثلاث مرات في الساعة (wrangler.toml)، ولكل مرة حصتها من الاستعلامات:
//   :00  بريد البنك والتنظيف    :05  الإشعارات، فترى ما حصّله البنك    :10  مطابقة الصناديق في زوهو: ما لم يكتمل من هاتف الموظف، وما انقطع رده
export async function runScheduled(env: Env, now = new Date()): Promise<void> {
  const minute = now.getUTCMinutes();
  if (minute < 5) await runWork(env, now);
  else if (minute < 10) await runNotify(env, now);
  else await step('boxes', () => syncCloses(env));
}

async function runWork(env: Env, now: Date): Promise<void> {
  await step('cron', () => markCron(env));
  await step('owners', () => refreshOwners(env));
  await step('clean', async () => { await CHORES[algiersHour(now) % CHORES.length](env, Math.floor(now.getTime() / 1000)); });
  // إشعارات بنك AGB: ما لم يُعالج بعد، وما ينتظر (شيك لم يُسجَّل إيداعه) يُعاد فحصه. لا طلب إلى زوهو إن لم يبقَ شيء
  await step('bank', async () => { await processBankNotices(env); });
}

async function runNotify(env: Env, now: Date): Promise<void> {
  // لا طلب إلى زوهو ما دام لم يفعّل أحد الإشعارات
  if (!(await hasSubscribers(env))) return;
  const hour = algiersHour(now);
  const users = await activeUsers(env);
  const cfg: NotifySettings = await getNotifySettings(env);
  const run: Run = { env, users, today: todayAlgiers(now), view: once(() => getView(env, false)), closes: once(() => closeStates(env)), out: [] };
  await step('health', () => notifyHealth(run));
  // المرفوض يُفحص دائماً: إن كان متوقفاً تُحفظ مفاتيحه دون إرسال، فلا يصل سيل قديم عند تشغيله
  await step('rejected', () => notifyRejected(run, cfg.rejected));
  // الأهم يُرسل أولاً، فلا يؤخره ما بعده ولا يُسقطه
  await step('send', () => flush(run));
  // «بعد الساعة» لا «في الساعة»: إن فاتت مهمة، تُرسل في التي بعدها، والمفتاح يمنع التكرار
  if (hour >= cfg.morning_hour) {
    if (cfg.late) await step('late', () => notifyLate(run, cfg.late_days));
    if (cfg.admin_daily) await step('admin', () => notifyAdmin(run, cfg.late_days, cfg.box_close));
    if (cfg.admin_daily) await step('accounts', () => notifyNewAccounts(run));
    if (cfg.debts_weekly) await step('debts', () => notifyDebts(run));
    if (cfg.handover_remind) await step('handover', () => notifyHandoverPending(run));
    if (cfg.handover_remind) await step('cash', () => notifyCashPending(run));
    if (cfg.handover_remind) await step('expense', () => notifyExpensePending(run));
  }
  if (cfg.box_close && hour >= CLOSE_HOUR) await step('close', () => notifyBoxClose(run));
  await step('send', () => flush(run));
}
