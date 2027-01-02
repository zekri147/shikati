// صفحة الموظف ونموذج موظف جديد (2/1/2027، بموافقة ZEKRI على الصورة): صناديقه، ثم حساباته، ثم مصروفه الشخصي، ثم أقسامه.
// ما يتغيّر هنا هو نفسه ما يتغيّر من صفحة الصندوق أو الحساب. الخادم في src/useraccess.ts.
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetOption } from '@/components/ui/dialog';
import { Field, Input, PasswordInput } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Ltr } from '@/components/ltr';
import { LINES, PlainHead, PlainTop } from '@/components/plain';
import { SearchLine } from '@/components/search';
import { Empty, ErrorBox, FormError, HomeButton, Note, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, type Me, type SectionId } from '@/lib/api';
import { BRANCH, BRANCHES } from '@/lib/access';
import { countNoun, fmtDateTime, iso } from '@/lib/format';
import { goTo, replaceHash } from '@/lib/hash';
import { AskDialog, type Ask } from './admin-ask';
import type { Kind } from './admin-boxes';

// دوران فقط منذ 7/11/2026: كل مستخدم غير المدير مندوب، يرى كل الشيكات ويسجّل ويودع
export const ROLE: Record<string, string> = { admin: 'مدير', rep: 'مندوب' };
const LIST = '#admin/users';

type Account = { id: string; name: string; group: string; all: boolean; on: boolean };
type BoxLine = { id: string; name: string; code: string; kind: Kind; owner: number | null };
type Access = { last_login: string; branch: string; accounts: Account[]; boxes: BoxLine[] | null;
  personal: { current: string; advance: string; name: string; stale: boolean } | null; wage: { id: string; name: string; stale: boolean } | null; wages: { id: string; name: string }[]; salary: boolean; currents: { id: string; name: string }[]; advances: { id: string; name: string }[] };

const accountsWord = (n: number) => (n === 1 ? 'حساب واحد' : n === 2 ? 'حسابان' : countNoun(n, 'حسابات', 'حساباً'));
const Head = ({ title }: { title: React.ReactNode }) => <PlainTop title={title} onBack={() => goTo(LIST)} end={<HomeButton />} />;

// سطر يفتح ما يغيّره: الاسم، وتحته حاله الآن
function Line({ title, sub, onClick, disabled }: { title: string; sub: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <li>
      <button type="button" disabled={disabled} className="flex min-h-15 w-full items-center justify-between gap-3 py-3 text-start active:bg-surface-alt disabled:opacity-55" onClick={onClick}>
        <span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block text-sm text-muted [overflow-wrap:anywhere]">{sub}</span></span>
        <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
      </button>
    </li>
  );
}

// إذن كل قسم لكل موظف (26/12/2026، بطلب ZEKRI): مفتوح أو مغلق، والخادم يرفض كل طلب من قسم مغلق.
// الفتح فوري، إلا الموردين لأنه يُنشئ دفعات مورد، والإغلاق بعد تأكيد يذكر أثره
const SECTION_TEXT: Record<SectionId, { title: string; desc: string; off: string }> = {
  cheques: { title: 'شيكات الزبائن', desc: 'تسجيل وإيداع وتسليم', off: 'لن يرى الشيكات ولن يسجّل أو يودع، ولن يظهر بين الزملاء عند تسليم شيك، ولن تصله إشعارات الشيكات. إن كان في عهدته شيك، يسلّمه أو يودعه قبل ذلك.' },
  transfers: { title: 'تحويلات الزبائن', desc: 'تسجيلها ورؤيتها', off: 'لن يرى تحويلات الزبائن ولن يسجّل تحويلاً. ما سجّله من قبل يبقى كما هو.' },
  customers: { title: 'ديون الزبائن', desc: 'ديون زبائنه وفواتيرهم', off: 'لن يرى ديون زبائنه. تبقى ظاهرة لك.' },
  vendors: { title: 'للموردين', desc: 'دفعات المورد والتظهير', off: 'لن يستطيع بعدها التظهير لمورد ولا تسجيل دفعة لمورد بشيك أو تحويل. ما سجّله من قبل يبقى كما هو.' },
  box: { title: 'الصندوق', desc: 'رصيد صندوقه وحركاته، وقبض النقد من الزبائن', off: 'لن يرى رصيد صندوقه ولا حركاته، ولن يسجّل قبضاً نقدياً. ويبقى صندوقه معه.' },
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
    <ul className={LINES}>
      {(Object.keys(SECTION_TEXT) as SectionId[]).map((s) => {
        const on = u.sections.includes(s);
        return (
          <li key={s} data-section={s} className="flex min-h-15 items-center justify-between gap-3 py-2">
            <span className="min-w-0"><span className="block font-semibold">{SECTION_TEXT[s].title}</span><span className="block text-sm text-muted">{SECTION_TEXT[s].desc}</span></span>
            <Switch label={'قسم ' + SECTION_TEXT[s].title} on={on} disabled={busy} onChange={(v) => change(s, v)} words={['نعم', 'لا']} />
          </li>
        );
      })}
    </ul>
  );
}

// سطر بمفتاح: نعم أو لا
function Flip({ title, sub, on, onChange, disabled, words = ['نعم', 'لا'], id, label }: { title: React.ReactNode; sub?: React.ReactNode; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; words?: [string, string]; id?: string; label: string }) {
  return (
    <li data-flip={id} className="flex min-h-15 items-center justify-between gap-3 py-2">
      <span className="min-w-0"><span className="block font-semibold [overflow-wrap:anywhere]">{title}</span>{sub ? <span className="block text-sm text-muted [overflow-wrap:anywhere]">{sub}</span> : null}</span>
      <Switch label={label} on={on} disabled={disabled} words={words} onChange={onChange} />
    </li>
  );
}

// حسابات المصاريف لموظف واحد (‎#admin/users/<رقمه>/accounts): مفتاح لكل حساب، يُحفظ فوراً
export function UserAccounts({ id }: { id: number }) {
  const [name, setName] = useState('');
  const [a, setA] = useState<Account[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const load = useCallback(async () => {
    try {
      const [list, access] = await Promise.all([api<{ users: any[] }>('/api/admin/users'), api<Access>(`/api/admin/users/${id}/access`)]);
      const one = list.users.find((x) => x.id === id);
      if (!one || one.role === 'admin') { replaceHash(one ? `${LIST}/${id}` : LIST); return; }
      setName(one.display_name); setA(access.accounts); setError('');
      document.title = 'حسابات ' + one.display_name;
    } catch (e) { setError(errText(e)); }
  }, [id]);
  useEffect(() => { window.scrollTo(0, 0); load(); }, [load]);
  const top = <PlainTop title={name ? `حسابات ${name}` : 'الحسابات'} onBack={() => goTo(`${LIST}/${id}`)} end={<HomeButton />} />;
  if (!a) return <>{top}<div className="mt-4">{error ? <ErrorBox onRetry={load}>{error}</ErrorBox> : <SkeletonList rows={8} />}</div></>;
  const set = async (x: Account, on: boolean) => {
    setBusy(true);
    try { await api(`/api/admin/users/${id}/access`, { method: 'POST', body: { id: x.id, on } }); await load(); } catch (e) { toast(errText(e), 'err'); }
    setBusy(false);
  };
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = a.filter((x) => words.every((w) => `${x.name} ${x.group}`.toLowerCase().includes(w)));
  const groups = [...list.reduce((m, x) => m.set(x.group, [...(m.get(x.group) || []), x]), new Map<string, Account[]>())];
  return (
    <>
      {top}
      {error ? <ErrorBox>{error}</ErrorBox> : null}
      <p className="mb-0 mt-3 text-base text-muted">يسجّل في {accountsWord(a.filter((x) => x.on).length)}. ما تطفئه هنا يختفي من عنده وحده.</p>
      <SearchLine className="mt-3" label="ابحث عن حساب" placeholder="ابحث بالاسم" value={q} onChange={setQ} onClose={q ? () => setQ('') : undefined} />
      {groups.map(([g, items]) => (
        <section key={g} className="mt-6">
          <h2 className="m-0 text-sm font-semibold text-muted">{g ? <bdi className="block text-right">{g}</bdi> : 'دون مجموعة في زوهو'}</h2>
          <ul className={LINES}>{items.map((x) => <Flip key={x.id} id={x.id} label={x.name} title={<bdi className="block text-right">{x.name}</bdi>} on={x.on} disabled={busy} onChange={(v) => set(x, v)} />)}</ul>
        </section>
      ))}
      {list.length ? null : <div className="mt-6"><Empty>{words.length ? 'لا حساب يطابق البحث.' : 'لا حسابات مصاريف في زوهو.'}</Empty></div>}
    </>
  );
}

export function UserPage({ me, id }: { me: Me; id: number }) {
  const [u, setU] = useState<any>(null);
  const [a, setA] = useState<Access | null>(null);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [names, setNames] = useState(new Map<number, string>());
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    try {
      const [list, access] = await Promise.all([api<{ users: any[] }>('/api/admin/users'), api<Access>(`/api/admin/users/${id}/access`)]);
      const one = list.users.find((x) => x.id === id);
      if (!one) { replaceHash(LIST); return; }
      setU(one); setA(access); setError(''); setNames(new Map(list.users.map((x) => [x.id, x.display_name])));
      document.title = one.display_name;
    } catch (e) { setError(errText(e)); }
  }, [id]);
  useEffect(() => { window.scrollTo(0, 0); load(); }, [load]);

  if (!u || !a) return <><Head title="الموظف" /><div className="mt-4">{error ? <ErrorBox onRetry={load}>{error}</ErrorBox> : <SkeletonList rows={8} />}</div></>;
  const boss = u.role === 'admin';
  const post = (path: string, body?: object) => api(`/api/admin/users/${u.id}/${path}`, { method: 'POST', body: body || {} });
  const then = async (text: string) => { toast(text); await load(); };

  const phone = [u.passkeys ? 'البصمة' : '', u.push ? 'الإشعارات' : ''].filter(Boolean);
  const his = (a.boxes || []).filter((b) => b.owner === u.id);
  // ما لا أحد معه من صناديق العمل يظهر بمفتاحه، والباقي من «أعطه صندوقاً آخر»
  const free = (a.boxes || []).filter((b) => b.kind === 'work' && !b.owner);
  const rest = (a.boxes || []).filter((b) => b.owner !== u.id && !free.includes(b));
  const boxOpen = u.sections.includes('box');

  const saveBox = async (b: BoxLine, kind: Kind, owner: number | null, branch = '') => {
    await api('/api/admin/boxes/' + b.id, { method: 'POST', body: { kind, owner, branch } });
    await then(owner ? 'صار الصندوق معه' : 'لم يعد الصندوق معه');
  };
  const giveBox = async (b: BoxLine) => {
    setAdding(false);
    const kind: Kind = b.kind === 'closed' ? 'work' : b.kind;
    const from = b.owner ? names.get(b.owner) || 'موظف آخر' : '';
    const ask = kind === 'work' && !a.branch;
    // بلا سؤال حين لا يُؤخذ من أحد وفرعه معروف
    if (!from && !ask && b.kind !== 'closed') {
      setSaving(true);
      try { await saveBox(b, kind, u.id); } catch (e) { toast(errText(e), 'err'); }
      setSaving(false);
      return;
    }
    setAsk({ title: `صندوق لـ ${u.display_name}`, okText: 'أعطه الصندوق',
      text: [`${iso(b.name)}.`, from ? `هو الآن مع ${from}، فيخرج من عنده.` : '', b.kind === 'closed' ? 'كان مغلقاً، فيُفتح للعمل.' : '', ask ? 'اختر فرعه: منه يُعرف موقع مصاريفه في زوهو.' : ''].filter(Boolean).join(' '),
      ...(ask ? { choices: { label: 'الفرع', value: '', options: [{ value: '', label: 'اختر الفرع' }, ...BRANCHES] } } : {}),
      run: async (branch) => saveBox(b, kind, u.id, ask ? branch : '') });
  };
  const takeBox = (b: BoxLine) => setAsk({ title: 'أخذ الصندوق', danger: true, okText: 'خذ الصندوق منه',
    text: `${iso(b.name)} لا يبقى مع ${u.display_name}.${his.length === 1 && !boss ? ' وهو صندوقه الوحيد، فيُغلق له قسم «الصندوق».' : ''} ما سُجّل من قبل يبقى كما هو.`, run: () => saveBox(b, b.kind, null) });
  // المصروف الشخصي ودفع الراتب (2/1/2027، بموافقة ZEKRI): كلاهما يكتب في زوهو من صندوقه، فيُفتح ببطاقة تذكر أثره
  const askPersonal = () => {
    const list = (l: { id: string; name: string }[]) => l.map((x) => ({ value: x.id, label: x.name }));
    setAsk({ title: 'المصروف الشخصي لـ ' + u.display_name, okText: 'احفظ',
      text: `يسجّل ما يأخذه لنفسه من صندوقه: فوراً على حسابه الجاري إن كفاه رصيده، وإلا ${boss ? 'فعلى' : 'ينتظر موافقتك ويُحسب على'} تسبيقه. لا يمسّ مصاريف الشركة.`,
      choices: { label: 'حسابه الجاري في زوهو', value: a.personal && a.currents.some((x) => x.id === a.personal!.current) ? a.personal.current : '', options: [{ value: '', label: 'اختر حسابه الجاري' }, ...list(a.currents)] },
      also: { label: 'حساب تسبيقه', value: a.personal && a.advances.some((x) => x.id === a.personal!.advance) ? a.personal.advance : '', options: [{ value: '', label: 'اختر حساب تسبيقه' }, ...list(a.advances)] },
      run: async (current, advance) => { if (!current) throw new Error('اختر حسابه الجاري.'); await post('pay', { current, advance }); await then('فُتح المصروف الشخصي'); } });
  };
  const stopPersonal = () => setAsk({ title: 'إغلاق المصروف الشخصي', danger: true, okText: 'أغلقه', text: `لن يجد ${u.display_name} «مصروفي الشخصي» حين يصرف. ما سُجّل من قبل يبقى كما هو.`,
    run: async () => { await post('pay', { current: '', advance: '' }); await then('أُغلق المصروف الشخصي'); } });
  const askSalary = (on: boolean) => setAsk({ title: `${on ? 'دفع' : 'إيقاف دفع'} راتب سمير`, danger: !on, okText: on ? 'اسمح له بالدفع' : 'أوقف الدفع',
    text: on ? `يدفع ${u.display_name} راتب سمير من صندوقه: فوراً حتى ما بقي له، وفوقه بموافقتك. يُسجَّل مصروفاً في زوهو ويصلك إشعار.` : `لن يجد ${u.display_name} «راتب سمير» حين يصرف. ما دفعه من قبل يبقى كما هو.`,
    run: async () => { await post('pay', { salary: on }); await then(on ? 'صار يدفع الراتب' : 'أُوقف دفع الراتب'); } });
  // حساب راتبه هو (2/1/2027): نقص صندوقه يُسجَّل عليه بعد موافقة المدير. والشريك نقصه على حسابه الجاري
  const askWage = () => setAsk({ title: 'حساب راتب ' + u.display_name, okText: 'احفظ', text: 'إن نقص صندوقه ولم يجد السبب، يُسجَّل النقص على هذا الحساب بعد موافقتك.',
    choices: { label: 'حساب راتبه في زوهو', value: a.wage && !a.wage.stale ? a.wage.id : '', options: [{ value: '', label: 'بلا حساب' }, ...a.wages.map((x) => ({ value: x.id, label: x.name }))] },
    run: async (wage) => { await post('pay', { wage: wage || '' }); await then('حُفظ حساب راتبه'); } });
  const left = his.length ? ' راجع صندوقه أولاً: استلم ما فيه، ثم أعطه لغيره أو أغلقه.' : '';

  return (
    <>
      <Head title={u.display_name} />
      {error ? <div className="mt-4"><ErrorBox>{error}</ErrorBox></div> : null}
      <p className="mb-0 mt-3 text-base text-muted">{ROLE[u.role] || u.role}، {u.active ? 'نشط' : <span className="font-semibold text-warning">موقوف</span>}. {a.last_login ? <>آخر دخول <Ltr>{fmtDateTime(a.last_login)}</Ltr></> : 'لم يدخل بعد'}</p>

      <section className="mt-7" data-part="boxes">
        <PlainHead title={boss ? 'صناديقي' : 'صناديقه'} />
        {!boss && his.length && !boxOpen ? <p className="mb-0 mt-1 text-sm text-warning">قسم «الصندوق» مغلق له، فلا يظهر له صندوقه.</p> : null}
        {!a.boxes ? <p className="m-0 mt-1 text-sm text-warning">تعذّرت قراءة الصناديق من زوهو. حدّث الشاشة بعد قليل.</p> : <>
          <ul className={LINES}>{[...his, ...free].map((b) => (
            <Flip key={b.id} id={b.id} label={b.name} title={<bdi className="block text-right">{b.name}</bdi>} sub={b.kind === 'store' ? 'للتخزين' : undefined} on={b.owner === u.id} disabled={saving}
              onChange={(v) => (v ? giveBox(b) : takeBox(b))} />))}</ul>
          {rest.length ? <button type="button" data-add-box onClick={() => setAdding(true)} className="flex min-h-13 w-full items-center text-start font-semibold active:bg-surface-alt">+ {boss ? 'خذ' : 'أعطه'} صندوقاً {his.length ? 'آخر' : ''}</button> : null}
        </>}
      </section>

      <section className="mt-7" data-part="accounts">
        <PlainHead title={boss ? 'حساباتي' : 'حساباته'} />
        {boss ? <p className="m-0 mt-1 text-muted">تسجّل في كل حسابات المصاريف، وتحوّل إلى كل حساب آخر فتحته.</p> : (
          <ul className={LINES}>
            <Line title="المصاريف" sub={a.accounts.some((x) => x.on) ? `يسجّل في ${accountsWord(a.accounts.filter((x) => x.on).length)}` : 'لا شيء'} onClick={() => { location.hash = `${LIST}/${u.id}/accounts`; }} />
            <li className="flex min-h-15 flex-col justify-center py-3"><span className="font-semibold">الحسابات الأخرى</span><span className="text-sm text-muted">لا شيء. التحويل إليها لك وحدك.</span></li>
            <Flip id="salary" label="يدفع راتب سمير" title="راتب سمير" sub="يدفعه من صندوقه، حتى ما بقي له" on={a.salary} onChange={askSalary} />
          </ul>
        )}
      </section>

      <section className="mt-7" data-part="personal">
        <PlainHead title={boss ? 'مصروفي الشخصي' : 'مصروفه الشخصي'} />
        <ul className={LINES}>
          <Flip id="personal" label="المصروف الشخصي" title={boss ? 'حسابي الجاري وتسبيقي' : 'حسابه الجاري وتسبيقه'} on={!!a.personal} onChange={(v) => (v ? askPersonal() : stopPersonal())}
            sub={!a.personal ? 'مغلق' : a.personal.stale ? <span className="text-warning">أحد الحسابين صار أباً أو أُوقف في زوهو. أطفئه ثم اختر من جديد.</span> : <bdi>{a.personal.name}</bdi>} />
        </ul>
      </section>

      {boss || a.personal ? null : (
        <section className="mt-7" data-part="wage">
          <PlainHead title="راتبه" />
          <ul className={LINES}><Line title="حساب راتبه" sub={!a.wage ? his.length ? <span className="text-warning">لم يُختر، فلا يُسجَّل نقص صندوقه</span> : 'لم يُختر' : a.wage.stale ? <span className="text-warning">صار أباً أو أُوقف في زوهو. اختر غيره.</span> : <bdi>{a.wage.name}</bdi>} onClick={askWage} /></ul>
        </section>
      )}

      <section className="mt-7" aria-label="الأقسام">
        <PlainHead title="الأقسام" />
        {boss ? <p className="m-0 mt-1 text-muted">المدير له كل الأقسام دائماً.</p> : <UserSections u={u} setAsk={setAsk} refresh={load} />}
      </section>

      <section className="mt-7">
        <PlainHead title={boss ? 'حسابي' : 'حسابه'} />
        <ul className={LINES}>
          {/* الاسم الظاهر: في قائمة الموظفين والعهدة والسجل وصفحة الشيك. اسم الدخول لا يتغير */}
          <Line title="الاسم الظاهر" sub={u.display_name} onClick={() => setAsk({ title: 'الاسم الظاهر لـ ' + u.display_name,
            text: 'هكذا يظهر في التطبيق: في القائمة والعهدة وصفحة الشيك. اسم الدخول لا يتغير، والعمليات القديمة تبقى بالاسم الذي سُجّلت به.',
            okText: 'حفظ الاسم', field: { label: 'الاسم الظاهر', value: u.display_name || '', placeholder: 'أمين', text: true },
            run: async (name) => { await post('name', { display_name: name }); await then('حُفظ الاسم'); } })} />
          <Line title="الرمز السري" sub={<>الدخول <Ltr>{u.username}</Ltr></>} onClick={() => setAsk({ title: 'رمز سري جديد لـ ' + u.display_name, text: 'أعطه الرمز الجديد بنفسك، لا في رسالة مكتوبة.', okText: 'حفظ الرمز', password: true,
            run: async (p) => { await post('password', { password: p }); await then('حُفظ الرمز السري الجديد'); } })} />
          {/* رمز المندوب: يربط الموظف بزبائنه في زوهو (حقل «Owner») فيرى ديونهم */}
          <Line title="رمز المندوب" sub={u.rep_code ? <>زبائن الرمز <Ltr>{u.rep_code}</Ltr></> : boss ? 'بلا رمز' : <span className="text-warning">بلا رمز، فلا يرى ديوناً</span>} onClick={() => setAsk({ title: 'رمز المندوب لـ ' + u.display_name,
            text: boss ? 'اكتبه كما في حقل «Owner» في زوهو ليرى ديون زبائنه. اتركه فارغاً لإزالته.' : 'اكتبه كما في حقل «Owner» على الزبون في زوهو. يرى المندوب في «ديون الزبائن» زبائن هذا الرمز فقط.',
            okText: 'حفظ الرمز', field: { label: 'رمز المندوب', value: u.rep_code || '', placeholder: 'AMINE' },
            run: async (code) => { await post('rep', { rep_code: code }); await then('حُفظ رمز المندوب'); } })} />
          {/* منه موقع مصاريفه في زوهو */}
          <Line title="الفرع" sub={a.branch ? BRANCH[a.branch] : his.length ? <span className="text-warning">دون فرع، فلا يُسجَّل مصروف</span> : 'دون فرع'} onClick={() => setAsk({ title: 'فرع ' + u.display_name, okText: 'احفظ الفرع',
            text: 'هو موقع مصاريفه في زوهو. ما سُجّل من قبل لا يتغيّر.', choices: { label: 'الفرع', value: a.branch, options: [{ value: '', label: 'اختر الفرع' }, ...BRANCHES] },
            run: async (branch) => { await post('branch', { branch }); await then('حُفظ الفرع'); } })} />
          {/* هاتف ضاع أو تغيّر: يبقى الدخول بالرمز السري، ويفعّلهما من جديد من «حسابي» */}
          {u.passkeys ? <Line title="احذف البصمة" sub={u.passkeys === 1 ? 'مفعّلة على جهاز واحد' : `مفعّلة على ${u.passkeys} أجهزة`} onClick={() => setAsk({ title: 'حذف البصمة لـ ' + u.display_name, okText: 'احذف البصمة', danger: true,
            text: `سيُحذف الدخول بالبصمة من ${u.passkeys === 1 ? 'جهازه' : 'أجهزته (' + u.passkeys + ')'}. يبقى دخوله بالاسم والرمز السري، ويمكنه تفعيل البصمة من جديد.`,
            run: async () => { await post('passkeys'); await then('حُذفت البصمة'); } })} /> : null}
          {u.push ? <Line title="احذف الإشعارات" sub={u.push === 1 ? 'مفعّلة على هاتف واحد' : `مفعّلة على ${u.push} هواتف`} onClick={() => setAsk({ title: 'حذف الإشعارات لـ ' + u.display_name, okText: 'احذف الإشعارات', danger: true,
            text: `ستتوقف الإشعارات على ${u.push === 1 ? 'هاتفه' : 'هواتفه (' + u.push + ')'}، ولن تعود وحدها عند فتح التطبيق. يمكنه تفعيلها من جديد من «حسابي»، ثم «إشعارات الهاتف».`,
            run: async () => { await post('push'); await then('حُذفت الإشعارات'); } })} /> : null}
        </ul>
        {phone.length ? null : <p className="mb-0 mt-2 text-sm text-muted">لم يفعّل البصمة ولا الإشعارات على هاتفه.</p>}
        {/* لا إيقاف لحسابك أنت: الخادم يرفضه، فلا يظهر */}
        {u.username === me.user.username ? null : u.active ? (
          <Button variant="danger" className="mt-6 w-full" onClick={() => setAsk({ title: 'إيقاف ' + u.display_name, okText: 'أوقف الحساب', danger: true,
            text: `سيُخرج من التطبيق فوراً، ولن يستطيع الدخول حتى تعيد تفعيله.${left} وإن كان في عهدته شيك، يسلّمه قبل ذلك.`,
            run: async () => { await post('disable'); await then('أُوقف ' + u.display_name); } })}>أوقف الحساب</Button>
        ) : (
          <Button className="mt-6 w-full" onClick={async () => { try { await post('enable'); await then('فُعّل ' + u.display_name); } catch (e) { toast(errText(e), 'err'); } }}>فعّل الحساب</Button>
        )}
      </section>
      {ask ? <AskDialog a={ask} onClose={() => setAsk(null)} /> : null}
      <Sheet open={adding} onClose={() => setAdding(false)} title="أي صندوق؟" action={<Button onClick={() => setAdding(false)}>إغلاق</Button>}>
        {rest.map((b) => <SheetOption key={b.id} selected={false} label={<bdi className="text-right">{b.name}</bdi>} meta={b.owner ? `مع ${names.get(b.owner) || 'موظف آخر'}` : b.kind === 'store' ? 'للتخزين' : 'مغلق'} onClick={() => giveBox(b)} />)}
      </Sheet>
    </>
  );
}

// ——— موظف جديد ———

const DEFAULTS: SectionId[] = ['cheques', 'transfers', 'customers'];

export function NewUser() {
  const [f, setF] = useState({ display_name: '', username: '', password: '', role: 'rep', rep_code: '', like: '', account: '', branch: '' });
  const [users, setUsers] = useState<any[] | null>(null);
  const [boxes, setBoxes] = useState<BoxLine[] | null>(null);
  const [peer, setPeer] = useState<Access | null>(null);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setFailed('');
    api<{ users: any[] }>('/api/admin/users').then((r) => setUsers(r.users), (e) => setFailed(errText(e)));
    // ما لا أحد معه. زوهو لا يرد: يُضاف الموظف دون صندوق، ويأخذه من صفحته بعدها
    api<{ boxes: BoxLine[] }>('/api/admin/boxes').then((r) => setBoxes(r.boxes.filter((b) => !b.owner && b.kind !== 'store')), () => setBoxes([]));
  }, []);
  useEffect(() => { document.title = 'موظف جديد'; window.scrollTo(0, 0); load(); }, [load]);
  const set = (o: Partial<typeof f>) => { setF((x) => ({ ...x, ...o })); setError(''); };
  const rep = f.role === 'rep';
  const like = users?.find((u) => String(u.id) === f.like);
  useEffect(() => {
    setPeer(null);
    if (!like) return;
    let on = true;
    // الفرع من زميله، إلا إن اختاره المدير
    setF((x) => ({ ...x, branch: x.branch || like.branch || '' }));
    api<Access>(`/api/admin/users/${like.id}/access`).then((r) => { if (on) setPeer(r); }, (e) => { if (on) setError(errText(e)); });
    return () => { on = false; };
  }, [like?.id]);

  const box = boxes?.find((b) => b.id === f.account);
  const name = f.display_name.trim();
  const opens = [...(like ? like.sections : DEFAULTS).filter((s: SectionId) => s !== 'box'), ...(box ? ['box'] : [])] as SectionId[];
  const spends = peer ? peer.accounts.filter((x) => x.on).length : null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name) return setError('اكتب اسمه.');
    if (!f.username.trim()) return setError('اكتب اسم الدخول، بحروف لاتينية صغيرة.');
    if (f.password.length < 8) return setError('الرمز السري 8 أحرف على الأقل.');
    if (rep && !f.rep_code.trim()) return setError('اكتب رمز المندوب كما في حقل «Owner» في زوهو.');
    if (rep && f.account && !f.branch) return setError('اختر فرعه: منه يُعرف موقع مصاريفه في زوهو.');
    setBusy(true); setError('');
    try {
      const r = await api<{ id: number }>('/api/admin/users', { method: 'POST', body: {
        display_name: name, username: f.username.trim(), password: f.password, role: f.role, rep_code: f.rep_code.trim(),
        ...(rep ? { like: f.like ? Number(f.like) : null, account: f.account, branch: f.account ? f.branch : '' } : {}) } });
      toast(`أُضيف ${name}`);
      replaceHash(`${LIST}/${r.id}`);
    } catch (ex) { setError(errText(ex)); setBusy(false); }
  };
  return (
    <>
      <Head title="موظف جديد" />
      {failed ? <div className="mt-4"><ErrorBox onRetry={load}>{failed}</ErrorBox></div> : null}
      <form onSubmit={save} noValidate className="mt-4">
        <Field label="الاسم"><Input autoComplete="off" placeholder="كريم" value={f.display_name} onChange={(e) => set({ display_name: e.target.value })} /></Field>
        <Field label="اسم الدخول"><Input dir="ltr" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="karim" value={f.username} onChange={(e) => set({ username: e.target.value })} /></Field>
        <Field label="الرمز السري (8 أحرف على الأقل)"><PasswordInput autoComplete="new-password" dir="ltr" value={f.password} onChange={(e) => set({ password: e.target.value })} /></Field>
        <Field label="الدور"><Segmented label="الدور" value={f.role} onChange={(role) => set({ role })} options={[{ value: 'rep', label: 'مندوب' }, { value: 'admin', label: 'مدير' }]} /></Field>
        {rep ? (
          <>
            <Field label="رمز المندوب (كما في حقل «Owner» في زوهو)"><Input dir="ltr" autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="KARIM" value={f.rep_code} onChange={(e) => set({ rep_code: e.target.value })} /></Field>
            <Field label="يعمل مثل" hint="يأخذ أقسامه وحساباته. تغيّر ما تشاء بعدها.">
              <Select label="يعمل مثل" value={f.like} onChange={(v) => set({ like: v })} options={[{ value: '', label: 'لا أحد: الأقسام المعتادة' }, ...(users || []).filter((u) => u.active && u.role === 'rep').map((u) => ({ value: String(u.id), label: u.display_name }))]} />
            </Field>
            <Field label="صندوقه" hint={boxes && !boxes.length ? 'لكل صندوق من هو معه. أنشئ صندوقه في زوهو، ثم أعطه له من صفحته.' : undefined}>
              <Select label="صندوقه" value={f.account} onChange={(account) => set({ account })} options={[{ value: '', label: 'دون صندوق' }, ...(boxes || []).map((b) => ({ value: b.id, label: b.name + (b.kind === 'closed' ? ' (مغلق، يُفتح له)' : '') }))]} />
            </Field>
            {f.account ? <Field label="فرعه"><Segmented label="فرعه" value={f.branch || 'none'} onChange={(branch) => set({ branch })} options={BRANCHES} /></Field> : null}
            <div className="mt-6 bg-tile p-4" data-summary>
              <p className="m-0 font-semibold">ما سيراه {name || 'الموظف الجديد'}</p>
              <p className="mb-0 mt-1 text-sm text-muted">{opens.length ? opens.map((s) => SECTION_TEXT[s].title).join('، و') : 'لا قسم مفتوحاً'}.
                {box ? spends != null ? ` يسجّل في ${accountsWord(spends)}.` : like ? ' جارٍ قراءة حساباته…' : ' يسجّل في الحسابات المفتوحة للجميع.' : ' دون صندوق، فلا يسجّل نقداً.'}</p>
              {peer && (peer.personal || peer.salary) ? <p className="mb-0 mt-2 text-sm text-muted">ولا يأخذ من {like?.display_name} {[peer.personal ? 'المصروف الشخصي' : '', peer.salary ? 'دفع راتب سمير' : ''].filter(Boolean).join(' ولا ')}: يُفتح ذلك من صفحته.</p> : null}
              {opens.includes('vendors') ? <p className="mb-0 mt-2 text-sm font-semibold text-warning">ومنها «للموردين»، مثل {like?.display_name}: يُنشئ دفعات مورد في زوهو. أغلقه من صفحته إن لم ترده له.</p> : null}
            </div>
          </>
        ) : <Note>المدير يرى كل شيء ويوافق ويحذف، ويدخل «الإدارة». اختر «مندوب» لغير ذلك.</Note>}
        {error ? <FormError>{error}</FormError> : null}
        <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" disabled={busy || !!(like && !peer)}>{busy ? 'جارٍ الإضافة…' : name ? `أضف ${name}` : 'أضف الموظف'}</Button>
      </form>
    </>
  );
}
