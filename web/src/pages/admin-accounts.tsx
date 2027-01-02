// «الحسابات» في «الإدارة» (2/1/2027، بموافقة ZEKRI على الصورة): من يسجّل مصروفاً في كل حساب من حسابات المصاريف في زوهو. ولكل حساب صفحة بمفتاح لكل موظف.
// والحسابات الأخرى (للمدير وحده) في التبويب الثاني، admin-others.tsx. الأسماء والمجموعات كما في زوهو. والجديد يظهر أعلى الشاشة مغلقاً حتى يقرر.
// الخادم في src/modules/expenseaccounts.ts.
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Fold } from '@/components/ui/collapsible';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { Ltr } from '@/components/ltr';
import { ASK_BOX, LINES, PlainHead, PlainTop } from '@/components/plain';
import { SearchLine } from '@/components/search';
import { Empty, ErrorBox, HomeButton, Note, RefreshButton, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText } from '@/lib/api';
import { peopleWord } from '@/lib/access';
import { goTo } from '@/lib/hash';
import { AskDialog } from './admin-ask';
import { OthersTab } from './admin-others';

type Access = 'closed' | 'some' | 'all';
type Account = { id: string; name: string; code: string; group: string; access: Access; hint: string; lock: string | null; fresh: boolean; users: number[] };
type Person = { id: number; name: string };
export type Problem = '' | 'denied' | 'failed';
type Data = { ok_at: number; problem: Problem; hint_max: number; people: Person[]; accounts: Account[] };
const LIST = '#admin/accounts';

// التبويب الذي فيه جديد ينتظر قراره يُفتح أولاً
export function AccessTab() {
  const [tab, setTab] = useState<'' | 'accounts' | 'others'>('');
  const [n, setN] = useState({ accounts: 0, others: 0 });
  const count = useCallback(() => api<{ n: number; boxes: number; others: number }>('/api/admin/accounts/count').then((r) => { const x = { accounts: r.n - r.boxes - r.others, others: r.others }; setN(x); return x; }), []);
  useEffect(() => { count().then((r) => setTab((t) => t || (!r.accounts && r.others ? 'others' : 'accounts')), () => setTab((t) => t || 'accounts')); }, [count]);
  const label = (text: string, fresh: number) => (fresh ? `${text} (${fresh})` : text);
  const changed = useCallback(() => { count().catch(() => { /* العدد وحده: يبقى القديم */ }); }, [count]);
  if (!tab) return <SkeletonList rows={8} />;
  return (
    <>
      <Segmented label="نوع الحسابات" value={tab} onChange={setTab} options={[{ value: 'accounts', label: label('المصاريف', n.accounts) }, { value: 'others', label: label('الأخرى', n.others) }]} />
      <div className="mt-3">{tab === 'others' ? <OthersTab onChanged={changed} /> : <AccountsTab onChanged={changed} />}</div>
    </>
  );
}

// قراءة واحدة من زوهو للمصاريف وللحسابات الأخرى، فالتنبيه واحد
export const ChartNote = ({ problem }: { problem: Problem }) => (
  problem === 'denied' ? <Note tone="warn" className="mt-2">رمز زوهو لا يسمح بعد بقراءة قائمة الحسابات، فلا ترى هنا ما أُضيف في زوهو. المفتوحة تعمل كما هي. جدّد الرمز بالصلاحية <Ltr>ZohoBooks.accountants.READ</Ltr> ثم حدّث القائمة.</Note>
    : problem ? <Note tone="warn" className="mt-2">تعذّرت قراءة الحسابات من زوهو. هذه آخر قائمة وصلت.</Note> : null
);

function AccountsTab({ onChanged }: { onChanged: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<'open' | 'closed'>('open');
  const [q, setQ] = useState('');
  const [lockedOpen, setLockedOpen] = useState(false);
  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    try { setData(await api<Data>('/api/admin/accounts' + (refresh ? '?refresh=1' : ''))); setError(''); }
    catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = data?.accounts || [];
  const fresh = all.filter((a) => a.fresh);
  const free = all.filter((a) => !a.lock);
  const opened = free.filter((a) => a.access !== 'closed');
  const closed = free.filter((a) => a.access === 'closed');
  const locked = all.filter((a) => a.lock);
  // البحث في كل الحسابات، مفتوحة كانت أو مغلقة
  const list = words.length ? all.filter((a) => words.every((w) => `${a.name} ${a.code} ${a.group} ${a.hint}`.toLowerCase().includes(w))) : show === 'open' ? opened : closed;
  const groups = [...list.reduce((m, a) => m.set(a.group, [...(m.get(a.group) || []), a]), new Map<string, Account[]>())];

  const keepClosed = async () => {
    setBusy(true);
    try { await api('/api/admin/accounts/seen', { method: 'POST', body: { ids: fresh.map((a) => a.id) } }); await load(); onChanged(); }
    catch (e) { toast(errText(e), 'err'); setBusy(false); }
  };

  const row = (a: Account) => {
    const text = (sub: React.ReactNode) => (
      <span className="min-w-0 flex-1">
        <bdi className="block text-right font-semibold [overflow-wrap:anywhere]">{a.name}</bdi>
        <span className="flex flex-wrap gap-x-2 text-sm text-muted">{a.code ? <Ltr>{a.code}</Ltr> : null}<span>{sub}</span></span>
      </span>
    );
    return (
      <li key={a.id} data-account={a.id}>
        {a.lock ? <div className="flex min-h-15 items-center gap-3 py-3">{text(a.lock)}</div> : (
          <a href={`${LIST}/${a.id}`} className="flex min-h-15 items-center justify-between gap-3 py-3 text-foreground no-underline active:bg-surface-alt">
            {text(a.access === 'all' ? 'الجميع' : a.access === 'some' ? a.users.length > 2 ? peopleWord(a.users.length) : a.users.map((u) => data?.people.find((p) => p.id === u)?.name).join(' و') : 'أنت وحدك')}
            <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
          </a>
        )}
      </li>
    );
  };

  if (!data) return error ? <ErrorBox onRetry={load}>{error}</ErrorBox> : <SkeletonList rows={8} />;
  return (
    <>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="min-w-0 text-base leading-snug text-muted">من يسجّل مصروفاً في كل حساب</span>
        <RefreshButton busy={busy} loadedAt={data.ok_at} onClick={() => load(true)} />
      </div>
      {error ? <ErrorBox>{error}</ErrorBox> : null}
      <ChartNote problem={data.problem} />

      {fresh.length ? (
        <section className={`mt-4 ${ASK_BOX}`} data-new-accounts>
          <PlainHead title={fresh.length === 1 ? 'حساب جديد في زوهو' : 'حسابات جديدة في زوهو'} />
          <p className="m-0 text-sm text-muted">{fresh.length === 1 ? 'لا يراه أي موظف الآن. المسه لتفتحه لمن يسجّل فيه.' : 'لا يراها أي موظف الآن. المس الحساب لتفتحه لمن يسجّل فيه.'}</p>
          <ul className={LINES}>{fresh.map(row)}</ul>
          <Button className="mt-2 w-full" disabled={busy} onClick={keepClosed}>{fresh.length === 1 ? 'أبقه مغلقاً' : 'أبقها كلها مغلقة'}</Button>
        </section>
      ) : null}

      <Segmented label="الحسابات" className="mt-4" value={show} onChange={(v) => { setShow(v); setQ(''); }}
        options={[{ value: 'open', label: `للموظفين (${opened.length})` }, { value: 'closed', label: `لك وحدك (${closed.length})` }]} />
      <SearchLine className="mt-3" label="ابحث عن حساب" placeholder="ابحث بالاسم أو الرمز" value={q} onChange={setQ} onClose={q ? () => setQ('') : undefined} />

      {groups.map(([g, items]) => (
        <section key={g} className="mt-6">
          <h2 className="m-0 text-sm font-semibold text-muted">{g ? <bdi className="block text-right">{g}</bdi> : 'دون مجموعة في زوهو'}</h2>
          <ul className={LINES}>{items.map(row)}</ul>
        </section>
      ))}
      {list.length ? null : <div className="mt-6"><Empty>{words.length ? 'لا حساب يطابق البحث.' : show === 'open' ? 'لا حساب مفتوح لأي موظف.' : 'كل الحسابات مفتوحة للموظفين.'}</Empty></div>}

      {!words.length && show === 'closed' && locked.length ? (
        <Fold className="mt-6" open={lockedOpen} onOpenChange={setLockedOpen} head={<span className="font-semibold">لا تُفتح من التطبيق ({locked.length})</span>}>
          <p className="m-0 text-sm text-muted">حسابات يكتبها زوهو أو المحاسبة، فلا يُسجَّل فيها مصروف نقدي.</p>
          <ul className={LINES}>{locked.map(row)}</ul>
        </Fold>
      ) : null}

    </>
  );
}

// صفحة الحساب: من يسجّل فيه؟ كل مفتاح يُحفظ فوراً، وهو نفسه المفتاح في صفحة الموظف
export function AccountPage({ id }: { id: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const load = useCallback(async () => {
    try { setData(await api<Data>('/api/admin/accounts')); setError(''); } catch (e) { setError(errText(e)); }
  }, []);
  useEffect(() => { window.scrollTo(0, 0); load(); }, [load]);
  const a = data?.accounts.find((x) => x.id === id);
  useEffect(() => { document.title = a?.name || 'الحساب'; }, [a?.name]);
  const top = <PlainTop title={<bdi>{a?.name || 'الحساب'}</bdi>} onBack={() => goTo(LIST)} end={<HomeButton />} />;
  if (!data) return <>{top}<div className="mt-4">{error ? <ErrorBox onRetry={load}>{error}</ErrorBox> : <SkeletonList rows={7} />}</div></>;
  if (!a || a.lock) return <>{top}<Note tone="warn" className="mt-4">{a?.lock || 'هذا الحساب غير موجود في زوهو، أو أُوقف.'}</Note></>;
  const all = a.access === 'all';
  const on = new Set(all ? data.people.map((p) => p.id) : a.access === 'some' ? a.users : []);
  const save = async (access: Access, users: number[]) => {
    setBusy(true);
    try { await api('/api/admin/accounts/' + id, { method: 'POST', body: { access, users } }); await load(); } catch (e) { toast(errText(e), 'err'); }
    setBusy(false);
  };
  // إطفاء واحد من «الجميع» يبقيه للباقين بأسمائهم
  const change = (uid: number, v: boolean) => save('some', data.people.map((p) => p.id).filter((x) => (x === uid ? v : on.has(x))));
  const line = (label: string, sub: string, checked: boolean, set: (v: boolean) => void, key: string) => (
    <li key={key} data-who={key} className="flex min-h-15 items-center justify-between gap-3 py-2">
      <span className="min-w-0"><span className="block font-semibold">{label}</span>{sub ? <span className="block text-sm text-muted">{sub}</span> : null}</span>
      <Switch label={label} on={checked} disabled={busy} words={['نعم', 'لا']} onChange={set} />
    </li>
  );
  return (
    <>
      {top}
      <p className="mb-0 mt-2 text-center text-base text-muted"><Ltr>{[a.code, a.group].filter(Boolean).join(' · ')}</Ltr></p>
      {error ? <ErrorBox>{error}</ErrorBox> : null}
      <section className="mt-7">
        <PlainHead title="من يسجّل فيه؟" />
        <ul className={LINES}>
          {line('الجميع', 'ومن يأتي بعدهم', all, (v) => save(v ? 'all' : 'closed', []), 'all')}
          {data.people.map((p) => line(p.name, '', on.has(p.id), (v) => change(p.id, v), String(p.id)))}
        </ul>
        <p className="mb-0 mt-3 text-sm text-muted">أنت تسجّل في كل الحسابات دائماً. والحساب الذي أطفأته للكل يختفي من عند الموظفين.</p>
      </section>
      <section className="mt-7">
        <PlainHead title="متى يُستعمل؟" />
        <button type="button" data-hint onClick={() => setAsking(true)} className="flex min-h-15 w-full items-center justify-between gap-3 py-2 text-start active:bg-surface-alt">
          <span className="min-w-0"><span className="block font-semibold">{a.hint || 'دون شرح'}</span><span className="block text-sm text-muted">يظهر تحت اسمه حين يختار الموظف النوع</span></span>
          <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
        </button>
      </section>
      {asking ? <AskDialog onClose={() => setAsking(false)} a={{ title: 'متى يُستعمل هذا الحساب؟', okText: 'احفظ', text: `جملة قصيرة، حتى ${data.hint_max} حرفاً. اتركها فارغة إن كان اسمه يكفي.`,
        field: { label: 'الشرح', value: a.hint, placeholder: 'نقل السلعة بشاحنة نستأجرها', text: true },
        run: async (hint) => { await api('/api/admin/accounts/' + id, { method: 'POST', body: { access: a.access, users: a.users, hint: hint || '' } }); await load(); } }} /> : null}
    </>
  );
}
