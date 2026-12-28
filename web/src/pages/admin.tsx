// صفحة الإدارة: المستخدمون، وإضافة مستخدم، ومطابقة الأسبوع، والإيداعات، وسجل العمليات، والإشعارات.
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Field, Input, PasswordInput } from '@/components/ui/input';
import { CLOSE_MS, Modal, ModalActions, Sheet } from '@/components/ui/dialog';
import { LIST_BOX } from '@/features/cheques/ui';
import { afterOverlay } from '@/lib/back';
import { Amount, Ltr, Num } from '@/components/ltr';
import { ErrorBox, FormError, Note, ScreenHead } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, type Me, type SectionId } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { NotifyTab } from './admin-notify';
import { BankSection } from './admin-bank';
import type { BankData } from '@/lib/bankneeds';
import { replaceHash } from '@/lib/hash';
import { PLACES, placeHash } from '@/lib/places';
import { Segmented } from '@/components/ui/segmented';

// دوران فقط منذ 7/11/2026: كل مستخدم غير المدير مندوب، يرى كل الشيكات ويسجّل ويودع
const ROLE: Record<string, string> = { admin: 'مدير', rep: 'مندوب' };
const ACTION: Record<string, string> = {
  login: 'دخول', 'user.create': 'إنشاء مستخدم', 'user.disable': 'إيقاف مستخدم', 'user.enable': 'تفعيل مستخدم',
  'user.password': 'تغيير رمز سري', 'user.rep': 'تغيير رمز المندوب', 'user.vendor': 'إذن دفعة المورد', 'user.section': 'إذن قسم', 'user.box': 'ربط صندوق', 'user.name': 'تغيير الاسم الظاهر', 'coll.review': 'مراجعة زبون', 'coll.review.cancel': 'إلغاء مراجعة',
  'coll.comment': 'تعليق مراجعة في زوهو', 'passkey.add': 'تفعيل البصمة', 'passkey.clear': 'حذف البصمة', 'coll.comment.resolve': 'حسم تعليق مراجعة', setup: 'الإعداد الأولي',
  deposit: 'إيداع شيك', 'deposit.release': 'تحرير إيداع', 'stuck.resolve': 'حسم عملية منقطعة', 'deposit.reverted': 'إيداع أُلغي في زوهو',
  outcheque: 'شيك لمورد', 'edit.outcheque': 'تعديل شيك صادر', 'undo.outcheque': 'حذف شيك صادر', duty_cheque: 'شيك ضرائب أو كناس', 'undo.duty_cheque': 'حذف شيك ضرائب أو كناس', 'duty_cheque.photo': 'صورة شيك ضرائب',
  vendor_transfer: 'تحويل لمورد', 'undo.vendor_transfer': 'حذف تحويل لمورد', cash_receipt: 'قبض نقدي', 'undo.cash_receipt': 'حذف قبض نقدي',
  cash_handover: 'تسليم نقد', 'cash_handover.refuse': 'رفض استلام نقد', 'cash_handover.cancel': 'إلغاء تسليم نقد', 'undo.cash_handover': 'حذف تسليم نقد',
  cash_expense: 'مصروف', 'cash_expense.refuse': 'رفض مصروف', 'cash_expense.cancel': 'إلغاء مصروف', 'cash_expense.photo': 'صورة وصل', 'undo.cash_expense': 'حذف مصروف',
  collect: 'تحصيل يدوي', 'collect.bank': 'تحصيل من إشعار البنك', 'bank.ingest': 'استقبال إشعارات البنك', 'bank.recheck': 'إعادة فحص إشعار البنك', 'bank.close': 'إغلاق إشعار البنك',
  'coll.ack.undo': 'تراجع عن إقرار دين', 'coll.dispute': 'اعتراض على دين', 'coll.dispute.comment': 'تعليق اعتراض في زوهو', 'coll.dispute.resolve': 'حسم تعليق اعتراض', 'coll.dispute.close': 'إغلاق اعتراض',
  'push.subscribe': 'تفعيل الإشعارات', 'push.unsubscribe': 'إيقاف الإشعارات', 'push.clear': 'حذف الإشعارات', 'notify.settings': 'إعدادات الإشعارات', 'notify.send': 'إشعار يدوي',
};
const RESULT: Record<string, string> = { ok: 'تمّ', denied: 'مرفوض', error: 'خطأ' };
const DEP_STATE: Record<string, string> = { pending: 'قيد التنفيذ', done: 'تم', failed: 'لم يتم', unknown: 'بانتظار التحقق' };

type Ask = { title: string; text: string; okText: string; danger?: boolean; password?: boolean; field?: { label: string; value: string; placeholder: string; text?: boolean }; choices?: { label: string; value: string; options: { value: string; label: string }[] }; run: (v?: string) => Promise<void> };

// بطاقة تأكيد بدل نوافذ المتصفح. مع password يطلب رمزاً سرياً في حقل مخفي، ومع field نصاً قصيراً.
function AskDialog({ a, onClose }: { a: Ask; onClose: () => void }) {
  const [v, setV] = useState(a.field?.value ?? a.choices?.value ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(true);
  const finish = () => { setOpen(false); setTimeout(onClose, CLOSE_MS); };
  async function ok() {
    if (a.password && v.length < 8) { setError('الرمز السري 8 أحرف على الأقل.'); return; }
    setBusy(true);
    try { await a.run(a.password || a.field || a.choices ? v : undefined); setBusy(false); finish(); }
    catch (e) { setBusy(false); setError(errText(e)); }
  }
  return (
    <Modal open={open} onClose={finish} busy={busy} title={a.title}>
      <p>{a.text}</p>
      {a.password || a.field ? (
        <Field label={a.field ? a.field.label : 'الرمز السري الجديد (8 أحرف على الأقل)'}>
          <Input autoFocus type={a.password ? 'password' : 'text'} dir={a.field?.text ? 'auto' : 'ltr'} autoComplete={a.password ? 'new-password' : 'off'}
            autoCapitalize={a.field?.text ? 'words' : a.field ? 'characters' : undefined} spellCheck={false} placeholder={a.field?.placeholder} value={v} onChange={(e) => setV(e.target.value)} />
        </Field>
      ) : null}
      {a.choices ? (
        <Field label={a.choices.label}>
          <span className="relative block">
            <select className="block min-h-11 w-full appearance-none border border-line-strong bg-surface pe-9 ps-3 py-2 text-foreground" value={v} onChange={(e) => setV(e.target.value)}>
              {a.choices.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <ChevronDown aria-hidden className="pointer-events-none absolute end-3 top-1/2 size-4.5 -translate-y-1/2 text-muted" />
          </span>
        </Field>
      ) : null}
      {error ? <FormError>{error}</FormError> : null}
      <ModalActions>
        <Button variant={a.danger ? 'danger' : 'primary'} disabled={busy} onClick={ok}>{a.okText}</Button>
        <Button disabled={busy} onClick={finish} autoFocus={!a.password && !a.field}>إلغاء</Button>
      </ModalActions>
    </Modal>
  );
}

function Section({ title, meta, children, className }: { title: string; meta?: string; children: React.ReactNode; className?: string }) {
  return (
    // ميداني 2.0: بطاقة دون إطار، والعنوان دون خط تحته
    <section className={cn('cut-sm mt-4 bg-surface px-4 pb-4 pt-1', className)}>
      <div className="mb-2 flex items-center justify-between gap-3 pb-1 pt-3">
        <h2 className="m-0 text-lg font-bold">{title}</h2>{meta ? <span className="text-sm text-muted">{meta}</span> : null}
      </div>
      {children}
    </section>
  );
}

function Table({ head, children, empty, cols }: { head: string[]; children: React.ReactNode; empty?: string | null; cols: number }) {
  return (
    <div className="-mx-4 overflow-x-auto">
      <table className="w-full border-collapse text-base">
        <thead><tr>{head.map((h, i) => <th key={i} className="whitespace-nowrap border-b-2 border-line-strong bg-surface-alt px-2 py-2 text-start text-sm font-semibold text-muted">{h}</th>)}</tr></thead>
        <tbody className="[&>tr:nth-child(even)>td]:bg-surface-alt [&_td]:border-b [&_td]:border-line [&_td]:px-2 [&_td]:py-2 [&_td]:align-top">
          {empty ? <tr><td colSpan={cols} className="!bg-transparent py-4 text-center text-muted">{empty}</td></tr> : children}
        </tbody>
      </table>
    </div>
  );
}

// إذن كل قسم لكل موظف (26/12/2026، بطلب ZEKRI): مفتوح أو مغلق، والخادم يرفض كل طلب من قسم مغلق.
// الفتح فوري، إلا الموردين لأنه يُنشئ دفعات مورد، والإغلاق بعد تأكيد يذكر أثره
const SECTION_TEXT: Record<SectionId, { title: string; desc: string; off: string }> = {
  cheques: { title: 'شيكات الزبائن', desc: 'تسجيل وإيداع وتسليم', off: 'لن يرى الشيكات ولن يسجّل أو يودع، ولن يظهر بين الزملاء عند تسليم شيك، ولن تصله إشعارات الشيكات. إن كان في عهدته شيك، يسلّمه أو يودعه قبل ذلك.' },
  transfers: { title: 'تحويلات الزبائن', desc: 'تسجيلها ورؤيتها', off: 'لن يرى تحويلات الزبائن ولن يسجّل تحويلاً. ما سجّله من قبل يبقى كما هو.' },
  customers: { title: 'ديون الزبائن', desc: 'ديون زبائنه وفواتيرهم', off: 'لن يرى ديون زبائنه. تبقى ظاهرة لك.' },
  vendors: { title: 'للموردين', desc: 'دفعات المورد والتظهير', off: 'لن يستطيع بعدها التظهير لمورد ولا تسجيل دفعة لمورد بشيك أو تحويل. ما سجّله من قبل يبقى كما هو.' },
  box: { title: 'الصندوق', desc: 'رصيد صندوقه وحركاته، وقبض النقد من الزبائن', off: 'لن يرى رصيد صندوقه ولا حركاته، ولن يسجّل قبضاً نقدياً. ويبقى ربطه بصندوقه محفوظاً.' },
};
function UserSections({ u, setAsk, refresh }: { u: any; setAsk: (a: Ask) => void; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const save = async (s: SectionId, on: boolean) => {
    await api(`/api/admin/users/${u.id}/section`, { method: 'POST', body: { section: s, on } });
    toast(`${on ? 'فُتح' : 'أُغلق'} قسم «${SECTION_TEXT[s].title}» لـ ${u.display_name}`);
    await refresh();
  };
  const change = async (s: SectionId, on: boolean) => {
    const t = SECTION_TEXT[s];
    if (on && s !== 'vendors') {
      setBusy(true);
      try { await save(s, true); } catch (e) { toast(errText(e), 'err'); }
      setBusy(false);
      return;
    }
    setAsk({
      title: `${on ? 'فتح' : 'إغلاق'} «${t.title}» لـ ${u.display_name}`, danger: !on, okText: on ? 'افتح القسم' : 'أغلق القسم',
      text: on ? 'سيسجّل دفعة لمورد من حساب البنك، بشيك أو بتحويل. وإن كان قسم الشيكات مفتوحاً له، يظهّر شيك زبون لمورد. كل ذلك يُنشئ دفعة مورد في زوهو.' : t.off,
      run: () => save(s, on),
    });
  };
  return (
    <section aria-label="الأقسام" className="px-4 pb-4">
      <h3 className="m-0 text-base font-bold">الأقسام</h3>
      {u.role === 'admin' ? <p className="m-0 mt-1 text-sm text-muted">المدير له كل الأقسام دائماً.</p> : (
        <ul className="m-0 mt-1 list-none p-0">
          {(Object.keys(SECTION_TEXT) as SectionId[]).map((s) => {
            const on = u.sections.includes(s);
            return (
              <li key={s} data-section={s} className="flex min-h-[60px] items-center justify-between gap-3 border-b border-line py-2 last:border-b-0">
                <span className="min-w-0"><span className="block font-semibold">{SECTION_TEXT[s].title}</span><span className="block text-sm text-muted">{SECTION_TEXT[s].desc}</span></span>
                <Segmented label={'قسم ' + SECTION_TEXT[s].title} className="w-[156px] flex-none" value={on ? 'on' : 'off'}
                  onChange={(v) => { if (!busy && (v === 'on') !== on) change(s, v === 'on'); }}
                  options={[{ value: 'on', label: 'مفتوح' }, { value: 'off', label: 'مغلق' }]} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// إجراءات المستخدم في اللوحة السفلية: الرمز السري، ورمز المندوب، ثم الإيقاف أو التفعيل في آخرها.
// لا إيقاف لحسابك أنت: الخادم يرفضه، فلا يظهر.
function UserActions({ u, self, setAsk, refresh }: { u: any; self: boolean; setAsk: (a: Ask) => void; refresh: () => Promise<void> }) {
  const post = (path: string, body?: object) => api(`/api/admin/users/${u.id}/${path}`, { method: 'POST', body: body || {} });
  return (
    <div className="flex flex-col gap-2 border-t-8 border-surface-alt px-4 pb-2 pt-4">
      <h3 className="m-0 text-base font-bold">الحساب</h3>
      <p className="m-0 text-sm text-muted"><Ltr>{u.username}</Ltr> · {ROLE[u.role] || u.role} · {u.active ? 'نشط' : 'موقوف'}{u.passkeys ? ' · البصمة مفعّلة' : ''}{u.push ? ' · الإشعارات مفعّلة' : ''}</p>
      <Button onClick={() => setAsk({ title: 'رمز سري جديد لـ ' + u.display_name, text: 'أعطه الرمز الجديد بنفسك، لا في رسالة مكتوبة.', okText: 'حفظ الرمز', password: true,
        run: async (p) => { await post('password', { password: p }); toast('حُفظ الرمز السري الجديد'); await refresh(); } })}>رمز سري جديد</Button>
      {/* الاسم الظاهر: في قائمة المستخدمين والعهدة والسجل وصفحة الشيك. اسم الدخول لا يتغير */}
      <Button onClick={() => setAsk({ title: 'الاسم الظاهر لـ ' + u.display_name,
        text: 'هكذا يظهر في التطبيق: في القائمة والعهدة وصفحة الشيك. اسم الدخول لا يتغير، والعمليات القديمة تبقى بالاسم الذي سُجّلت به.',
        okText: 'حفظ الاسم', field: { label: 'الاسم الظاهر', value: u.display_name || '', placeholder: 'أمين', text: true },
        run: async (name) => { await post('name', { display_name: name }); toast('حُفظ الاسم'); await refresh(); } })}>تغيير الاسم الظاهر</Button>
      {/* رمز المندوب: يربط المستخدم بعملائه في زوهو (حقل «Owner») فيرى تحصيلهم */}
      <Button onClick={() => setAsk({ title: 'رمز المندوب لـ ' + u.display_name,
        text: u.role === 'rep' ? 'اكتبه كما في حقل «Owner» على الزبون في زوهو. يرى المندوب في «ديون الزبائن» زبائن هذا الرمز فقط.' : 'اكتبه كما في حقل «Owner» في زوهو ليرى ديون زبائنه. اتركه فارغاً لإزالته.',
        okText: 'حفظ الرمز', field: { label: 'رمز المندوب', value: u.rep_code || '', placeholder: 'AMINE' },
        run: async (code) => { await post('rep', { rep_code: code }); toast('حُفظ رمز المندوب'); await refresh(); } })}>رمز المندوب{u.rep_code ? <> (<Ltr>{u.rep_code}</Ltr>)</> : null}</Button>
      {/* ربط الصندوق: المدير يختاره من صناديق زوهو، ولا يُستنتج من الاسم */}
      <Button onClick={async () => {
        try {
          const { boxes } = await api<{ boxes: { id: string; name: string }[] }>('/api/admin/boxes');
          setAsk({ title: 'صندوق ' + u.display_name, okText: 'حفظ الربط',
            text: 'اختر صندوقه في زوهو. يرى رصيد هذا الصندوق وحركاته وحده، بعد أن تفتح له قسم «الصندوق». و«دون صندوق» يلغي الربط ويغلق القسم.',
            choices: { label: 'الصندوق في زوهو', value: u.box_account || '', options: [{ value: '', label: 'دون صندوق' }, ...boxes.map((b) => ({ value: b.id, label: b.name }))] },
            run: async (account) => { await post('box', { account }); toast(account ? 'رُبط الصندوق' : 'أُلغي ربط الصندوق'); await refresh(); } });
        } catch (e) { toast(errText(e), 'err'); }
      }}>ربط الصندوق ({u.box_account ? 'مربوط' : 'غير مربوط'})</Button>
      {/* حذف أجهزة البصمة: لهاتف ضاع أو تغيّر. يبقى الدخول بالرمز السري */}
      {u.passkeys ? (
        <Button onClick={() => setAsk({ title: 'حذف البصمة لـ ' + u.display_name, okText: 'احذف البصمة', danger: true,
          text: `سيُحذف الدخول بالبصمة من ${u.passkeys === 1 ? 'جهازه' : 'أجهزته (' + u.passkeys + ')'}. يبقى دخوله بالاسم والرمز السري، ويمكنه تفعيل البصمة من جديد.`,
          run: async () => { await post('passkeys'); toast('حُذفت البصمة'); await refresh(); } })}>حذف البصمة ({u.passkeys})</Button>
      ) : null}
      {/* حذف أجهزة الإشعارات: مثل البصمة، لهاتف ضاع أو تغيّر. يفعّلها هو من جديد من «إشعارات الهاتف» */}
      {u.push ? (
        <Button onClick={() => setAsk({ title: 'حذف الإشعارات لـ ' + u.display_name, okText: 'احذف الإشعارات', danger: true,
          text: `ستتوقف الإشعارات على ${u.push === 1 ? 'هاتفه' : 'هواتفه (' + u.push + ')'}، ولن تعود وحدها عند فتح التطبيق. يمكنه تفعيلها من جديد من «حسابي»، ثم «إشعارات الهاتف».`,
          run: async () => { await post('push'); toast('حُذفت الإشعارات'); await refresh(); } })}>حذف الإشعارات ({u.push})</Button>
      ) : null}
      {self ? null : u.active ? (
        <Button variant="danger" className="mt-4" onClick={() => setAsk({ title: 'إيقاف ' + u.display_name, text: 'سيُخرج من التطبيق فوراً، ولن يستطيع الدخول حتى تعيد تفعيله.', okText: 'إيقاف', danger: true,
          run: async () => { await post('disable'); toast('أُوقف ' + u.display_name); await refresh(); } })}>إيقاف الحساب</Button>
      ) : (
        <Button className="mt-4" onClick={async () => { try { await post('enable'); toast('فُعّل ' + u.display_name); await refresh(); } catch (e) { toast(errText(e), 'err'); } }}>تفعيل الحساب</Button>
      )}
    </div>
  );
}

// عمليات قسم «الإدارة» (26/12/2026): كل واحدة بعنوانها ‎#admin/<العملية> داخل التطبيق، وقائمتها في lib/places.ts
export default function AdminModule({ me, hash }: { me: Me; hash: string }) {
  const op = PLACES.find((p) => p.id === 'admin')!.ops.find((o) => o.href === hash);
  const tab = op?.id || '';
  // رابط قديم إلى عملية حُذفت: إلى قسم الإدارة
  useEffect(() => { if (!op) { replaceHash(placeHash('admin')); return; } document.title = op.title; window.scrollTo(0, 0); }, [op?.id]);
  const [users, setUsers] = useState<any[] | null>(null);
  const [deposits, setDeposits] = useState<any[] | null>(null);
  const [stuck, setStuck] = useState<any[] | null>(null);
  const [bank, setBank] = useState<BankData | null>(null);
  const [audit, setAudit] = useState<any[] | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  // المعرّف لا النسخة: الأقسام المفتوحة تتغير واللوحة مفتوحة
  const [sheetId, setSheetId] = useState<number | null>(null);
  const userSheet = users?.find((u) => u.id === sheetId) || null;
  const [adding, setAdding] = useState(false);
  const [nu, setNu] = useState({ display_name: '', username: '', role: 'rep', rep_code: '', password: '' });
  const [nuError, setNuError] = useState('');
  // مندوبون في زوهو (حقل «Owner») بلا حساب، والحسابات التي أُنشئت للتو برموزها السرية (تُعرض مرة واحدة)
  const [reps, setReps] = useState<any[] | null>(null);
  const [repsError, setRepsError] = useState('');
  const [created, setCreated] = useState<any[] | null>(null);
  const [rec, setRec] = useState<any>(null);
  const [recBusy, setRecBusy] = useState(false);
  const [recError, setRecError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [u, d, a, k, b] = await Promise.all([api('/api/admin/users'), api('/api/admin/deposits'), api('/api/admin/audit'), api('/api/admin/stuck'), api<BankData>('/api/admin/bank')]);
      setUsers(u.users); setDeposits(d.deposits); setAudit(a.entries); setStuck(k.items); setBank(b);
    } catch (e) { toast(errText(e), 'err'); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  const loadReps = useCallback(async () => {
    try { setReps((await api<{ reps: any[] }>('/api/admin/reps')).reps); setRepsError(''); } catch (e) { setRepsError(errText(e)); }
  }, []);
  useEffect(() => { if (tab === 'users') loadReps(); }, [tab, loadReps]);
  const importReps = () => setAsk({
    title: reps!.length === 1 ? 'إضافة مندوب من زوهو' : `إضافة ${reps!.length} مندوبين من زوهو`,
    text: 'يُنشأ لكل واحد حساب مندوب برمزه في زوهو، ورمز سري يولّده التطبيق ويظهر لك مرة واحدة بعد الإضافة. لا يُكتب شيء في زوهو.',
    okText: reps!.length === 1 ? 'أضف المندوب' : `أضف ${reps!.length} مندوبين`,
    run: async () => {
      const r = await api<{ created: any[] }>('/api/admin/reps', { method: 'POST', body: { codes: reps!.map((x) => x.code) } });
      await Promise.all([refresh(), loadReps()]);
      if (r.created.length) afterOverlay(() => setCreated(r.created)); else toast('لم يُضف أحد: لكل رمز حساب من قبل.');
    },
  });

  async function addUser(e: React.FormEvent) {
    e.preventDefault();
    setNuError('');
    try {
      await api('/api/admin/users', { method: 'POST', body: { ...nu, display_name: nu.display_name.trim(), username: nu.username.trim(), rep_code: nu.rep_code.trim() } });
      setNu({ display_name: '', username: '', role: 'rep', rep_code: '', password: '' });
      toast('أُضيف المستخدم');
      setAdding(false);
      await refresh();
    } catch (ex) { setNuError(errText(ex)); }
  }

  async function runReconcile() {
    setRecBusy(true); setRecError('');
    try { setRec(await api('/api/admin/reconcile')); } catch (e) { setRecError(errText(e)); } finally { setRecBusy(false); }
  }
  const fmtIso = (iso: string) => {
    const t = new Date(String(iso || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return Number.isNaN(t.getTime()) ? '—' : fmtDateTime(t.toISOString().slice(0, 19).replace('T', ' '));
  };

  // كل العمليات المنقطعة أو العالقة من كل الأنواع (الإيداع والتسجيل والتظهير وشيك المورد والتحويل)
  // ومعها إشعارات البنك التي لم تُحصَّل آلياً (admin-bank.tsx)
  const resolve = (k: any, outcome: 'failed' | 'done') => setAsk({
    title: outcome === 'done' ? `${k.label}: ${k.yes}` : `${k.label}: ${k.no} في زوهو`,
    danger: outcome === 'failed',
    okText: outcome === 'done' ? 'أغلقه كعملية تمت' : 'حرّر القفل',
    text: outcome === 'done'
      ? 'تأكدت أن العملية تمّت في زوهو؟ تُغلق في التطبيق كأنها تمت، ويبقى الشيك محمياً من التكرار. لا يُكتب شيء في زوهو.'
      : 'تأكدت أن العملية لم تتم في زوهو، أو صحّحتها يدوياً؟ تحرير القفل يسمح بمحاولة جديدة من التطبيق. لا يُكتب شيء في زوهو.',
    run: async () => {
      await api('/api/admin/stuck/resolve', { method: 'POST', body: { kind: k.kind, key: k.key, outcome } });
      toast(outcome === 'done' ? 'أُغلقت العملية' : 'حُرّر القفل');
      await refresh();
    },
  });

  const askFromSheet = (a: Ask) => { setSheetId(null); afterOverlay(() => setAsk(a)); };

  return (
    <>
      <ScreenHead title={op?.title || 'الإدارة'} up="admin" />
      <div className="mt-4">

        {tab === 'notify' ? <Section title="الإشعارات" meta="لكل المستخدمين" className="border-0 bg-transparent px-0"><NotifyTab /></Section> : null}

        {tab === 'users' ? <Section title="كل الحسابات">
          {!users ? <p className="text-muted">جارٍ التحميل…</p> : (
            <ul className={LIST_BOX}>
              {users.map((u) => (
                // لمس المستخدم يفتح إجراءاته في لوحة سفلية: الصف يبقى سطرين هادئين
                <li key={u.id}>
                  <button type="button" className="user-row flex min-h-[60px] w-full items-center justify-between gap-3 bg-surface px-3 py-2 text-start active:bg-surface-alt" onClick={() => setSheetId(u.id)}>
                    <span className="min-w-0">
                      <span className={cn('block font-semibold', !u.active && 'text-muted')}>{u.display_name}</span>
                      <span className="flex flex-wrap items-center gap-x-1 text-sm text-muted">
                        <Ltr>{u.username}</Ltr><span aria-hidden>·</span><span>{u.active ? 'نشط' : 'موقوف'}</span>
                        {u.rep_code ? <><span aria-hidden>·</span><span>الرمز <Ltr>{u.rep_code}</Ltr></span></> : u.role === 'rep' ? <><span aria-hidden>·</span><span className="text-warning">بلا رمز، فلا يرى ديوناً</span></> : null}
                      </span>
                    </span>
                    <Badge tone={u.active ? 'neutral' : 'warn'}>{ROLE[u.role] || u.role}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {reps && reps.length ? (
            <div className="mt-4 border-s-4 border-s-warning bg-surface-alt px-3 py-3">
              <p className="m-0 font-semibold">{reps.length === 1 ? 'مندوب في زوهو بلا حساب' : `${reps.length} مندوبين في زوهو بلا حساب`}</p>
              <ul className="m-0 mt-1 list-none p-0 text-sm text-muted">
                {reps.map((r) => <li key={r.code} className="mt-2"><span className="block font-semibold text-foreground">{r.display_name}</span>الرمز <Ltr>{r.code}</Ltr> · الدخول <Ltr>{r.username}</Ltr> · زبائنه المدينون <Num>{r.customers}</Num></li>)}
              </ul>
              <Button className="mt-3 w-full" onClick={importReps}>{reps.length === 1 ? 'أضف المندوب' : `أضف ${reps.length} مندوبين`}</Button>
            </div>
          ) : repsError ? <p className="mb-0 mt-3 text-sm text-muted">{repsError}</p> : null}
          <Button variant="primary" size="lg" className="mt-4" onClick={() => { setNuError(''); setAdding(true); }}>إضافة مستخدم</Button>
        </Section> : null}

        {tab === 'reconcile' ? <Section title="مطابقة الأسبوع" meta="آخر 7 أيام">
          <p className="mt-0 text-sm text-muted">تقرأ من زوهو فقط ولا تغيّر شيئاً. شغّلها مرة كل يوم خلال أسبوع التشغيل المتوازي.</p>
          <Button size="lg" disabled={recBusy} onClick={runReconcile}>{recBusy ? 'جارٍ المطابقة…' : 'تشغيل المطابقة'}</Button>
          {recError ? <ErrorBox>{recError}</ErrorBox> : null}
          {rec ? (
            <div>
              <h3 className="mb-2 mt-4 text-base">إيداعات سجّلها التطبيق: {rec.app.count}، منها للمراجعة: {rec.app.problems}</h3>
              {rec.app.count ? (
                <Table cols={6} head={['النتيجة', 'الزبون', 'الشيك', 'المبلغ', 'الموظف', 'الوقت']}>
                  {rec.app.items.map((d: any, i: number) => (
                    <tr key={i}>
                      <td className={d.ok ? '' : 'font-semibold'}>{d.ok ? 'سليم' : 'للمراجعة: ' + d.problem}</td>
                      <td>{d.customer || '—'}</td><td>{d.cheque_number ? <Num>{d.cheque_number}</Num> : '—'}</td>
                      <td className="whitespace-nowrap">{d.amount != null ? <Amount value={d.amount} /> : '—'}</td>
                      <td>{d.display_name || '—'}</td><td className="whitespace-nowrap"><Num>{fmtDateTime(d.finished_at || '')}</Num></td>
                    </tr>
                  ))}
                </Table>
              ) : <p className="text-muted">لا إيداعات من التطبيق في آخر 7 أيام.</p>}
              <h3 className="mb-2 mt-4 text-base">شيكات AGB مودعة من خارج التطبيق: {rec.outside.count}</h3>
              <p className="text-sm text-muted">من القسم القديم أو يدوياً في زوهو. التاريخ هو آخر تعديل للدفعة، وهو تقريبي.</p>
              {rec.outside.count ? (
                <Table cols={5} head={['الزبون', 'الشيك', 'المبلغ', 'الحالة', 'آخر تعديل']}>
                  {rec.outside.items.map((d: any, i: number) => (
                    <tr key={i}><td>{d.customer}</td><td>{d.cheque_number ? <Num>{d.cheque_number}</Num> : '—'}</td>
                      <td className="whitespace-nowrap"><Amount value={d.amount} /></td><td>{d.status}</td><td className="whitespace-nowrap"><Num>{fmtIso(d.modified)}</Num></td></tr>
                  ))}
                </Table>
              ) : <p className="text-muted">لا شيء.</p>}
            </div>
          ) : null}
        </Section> : null}

        {tab === 'verify' ? <>
          <Section title="بانتظار التحقق" meta="كل العمليات المنقطعة">
            <p className="mt-0 text-sm text-muted">عملية انقطع ردّها بعد الإرسال إلى زوهو، أو توقفت في منتصفها. تبقى مقفلة حتى تتحقق منها في زوهو وتحسمها هنا. الحسم في التطبيق وحده، ولا يُكتب شيء في زوهو.</p>
            {!stuck ? <p className="text-muted">جارٍ التحميل…</p> : !stuck.length ? <p className="mb-0 text-muted">لا شيء بانتظار التحقق.</p> : (
              <ul className={LIST_BOX}>
                {stuck.map((k) => (
                  <li key={k.kind + k.key} className="stuck-row bg-surface px-3 py-3">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block font-semibold">{k.label}: {k.party || '—'}</span>
                        <span className="flex flex-wrap gap-x-1 text-sm text-muted">
                          {k.ref ? <><span>{k.kind === 'transfer' || k.kind === 'vendor_transfer' ? 'المرجع' : 'شيك'} <Num>{k.ref}</Num></span><span aria-hidden>·</span></> : null}
                          <span>{k.display_name || '—'}</span>
                        </span>
                        <span className="block text-sm text-muted"><Num>{fmtDateTime(k.started_at)}</Num></span>
                      </span>
                      {k.amount != null ? <Amount className="shrink-0 font-semibold" value={k.amount} /> : null}
                    </span>
                    <span className="mt-1 block text-sm"><Badge tone="warn">{k.state === 'pending' ? 'توقفت في منتصفها' : 'انقطع الرد'}</Badge></span>
                    <span className="mt-2 block text-sm">{k.check}</span>
                    <span className={cn('mt-3 grid gap-2', k.can_done ? 'grid-cols-2' : 'grid-cols-1')}>
                      {k.can_done ? <Button size="sm" onClick={() => resolve(k, 'done')}>{k.yes}</Button> : null}
                      <Button size="sm" variant="danger" onClick={() => resolve(k, 'failed')}>{k.no}: حرّر القفل</Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="إشعارات بنك AGB" meta="من البريد">
            <BankSection data={bank} onChanged={refresh} />
          </Section>
          <Section title="الإيداعات" meta="آخر 100 محاولة">
            <Table cols={7} head={['الوقت', 'الموظف', 'الزبون', 'الشيك', 'المبلغ', 'الحالة', 'الرسالة']} empty={!deposits ? 'جارٍ التحميل…' : deposits.length ? null : 'لا محاولات إيداع بعد.'}>
              {(deposits || []).map((d, i) => {
                const state = d.stale ? 'unknown' : d.state;
                return (
                  <tr key={i}>
                    <td className="whitespace-nowrap"><Num>{fmtDateTime(d.started_at)}</Num></td><td>{d.display_name || '—'}</td><td>{d.customer || '—'}</td>
                    <td>{d.cheque_number ? <Num>{d.cheque_number}</Num> : '—'}</td>
                    <td className="whitespace-nowrap">{d.amount != null ? <Amount value={d.amount} /> : '—'}</td>
                    <td className="whitespace-nowrap">{DEP_STATE[state] || state}</td><td>{d.message || ''}</td>
                  </tr>
                );
              })}
            </Table>
          </Section>
        </> : null}

        {tab === 'audit' ? <Section title="سجل العمليات" meta="آخر 200 عملية">
          <Table cols={5} head={['الوقت', 'المستخدم', 'العملية', 'الهدف', 'النتيجة']} empty={!audit ? 'جارٍ التحميل…' : audit.length ? null : 'لا عمليات مسجّلة بعد.'}>
            {(audit || []).map((a, i) => (
              <tr key={i}>
                <td className="whitespace-nowrap"><Num>{fmtDateTime(a.at)}</Num></td>
                <td>{a.username ? <Ltr>{a.username}</Ltr> : <span className="text-muted">—</span>}</td>
                <td>{ACTION[a.action] || a.action}{a.action === 'user.section' && a.details ? <span className="block text-sm text-muted">{a.details}</span> : null}</td><td>{a.target ? <Ltr>{a.target}</Ltr> : ''}</td><td>{RESULT[a.result] || a.result}</td>
              </tr>
            ))}
          </Table>
        </Section> : null}
      </div>
      <Sheet open={!!userSheet} onClose={() => setSheetId(null)} title={userSheet ? userSheet.display_name : ''} action={<Button onClick={() => setSheetId(null)}>إغلاق</Button>}>
        {userSheet ? <>
          <UserSections u={userSheet} setAsk={askFromSheet} refresh={refresh} />
          <UserActions u={userSheet} self={userSheet.username === me.user.username} setAsk={askFromSheet} refresh={refresh} />
        </> : null}
      </Sheet>
      <Modal open={adding} onClose={() => setAdding(false)} title="إضافة مستخدم">
          <form onSubmit={addUser} noValidate>
            <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
              <Field label="الاسم الظاهر"><Input value={nu.display_name} onChange={(e) => setNu({ ...nu, display_name: e.target.value })} /></Field>
              <Field label="اسم الدخول"><Input dir="ltr" autoCapitalize="none" spellCheck={false} value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} /></Field>
              <Field label="الدور">
                <span className="relative block">
                  <select className="block min-h-11 w-full appearance-none border border-line-strong bg-surface pe-9 ps-3 py-2 text-foreground" value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>
                    <option value="rep">مندوب</option><option value="admin">مدير</option>
                  </select>
                  <ChevronDown aria-hidden className="pointer-events-none absolute end-3 top-1/2 size-4.5 -translate-y-1/2 text-muted" />
                </span>
              </Field>
              <Field label="رمز المندوب (كما في حقل «Owner» في زوهو)"><Input dir="ltr" autoCapitalize="characters" spellCheck={false} placeholder="AMINE" value={nu.rep_code} onChange={(e) => setNu({ ...nu, rep_code: e.target.value })} /></Field>
              <Field label="الرمز السري (8 أحرف على الأقل)"><PasswordInput autoComplete="new-password" dir="ltr" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} /></Field>
            </div>
            {nu.role === 'rep' ? <Note>يُفتح له «شيكات الزبائن» و«تحويلات الزبائن» و«ديون الزبائن». تفتح له «للموردين» أو تغلق أي قسم بلمس اسمه بعد إضافته.</Note> : null}
            <FormError>{nuError}</FormError>
            <ModalActions><Button type="submit" variant="primary">إضافة المستخدم</Button><Button onClick={() => setAdding(false)}>إلغاء</Button></ModalActions>
          </form>
      </Modal>
      {ask ? <AskDialog a={ask} onClose={() => setAsk(null)} /> : null}
      <Modal open={!!created} onClose={() => setCreated(null)} title="حسابات المندوبين الجدد">
        <p className="mt-0">احفظ هذه الرموز الآن، فلن تظهر مرة أخرى. أعطِ كل مندوب اسم دخوله ورمزه بنفسك، ويفعّل البصمة بعد أول دخول.</p>
        <ul className={LIST_BOX}>
          {(created || []).map((c) => (
            <li key={c.username} className="bg-surface px-3 py-2">
              <span className="block font-semibold">{c.display_name}</span>
              <span className="flex flex-wrap gap-x-3 text-base">
                <span>الدخول <Ltr className="font-semibold">{c.username}</Ltr></span>
                <span>الرمز <Ltr className="font-semibold select-all">{c.password}</Ltr></span>
              </span>
            </li>
          ))}
        </ul>
        <ModalActions><Button variant="primary" onClick={() => setCreated(null)}>حفظتُ الرموز</Button></ModalActions>
      </Modal>
    </>
  );
}
