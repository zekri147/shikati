// صفحة الإدارة: المستخدمون، وإضافة مستخدم، ومطابقة الأسبوع، والإيداعات، وسجل العمليات، والإشعارات.
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Field, Input, PasswordInput } from '@/components/ui/input';
import { CLOSE_MS, Modal, ModalActions, Sheet } from '@/components/ui/dialog';
import { LINES, Money, PlainHead } from '@/components/plain';
import { afterOverlay } from '@/lib/back';
import { Amount, Ltr, Num } from '@/components/ltr';
import { ErrorBox, FormError, Note, ScreenHead } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, type Me, type SectionId } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { AccountsTab } from './admin-accounts';
import { NotifyTab } from './admin-notify';
import { DayTab } from './admin-day';
import { AuditTab } from './admin-log';
import { HealthList, healthy, type Health } from './admin-health';
import { Fold } from '@/components/ui/collapsible';
import { BankSection } from './admin-bank';
import { bankNeeds, type BankData } from '@/lib/bankneeds';
import { replaceHash } from '@/lib/hash';
import { PLACES, placeHash } from '@/lib/places';
import { Switch } from '@/components/ui/switch';

// دوران فقط منذ 7/11/2026: كل مستخدم غير المدير مندوب، يرى كل الشيكات ويسجّل ويودع
const ROLE: Record<string, string> = { admin: 'مدير', rep: 'مندوب' };
const BRANCH: Record<string, string> = { ALGER: 'الجزائر', 'EL EULMA': 'العلمة' };
const DEP_STATE: Record<string, string> = { pending: 'قيد التنفيذ', done: 'تم', failed: 'لم يتم', unknown: 'بانتظار التحقق' };

type Choice = { label: string; value: string; options: { value: string; label: string }[] };
// also: قائمة ثانية تُطلب مع الأولى (الفرع مع الصندوق)، وتختفي حين تكون الأولى فارغة
type Ask = { title: string; text: string; okText: string; danger?: boolean; password?: boolean; field?: { label: string; value: string; placeholder: string; text?: boolean }; choices?: Choice; also?: Choice; run: (v?: string, also?: string) => Promise<void> };

// بطاقة تأكيد بدل نوافذ المتصفح. مع password يطلب رمزاً سرياً في حقل مخفي، ومع field نصاً قصيراً.
function AskDialog({ a, onClose }: { a: Ask; onClose: () => void }) {
  const [v, setV] = useState(a.field?.value ?? a.choices?.value ?? '');
  const [w, setW] = useState(a.also?.value ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(true);
  const finish = () => { setOpen(false); setTimeout(onClose, CLOSE_MS); };
  async function ok() {
    if (a.password && v.length < 8) { setError('الرمز السري 8 أحرف على الأقل.'); return; }
    setBusy(true);
    try { await a.run(a.password || a.field || a.choices ? v : undefined, a.also ? w : undefined); setBusy(false); finish(); }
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
      {a.choices ? <ChoiceField c={a.choices} value={v} onChange={setV} /> : null}
      {a.also && v ? <ChoiceField c={a.also} value={w} onChange={setW} /> : null}
      {error ? <FormError>{error}</FormError> : null}
      <ModalActions>
        <Button variant={a.danger ? 'danger' : 'primary'} disabled={busy} onClick={ok}>{a.okText}</Button>
        <Button disabled={busy} onClick={finish} autoFocus={!a.password && !a.field}>إلغاء</Button>
      </ModalActions>
    </Modal>
  );
}

const ChoiceField = ({ c, value, onChange }: { c: Choice; value: string; onChange: (v: string) => void }) => (
  <Field label={c.label}>
    <span className="relative block">
      <select className="block min-h-11 w-full appearance-none border border-line-strong bg-surface pe-9 ps-3 py-2 text-foreground" value={value} onChange={(e) => onChange(e.target.value)}>
        {c.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute end-3 top-1/2 size-4.5 -translate-y-1/2 text-muted" />
    </span>
  </Field>
);

function Section({ title, meta, children, className }: { title: string; meta?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('mt-6', className)}>
      <PlainHead title={title}>{meta}</PlainHead>
      {children}
    </section>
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
                <Switch label={'قسم ' + SECTION_TEXT[s].title} on={on} disabled={busy} onChange={(v) => change(s, v)} words={['مفتوح', 'مغلق']} />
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
        run: async (code) => { await post('rep', { rep_code: code }); toast('حُفظ رمز المندوب'); await refresh(); } })}><span>رمز المندوب{u.rep_code ? <> (<Ltr>{u.rep_code}</Ltr>)</> : null}</span></Button>
      {/* ربط الصندوق: المدير يختاره من صناديق زوهو، ولا يُستنتج من الاسم */}
      <Button onClick={async () => {
        try {
          const { boxes } = await api<{ boxes: { id: string; name: string }[] }>('/api/admin/boxes');
          setAsk({ title: 'صندوق ' + u.display_name, okText: 'حفظ الربط',
            text: u.role === 'admin' ? 'اختر صندوق المدير في زوهو. يظهر باسم «صندوقي» في قسم «الصندوق»، ويُسجَّل فيه القبض والمصروف والتسليم والإقفال. و«دون صندوق» يلغي الربط.'
              : 'اختر صندوقه في زوهو. يرى رصيد هذا الصندوق وحركاته وحده، بعد أن تفتح له قسم «الصندوق». والفرع هو موقع مصاريفه في زوهو. و«دون صندوق» يلغي الربط ويغلق القسم.',
            choices: { label: 'الصندوق في زوهو', value: u.box_account || '', options: [{ value: '', label: 'دون صندوق' }, ...boxes.map((b) => ({ value: b.id, label: b.name }))] },
            also: { label: 'الفرع', value: u.branch || '', options: [{ value: '', label: 'اختر الفرع' }, ...Object.entries(BRANCH).map(([value, label]) => ({ value, label }))] },
            run: async (account, branch) => { await post('box', { account, branch }); toast(account ? 'رُبط الصندوق' : 'أُلغي ربط الصندوق'); await refresh(); } });
        } catch (e) { toast(errText(e), 'err'); }
      }}>ربط الصندوق ({u.box_account ? BRANCH[u.branch] || 'مربوط، دون فرع' : 'غير مربوط'})</Button>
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
  const [health, setHealth] = useState<Health | null>(null);
  const [depsOpen, setDepsOpen] = useState(false);
  const [failed, setFailed] = useState('');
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
    // كل شاشة تطلب ما تعرضه وحده، وما تعذّر لا يُخفي الباقي
    const jobs = tab === 'users' || tab === 'audit' ? [api('/api/admin/users').then((r) => setUsers(r.users))]
      : tab === 'verify' ? [
        api('/api/admin/stuck').then((r) => setStuck(r.items)),
        api<BankData>('/api/admin/bank').then(setBank),
        api<Health>('/api/admin/health').then(setHealth),
        api('/api/admin/deposits').then((r) => setDeposits(r.deposits)),
      ] : [];
    const bad = (await Promise.allSettled(jobs)).find((r) => r.status === 'rejected');
    setFailed(bad ? errText(bad.reason) : '');
  }, [tab]);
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

  // القائمة نفسها في «المطابقة» وآخر الإيداعات: الزبون والمبلغ، ثم سطر بالباقي
  const row = (key: React.Key, title: React.ReactNode, amount: number | null, meta: React.ReactNode, note?: React.ReactNode) => (
    <li key={key} className="py-3">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-base font-semibold [overflow-wrap:anywhere]"><bdi>{title}</bdi></span>
        {amount != null ? <Money className="flex-none text-base" value={amount} /> : null}
      </span>
      <span className="flex flex-wrap gap-x-2 text-sm text-muted">{meta}</span>
      {note}
    </li>
  );
  const calm = !!stuck && !stuck.length && !!bank && !bankNeeds(bank) && !!health && healthy(health);

  const askFromSheet = (a: Ask) => { setSheetId(null); afterOverlay(() => setAsk(a)); };

  return (
    <>
      {tab === 'day' ? <DayTab /> : <ScreenHead title={op?.title || 'الإدارة'} up="admin" />}
      <div className="mt-4">
        {failed ? <ErrorBox onRetry={refresh}>{failed}</ErrorBox> : null}

        {tab === 'accounts' ? <AccountsTab /> : null}

        {tab === 'notify' ? <div className="mt-6"><NotifyTab /></div> : null}

        {tab === 'users' ? <Section title="كل المستخدمين">
          {!users ? <p className="text-muted">جارٍ التحميل…</p> : (
            <ul className={LINES}>
              {users.map((u) => (
                // لمس المستخدم يفتح إجراءاته في لوحة سفلية: الصف يبقى سطرين هادئين
                <li key={u.id}>
                  <button type="button" className="user-row flex min-h-15 w-full items-center justify-between gap-3 py-3 text-start active:bg-surface-alt" onClick={() => setSheetId(u.id)}>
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
            <div className="mt-4 bg-tile px-4 py-4">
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
          <p className="mb-3 mt-0 text-sm text-muted">تقرأ من زوهو فقط ولا تغيّر شيئاً. شغّلها مرة كل يوم خلال أسبوع التشغيل المتوازي.</p>
          <Button variant={rec ? 'plain' : 'primary'} size="lg" disabled={recBusy} onClick={runReconcile}>{recBusy ? 'جارٍ المطابقة…' : 'تشغيل المطابقة'}</Button>
          {recError ? <ErrorBox>{recError}</ErrorBox> : null}
          {rec ? (
            <div>
              <h3 className="mb-2 mt-4 text-base">إيداعات سجّلها التطبيق: {rec.app.count}، منها للمراجعة: {rec.app.problems}</h3>
              {rec.app.count ? (
                <ul className={LINES}>
                  {rec.app.items.map((d: any, i: number) => row(i, d.customer || '—', d.amount,
                    <><span>شيك <Num>{d.cheque_number || '—'}</Num></span><span>{d.display_name || '—'}</span><Num>{fmtDateTime(d.finished_at || '')}</Num></>,
                    d.ok ? null : <span className="mt-1 block text-sm font-semibold text-warning">للمراجعة: {d.problem}</span>))}
                </ul>
              ) : <p className="text-muted">لا إيداعات من التطبيق في آخر 7 أيام.</p>}
              <h3 className="mb-2 mt-4 text-base">شيكات AGB مودعة من خارج التطبيق: {rec.outside.count}</h3>
              <p className="text-sm text-muted">من القسم القديم أو يدوياً في زوهو. التاريخ هو آخر تعديل للدفعة، وهو تقريبي.</p>
              {rec.outside.count ? (
                <ul className={LINES}>
                  {rec.outside.items.map((d: any, i: number) => row(i, d.customer, d.amount,
                    <><span>شيك <Num>{d.cheque_number || '—'}</Num></span><span>{d.status}</span><Num>{fmtIso(d.modified)}</Num></>))}
                </ul>
              ) : <p className="text-muted">لا شيء.</p>}
            </div>
          ) : null}
        </Section> : null}

        {tab === 'verify' ? <>
          {calm ? <Note tone="ok"><span className="font-semibold">كل شيء سليم.</span> لا عملية معلّقة، ولا إشعار بنك ينتظرك، والربط يعمل.</Note> : null}
          <Section title="عمليات لم يصل جوابها">
            {stuck?.length ? <p className="mt-0 text-sm text-muted">ابحث عنها في زوهو، ثم أجب هنا. تبقى مقفلة حتى تجيب، ولا يُكتب شيء في زوهو.</p> : null}
            {!stuck ? <p className="text-muted">جارٍ التحميل…</p> : !stuck.length ? <p className="mb-0 text-muted">لا شيء.</p> : (
              <ul className={LINES}>
                {stuck.map((k) => (
                  <li key={k.kind + k.key} className="stuck-row py-3">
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
          <div className="mt-7"><PlainHead title="الربط" /></div>
          {health ? <HealthList h={health} /> : <p className="text-muted">{failed ? 'تعذّر الفحص.' : 'جارٍ الفحص…'}</p>}
          <Fold className="mt-4" open={depsOpen} onOpenChange={setDepsOpen} head={<span className="font-semibold">آخر محاولات الإيداع</span>}>
            {!deposits ? <p className="text-muted">جارٍ التحميل…</p> : !deposits.length ? <p className="mb-0 text-muted">لا محاولات إيداع بعد.</p> : (
              <ul className={LINES}>
                {deposits.map((d, i) => {
                  const state = d.stale ? 'unknown' : d.state;
                  return row(i, d.customer || '—', d.amount,
                    <><span>شيك <Num>{d.cheque_number || '—'}</Num></span><span>{d.display_name || '—'}</span><Num>{fmtDateTime(d.started_at)}</Num></>,
                    state === 'done' ? null : <span className="mt-1 block text-sm"><Badge tone="warn">{DEP_STATE[state] || state}</Badge>{d.message ? <span className="mt-1 block">{d.message}</span> : null}</span>);
                })}
              </ul>
            )}
          </Fold>
        </> : null}

        {tab === 'audit' ? <AuditTab users={users} /> : null}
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
        <ul className={LINES}>
          {(created || []).map((c) => (
            <li key={c.username} className="py-3">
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
