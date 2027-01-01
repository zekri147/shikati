// «الصناديق» في «الحسابات والصناديق» (1/1/2027، بموافقة ZEKRI): لكل صندوق بطاقة واحدة فيها صاحبه وفرعه، ومن يسلّم إليه، ومن يرى رصيده.
// الأسماء كما في زوهو. الصندوق الجديد يظهر أعلى الشاشة مغلقاً حتى يقرر. الخادم في src/modules/boxaccess.ts.
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Amount, Ltr } from '@/components/ltr';
import { ASK_BOX, LINES, PlainHead } from '@/components/plain';
import { Empty, ErrorBox, FormError, RefreshButton, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText } from '@/lib/api';
import { BRANCH, BRANCHES, peopleWord } from '@/lib/access';

type Give = 'me' | 'some' | 'all';
type Box = { id: string; name: string; code: string; balance: number; safe: boolean; fresh: boolean; open: boolean; give: Give; givers: number[]; viewers: number[]; owner: number | null; branch: string };
type Person = { id: number; name: string; admin: boolean; active: boolean; box: string; on: boolean };
type Data = { at: number; people: Person[]; boxes: Box[] };

const GIVE: Record<Give, string> = {
  me: 'أنت وحدك. لا يظهر لأي موظف حين يسلّم نقداً.',
  some: 'أنت ومن تختارهم هنا وحدهم. الموظف الجديد لا يراه حتى تضيفه.',
  all: 'كل موظف له قسم «الصندوق»، ومن يأتي بعدهم. يرون اسمه لا رصيده.',
};

export function BoxesTab({ onChanged }: { onChanged: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Box | null>(null);
  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    try { setData(await api<Data>('/api/admin/boxes' + (refresh ? '?refresh=1' : ''))); setError(''); }
    catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) return error ? <ErrorBox onRetry={load}>{error}</ErrorBox> : <SkeletonList rows={8} />;
  const fresh = data.boxes.filter((b) => b.fresh);
  const groups: [string, Box[]][] = [
    ['صناديق الموظفين', data.boxes.filter((b) => b.open && !b.safe)],
    ['الخزائن', data.boxes.filter((b) => b.open && b.safe)],
    ['مغلقة', data.boxes.filter((b) => !b.open && !b.fresh)],
  ];
  const keepClosed = async () => {
    setBusy(true);
    try { await api('/api/admin/boxes/seen', { method: 'POST', body: { ids: fresh.map((b) => b.id) } }); await load(); onChanged(); }
    catch (e) { toast(errText(e), 'err'); setBusy(false); }
  };
  const row = (b: Box) => {
    const owner = data.people.find((p) => p.id === b.owner);
    return (
      <li key={b.id} data-box={b.id}>
        <button type="button" className="flex min-h-15 w-full items-center justify-between gap-3 py-3 text-start active:bg-surface-alt" onClick={() => setEdit(b)}>
          <span className="min-w-0 flex-1">
            <bdi className="block text-right font-semibold [overflow-wrap:anywhere]">{b.name}</bdi>
            <span className="flex flex-wrap gap-x-2 text-sm text-muted">
              {!b.open ? <><Ltr>{b.code}</Ltr>{b.balance ? <span>فيه <Amount value={b.balance} /></span> : null}</>
                : owner ? <span>{owner.name}{owner.active ? '' : ' (موقوف)'}{b.branch ? `، ${BRANCH[b.branch]}` : ''}</span> : b.safe ? null : <span>بلا صاحب، فتؤكد أنت ما يصله</span>}
              {b.open && (b.viewers.length || b.safe) ? <span>{b.viewers.length ? `يرى ${b.safe ? 'رصيدها' : 'رصيده'} ${peopleWord(b.viewers.length)}` : 'لا يرى رصيدها موظف'}</span> : null}
            </span>
          </span>
          <Badge tone="neutral">{!b.open ? 'مغلق' : b.safe || b.give === 'me' ? 'لك وحدك' : b.give === 'all' ? 'يسلّم إليه الجميع' : `يسلّم إليه ${peopleWord(b.givers.length)}`}</Badge>
        </button>
      </li>
    );
  };
  return (
    <>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="min-w-0 text-base leading-snug text-muted">صاحب كل صندوق، ومن يسلّم إليه</span>
        <RefreshButton busy={busy} loadedAt={data.at} onClick={() => load(true)} />
      </div>
      {error ? <ErrorBox>{error}</ErrorBox> : null}
      {fresh.length ? (
        <section className={`mt-4 ${ASK_BOX}`} data-new-boxes>
          <PlainHead title={fresh.length === 1 ? 'صندوق جديد في زوهو' : 'صناديق جديدة في زوهو'} />
          <p className="m-0 text-sm text-muted">{fresh.length === 1 ? 'لا يراه أي موظف الآن. المسه لتحدد صاحبه ومن يسلّم إليه.' : 'لا يراها أي موظف الآن. المس الصندوق لتحدد صاحبه ومن يسلّم إليه.'}</p>
          <ul className={LINES}>{fresh.map(row)}</ul>
          <Button className="mt-2 w-full" disabled={busy} onClick={keepClosed}>{fresh.length === 1 ? 'أبقه مغلقاً' : 'أبقها كلها مغلقة'}</Button>
        </section>
      ) : null}
      {groups.map(([title, items]) => items.length ? (
        <section key={title} className="mt-6">
          <h2 className="m-0 text-sm font-semibold text-muted">{title}</h2>
          <ul className={LINES}>{items.map(row)}</ul>
        </section>
      ) : null)}
      {data.boxes.length ? null : <div className="mt-6"><Empty>لا صناديق نشطة في زوهو.</Empty></div>}
      {edit ? <BoxCard b={edit} people={data.people} onClose={(saved) => { setEdit(null); if (saved) { load(); onChanged(); } }} /> : null}
    </>
  );
}

// موظفون بمفتاح لكل واحد
function People({ list, on, words, onChange }: { list: Person[]; on: Set<number>; words: [string, string]; onChange: (next: Set<number>) => void }) {
  if (!list.length) return <p className="mb-0 mt-2 text-sm text-muted">لا موظف آخر في التطبيق.</p>;
  return (
    <ul className={`${LINES} mt-2`}>
      {list.map((p) => (
        <li key={p.id} className="flex min-h-13 items-center justify-between gap-3 py-1">
          <span className="min-w-0"><span className="block font-semibold">{p.name}</span>{p.on ? null : <span className="block text-sm text-muted">قسم «الصندوق» مغلق له</span>}</span>
          <Switch label={`${p.name} ${words[0]}`} on={on.has(p.id)} words={words} onChange={(v) => { const n = new Set(on); if (v) n.add(p.id); else n.delete(p.id); onChange(n); }} />
        </li>
      ))}
    </ul>
  );
}

const Ask = ({ children }: { children: React.ReactNode }) => <p className="mb-2 mt-5 text-base font-semibold">{children}</p>;

function BoxCard({ b, people, onClose }: { b: Box; people: Person[]; onClose: (saved: boolean) => void }) {
  const [shown, setShown] = useState(true);
  // الجديد يُفتح ببطاقته، بما هو معتاد: يسلّم إليه الجميع
  const [open, setOpen] = useState(b.open || b.fresh);
  const [owner, setOwner] = useState(b.owner ? String(b.owner) : '');
  const [branch, setBranch] = useState(b.branch);
  const [give, setGive] = useState<Give>(b.open || b.safe ? b.give : 'all');
  const [givers, setGivers] = useState(() => new Set(b.givers));
  const [view, setView] = useState<'none' | 'some'>(b.viewers.length ? 'some' : 'none');
  const [viewers, setViewers] = useState(() => new Set(b.viewers));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const finish = (saved: boolean) => { setShown(false); setTimeout(() => onClose(saved), CLOSE_MS); };
  const was = people.find((p) => p.id === b.owner);
  const now = people.find((p) => String(p.id) === owner);
  const others = people.filter((p) => !p.admin && p.active && String(p.id) !== owner);
  const ids = (s: Set<number>) => others.filter((p) => s.has(p.id)).map((p) => p.id);
  // بلا صاحب: لا اختيار فرع. وما يتغيّر على الموظف يُقال له قبل الحفظ
  const change = !open ? (was ? `يُلغى ربطه بـ ${was.name}، ويُغلق له قسم «الصندوق».` : '') : was && was.id !== now?.id ? `يُلغى ربطه بـ ${was.name}، ويُغلق له قسم «الصندوق».${now ? ` ويُفتح لـ ${now.name}.` : ''}`
    : now && !was && !now.admin ? `يُفتح لـ ${now.name} قسم «الصندوق»: يسجّل القبض والمصروف والتسليم والإقفال.` : '';
  const save = async () => {
    if (open && owner && !branch) { setError('اختر الفرع: منه يُعرف موقع مصاريفه في زوهو.'); return; }
    if (open && give === 'some' && !ids(givers).length) { setError('اختر موظفاً واحداً على الأقل يسلّم إليه، أو اختر «لي وحدي».'); return; }
    if (open && view === 'some' && !ids(viewers).length) { setError('اختر من يرى الرصيد، أو اختر «لا أحد».'); return; }
    setBusy(true); setError('');
    try {
      await api('/api/admin/boxes/' + b.id, { method: 'POST', body: open ? { open, owner: owner ? Number(owner) : null, branch, give, givers: ids(givers), viewers: view === 'some' ? ids(viewers) : [] } : { open } });
      toast(open ? 'حُفظ إعداد الصندوق' : 'الصندوق مغلق');
      setBusy(false);
      finish(true);
    } catch (e) { setError(errText(e)); setBusy(false); }
  };
  return (
    <Modal open={shown} onClose={() => finish(false)} busy={busy} title={<bdi className="block text-right">{b.name}</bdi>}>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="text-base font-semibold">يُستعمل في التطبيق</span>
        <Switch label="يُستعمل في التطبيق" on={open} words={['مفتوح', 'مغلق']} onChange={(v) => { setOpen(v); setError(''); }} />
      </div>
      {open ? (
        <>
          {b.safe ? <p className="mb-0 mt-1 text-sm text-muted">الخزنة لك وحدك: أنت من يسلّم إليها ومنها.</p> : (
            <>
              <Ask>صاحبه</Ask>
              <Select label="صاحبه" value={owner} onChange={(v) => { setOwner(v); setError(''); }} options={[{ value: '', label: 'بلا صاحب' },
                ...people.filter((p) => p.active || p.id === b.owner).map((p) => ({ value: String(p.id), label: p.name + (p.box && p.box !== b.id ? ' (له صندوق آخر)' : ''), disabled: !!p.box && p.box !== b.id }))]} />
              {owner ? <><Ask>فرعه</Ask><Segmented label="فرعه" value={branch || 'none'} onChange={(v) => { setBranch(v); setError(''); }} options={BRANCHES} /></> : null}
              <Ask>من يسلّم إليه نقداً؟</Ask>
              <Segmented label="من يسلّم إليه" value={give} onChange={(v) => { setGive(v); setError(''); }} options={[{ value: 'me', label: 'لي وحدي' }, { value: 'some', label: 'محددون' }, { value: 'all', label: 'الجميع' }]} />
              <p className="mb-0 mt-2 text-sm text-muted">{GIVE[give]}</p>
              {give === 'some' ? <People list={others} on={givers} words={['يسلّم', 'لا']} onChange={(n) => { setGivers(n); setError(''); }} /> : null}
            </>
          )}
          <Ask>{b.safe ? 'من يرى رصيدها وحركاتها غيرك؟' : 'من يرى رصيده وحركاته غيرك وغير صاحبه؟'}</Ask>
          <Segmented label="من يرى رصيده" value={view} onChange={(v) => { setView(v); setError(''); }} options={[{ value: 'none', label: 'لا أحد' }, { value: 'some', label: 'محددون' }]} />
          {view === 'some' ? <><p className="mb-0 mt-2 text-sm text-muted">يقرأ ولا يسجّل فيه شيئاً. يجده تحت صندوقه.</p><People list={others} on={viewers} words={['يرى', 'لا']} onChange={(n) => { setViewers(n); setError(''); }} /></> : null}
        </>
      ) : <p className="mb-0 mt-1 text-sm text-muted">لا يراه أي موظف، ولا يُسلَّم إليه. يبقى في قائمتك ما دام فيه مال، لتفرغه.</p>}
      {change ? <p className="mb-0 mt-4 text-sm font-semibold text-warning">{change}</p> : null}
      {error ? <FormError>{error}</FormError> : null}
      <ModalActions>
        <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'جارٍ الحفظ…' : 'احفظ'}</Button>
        <Button disabled={busy} onClick={() => finish(false)}>إلغاء</Button>
      </ModalActions>
    </Modal>
  );
}
