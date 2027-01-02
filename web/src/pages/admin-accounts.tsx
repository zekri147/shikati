// «الحسابات والصناديق» (1/1/2027، بموافقة ZEKRI): ثلاثة تبويبات، المصاريف هنا والصناديق في admin-boxes.tsx والحسابات الأخرى في admin-others.tsx. المدير يقرر من يسجّل مصروفاً في كل حساب من حسابات المصاريف في زوهو.
// الأسماء والمجموعات كما في زوهو. الحساب الجديد يظهر أعلى الشاشة مغلقاً حتى يقرر. الخادم في src/modules/expenseaccounts.ts.
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Fold } from '@/components/ui/collapsible';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { Ltr } from '@/components/ltr';
import { ASK_BOX, LINES, PlainHead } from '@/components/plain';
import { SearchLine } from '@/components/search';
import { Empty, ErrorBox, FormError, Note, RefreshButton, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText } from '@/lib/api';
import { peopleWord } from '@/lib/access';
import { BoxesTab } from './admin-boxes';
import { OthersTab } from './admin-others';

type Access = 'closed' | 'me' | 'some' | 'all';
type Account = { id: string; name: string; code: string; group: string; access: Access; hint: string; lock: string | null; fresh: boolean; users: number[] };
type Person = { id: number; name: string; box: boolean };
export type Problem = '' | 'denied' | 'failed';
type Data = { ok_at: number; problem: Problem; hint_max: number; people: Person[]; accounts: Account[] };

const WHO: Record<Access, string> = {
  closed: 'لا يراه أحد ولا يسجّل فيه. ما سُجّل من قبل يبقى كما هو.',
  me: 'أنت وحدك، من صندوقك. لا يراه أي موظف.',
  all: 'كل موظف له قسم «الصندوق»، ومن يأتي بعدهم.',
  some: 'أنت ومن تختارهم هنا وحدهم. الموظف الجديد لا يراه حتى تضيفه.',
};

// التبويب الذي فيه جديد ينتظر قراره يُفتح أولاً
export function AccessTab() {
  const [tab, setTab] = useState<'' | 'accounts' | 'boxes' | 'others'>('');
  const [n, setN] = useState({ accounts: 0, boxes: 0, others: 0 });
  const count = useCallback(() => api<{ n: number; boxes: number; others: number }>('/api/admin/accounts/count').then((r) => { const x = { accounts: r.n - r.boxes - r.others, boxes: r.boxes, others: r.others }; setN(x); return x; }), []);
  useEffect(() => { count().then((r) => setTab((t) => t || (r.accounts ? 'accounts' : r.boxes ? 'boxes' : r.others ? 'others' : 'accounts')), () => setTab((t) => t || 'accounts')); }, [count]);
  const label = (text: string, fresh: number) => (fresh ? `${text} (${fresh})` : text);
  const changed = useCallback(() => { count().catch(() => { /* العدد وحده: يبقى القديم */ }); }, [count]);
  if (!tab) return <SkeletonList rows={8} />;
  return (
    <>
      <Segmented label="حسابات أو صناديق" value={tab} onChange={setTab} options={[{ value: 'accounts', label: label('المصاريف', n.accounts) }, { value: 'boxes', label: label('الصناديق', n.boxes) }, { value: 'others', label: label('الأخرى', n.others) }]} />
      <div className="mt-3">{tab === 'boxes' ? <BoxesTab onChanged={changed} /> : tab === 'others' ? <OthersTab onChanged={changed} /> : <AccountsTab onChanged={changed} />}</div>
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
  const [edit, setEdit] = useState<Account | null>(null);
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
    const text = (
      <span className="min-w-0 flex-1">
        <bdi className="block text-right font-semibold [overflow-wrap:anywhere]">{a.name}</bdi>
        <span className="flex flex-wrap gap-x-2 text-sm text-muted">{a.code ? <Ltr>{a.code}</Ltr> : null}{a.lock || a.hint ? <span>{a.lock || a.hint}</span> : null}</span>
      </span>
    );
    return (
      <li key={a.id} data-account={a.id}>
        {a.lock ? <div className="flex min-h-15 items-center gap-3 py-3">{text}</div> : (
          <button type="button" className="flex min-h-15 w-full items-center justify-between gap-3 py-3 text-start active:bg-surface-alt" onClick={() => setEdit(a)}>
            {text}
            <Badge tone="neutral">{a.access === 'all' ? 'للجميع' : a.access === 'me' ? 'لك وحدك' : a.access === 'some' ? peopleWord(a.users.length) : 'مغلق'}</Badge>
          </button>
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
          <p className="m-0 text-sm text-muted">{fresh.length === 1 ? 'مغلق الآن. المسه لتفتحه لمن يسجّل فيه.' : 'مغلقة الآن. المس الحساب لتفتحه لمن يسجّل فيه.'}</p>
          <ul className={LINES}>{fresh.map(row)}</ul>
          <Button className="mt-2 w-full" disabled={busy} onClick={keepClosed}>{fresh.length === 1 ? 'أبقه مغلقاً' : 'أبقها كلها مغلقة'}</Button>
        </section>
      ) : null}

      <Segmented label="الحسابات" className="mt-4" value={show} onChange={(v) => { setShow(v); setQ(''); }}
        options={[{ value: 'open', label: `مفتوحة (${opened.length})` }, { value: 'closed', label: `مغلقة (${closed.length})` }]} />
      <SearchLine className="mt-3" label="ابحث عن حساب" placeholder="ابحث بالاسم أو الرمز" value={q} onChange={setQ} onClose={q ? () => setQ('') : undefined} />

      {groups.map(([g, items]) => (
        <section key={g} className="mt-6">
          <h2 className="m-0 text-sm font-semibold text-muted">{g ? <bdi className="block text-right">{g}</bdi> : 'دون مجموعة في زوهو'}</h2>
          <ul className={LINES}>{items.map(row)}</ul>
        </section>
      ))}
      {list.length ? null : <div className="mt-6"><Empty>{words.length ? 'لا حساب يطابق البحث.' : show === 'open' ? 'لا حساب مفتوح، فلا يستطيع أحد تسجيل مصروف.' : 'لا حساب مغلق.'}</Empty></div>}

      {!words.length && show === 'closed' && locked.length ? (
        <Fold className="mt-6" open={lockedOpen} onOpenChange={setLockedOpen} head={<span className="font-semibold">لا تُفتح من التطبيق ({locked.length})</span>}>
          <p className="m-0 text-sm text-muted">حسابات يكتبها زوهو أو المحاسبة، فلا يُسجَّل فيها مصروف نقدي.</p>
          <ul className={LINES}>{locked.map(row)}</ul>
        </Fold>
      ) : null}

      {edit ? <AccountCard a={edit} data={data} onClose={(saved) => { setEdit(null); if (saved) { load(); onChanged(); } }} /> : null}
    </>
  );
}

function AccountCard({ a, data, onClose }: { a: Account; data: Data; onClose: (saved: boolean) => void }) {
  const [open, setOpen] = useState(true);
  const [access, setAccess] = useState<Access>(a.access);
  const [who, setWho] = useState(() => new Set(a.users));
  const [hint, setHint] = useState(a.hint);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const finish = (saved: boolean) => { setOpen(false); setTimeout(() => onClose(saved), CLOSE_MS); };
  const save = async () => {
    if (access === 'some' && !who.size) { setError('اختر موظفاً واحداً على الأقل.'); return; }
    setBusy(true); setError('');
    try {
      await api('/api/admin/accounts/' + a.id, { method: 'POST', body: { access, users: [...who], hint } });
      toast(access === 'closed' ? 'الحساب مغلق' : access === 'all' ? 'الحساب مفتوح للجميع' : access === 'me' ? 'الحساب مفتوح لك وحدك' : `الحساب مفتوح: ${peopleWord(who.size)}`);
      setBusy(false);
      finish(true);
    } catch (e) { setError(errText(e)); setBusy(false); }
  };
  return (
    <Modal open={open} onClose={() => finish(false)} busy={busy} title={<bdi className="block text-right">{a.name}</bdi>}>
      <p className="m-0 mb-2 text-base font-semibold">من يسجّل فيه؟</p>
      <Segmented label="من يسجّل فيه" value={access} onChange={(v) => { setAccess(v); setError(''); }}
        options={[{ value: 'closed', label: 'مغلق' }, { value: 'me', label: 'لي وحدي' }, { value: 'some', label: 'محددون' }, { value: 'all', label: 'للجميع' }]} />
      <p className="mb-0 mt-2 text-sm text-muted">{WHO[access]}</p>
      {access === 'some' ? (
        <ul className={`${LINES} mt-2`}>
          {data.people.map((p) => (
            <li key={p.id} className="flex min-h-13 items-center justify-between gap-3 py-1">
              <span className="min-w-0"><span className="block font-semibold">{p.name}</span>{p.box ? null : <span className="block text-sm text-muted">لم يُربط بصندوق بعد</span>}</span>
              <Switch label={p.name} on={who.has(p.id)} words={['يسجّل', 'لا']} onChange={(on) => { setError(''); setWho((old) => { const n = new Set(old); if (on) n.add(p.id); else n.delete(p.id); return n; }); }} />
            </li>
          ))}
        </ul>
      ) : null}
      {access === 'closed' ? null : (
        <Field label="متى يُستعمل؟ (اختياري)" hint="يظهر تحت اسم الحساب عند اختيار النوع." className="mt-2">
          <Input dir="auto" autoComplete="off" maxLength={data.hint_max} placeholder="مثال: نقل السلعة بشاحنة نستأجرها" value={hint} onChange={(e) => setHint(e.target.value)} />
        </Field>
      )}
      {access === 'some' && !who.size ? <p className="mb-0 mt-2 text-sm text-muted">إن أردته لك دون موظف فاختر «لي وحدي».</p> : null}
      {error ? <FormError>{error}</FormError> : null}
      <ModalActions>
        <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'جارٍ الحفظ…' : 'احفظ'}</Button>
        <Button disabled={busy} onClick={() => finish(false)}>إلغاء</Button>
      </ModalActions>
    </Modal>
  );
}
