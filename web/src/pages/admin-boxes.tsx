// «الصناديق» في «الإدارة» (2/1/2027، بموافقة ZEKRI على الصورة): مع من كل صندوق، ولكل صندوق صفحة بسؤالين: ما نوعه؟ ومع من؟
// الأسماء كما في زوهو. الصندوق الجديد يظهر أعلى الشاشة مغلقاً حتى يقرر. الخادم في src/modules/boxaccess.ts.
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Ltr } from '@/components/ltr';
import { ASK_BOX, LINES, PlainHead, PlainTop } from '@/components/plain';
import { Empty, ErrorBox, FormError, HomeButton, Note, RefreshButton, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText } from '@/lib/api';
import { BRANCHES } from '@/lib/access';
import { goTo } from '@/lib/hash';
import { cn } from '@/lib/utils';

const LIST = '#admin/boxes';
export type Kind = 'work' | 'store' | 'closed';
export type Box = { id: string; name: string; code: string; balance: number; kind: Kind; owner: number | null; fresh: boolean };
export type Person = { id: number; name: string; me: boolean; active: boolean; branch: string };
type Data = { at: number; people: Person[]; boxes: Box[] };
const nameOf = (p: Person) => p.name + (p.me ? ' (أنت)' : p.active ? '' : ' (موقوف)');

function useBoxes() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    try { setData(await api<Data>('/api/admin/boxes' + (refresh ? '?refresh=1' : ''))); setError(''); }
    catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return { data, error, busy, load };
}

export function BoxesTab() {
  const { data, error, busy, load } = useBoxes();
  const [saving, setSaving] = useState(false);
  if (!data) return error ? <ErrorBox onRetry={() => load()}>{error}</ErrorBox> : <SkeletonList rows={8} />;
  const fresh = data.boxes.filter((b) => b.fresh);
  const groups: [string, Box[]][] = [
    ['للعمل', data.boxes.filter((b) => b.kind === 'work')],
    ['للتخزين', data.boxes.filter((b) => b.kind === 'store')],
    ['مغلقة', data.boxes.filter((b) => b.kind === 'closed' && !b.fresh)],
  ];
  const keepClosed = async () => {
    setSaving(true);
    try { await api('/api/admin/boxes/seen', { method: 'POST', body: { ids: fresh.map((b) => b.id) } }); await load(); } catch (e) { toast(errText(e), 'err'); }
    setSaving(false);
  };
  const row = (b: Box) => {
    const owner = data.people.find((p) => p.id === b.owner);
    return (
      <li key={b.id} data-box={b.id}>
        <a href={`${LIST}/${b.id}`} className="flex min-h-15 items-center justify-between gap-3 py-3 text-foreground no-underline active:bg-surface-alt">
          <span className="min-w-0 flex-1">
            <bdi className="block text-right font-semibold [overflow-wrap:anywhere]">{b.name}</bdi>
            <span className="block text-sm text-muted">{b.kind === 'closed' ? b.balance ? <>فيه <Amount value={b.balance} /></> : 'لا يراه أحد' : owner ? `مع ${nameOf(owner)}` : 'لا أحد معه'}</span>
          </span>
          <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
        </a>
      </li>
    );
  };
  return (
    <>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="min-w-0 text-base leading-snug text-muted">مع من كل صندوق</span>
        <RefreshButton busy={busy} loadedAt={data.at} onClick={() => load(true)} />
      </div>
      {error ? <ErrorBox>{error}</ErrorBox> : null}
      {fresh.length ? (
        <section className={`mt-4 ${ASK_BOX}`} data-new-boxes>
          <PlainHead title={fresh.length === 1 ? 'صندوق جديد في زوهو' : 'صناديق جديدة في زوهو'} />
          <p className="m-0 text-sm text-muted">{fresh.length === 1 ? 'مغلق الآن. المسه لتقول ما نوعه ومع من هو.' : 'مغلقة الآن. المس الصندوق لتقول ما نوعه ومع من هو.'}</p>
          <ul className={LINES}>{fresh.map(row)}</ul>
          <Button className="mt-2 w-full" disabled={busy || saving} onClick={keepClosed}>{fresh.length === 1 ? 'أبقه مغلقاً' : 'أبقها كلها مغلقة'}</Button>
        </section>
      ) : null}
      {groups.map(([title, items]) => items.length ? <section key={title} className="mt-7"><PlainHead title={title} /><ul className={LINES}>{items.map(row)}</ul></section> : null)}
      {data.boxes.length ? null : <div className="mt-6"><Empty>لا صناديق نشطة في زوهو.</Empty></div>}
      <p className="mb-0 mt-6 text-sm text-muted">الصندوق الجديد يُنشأ في زوهو، ثم يظهر هنا مغلقاً.</p>
    </>
  );
}

const KINDS: { value: Kind; label: string }[] = [{ value: 'work', label: 'للعمل' }, { value: 'store', label: 'للتخزين' }, { value: 'closed', label: 'مغلق' }];

export function BoxPage({ id }: { id: string }) {
  const { data, error, load } = useBoxes();
  const b = data?.boxes.find((x) => x.id === id);
  const top = <PlainTop title={<bdi>{b?.name || 'الصندوق'}</bdi>} onBack={() => goTo(LIST)} end={<HomeButton />} />;
  useEffect(() => { document.title = b?.name || 'الصندوق'; }, [b?.name]);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  if (!data) return <>{top}<div className="mt-4">{error ? <ErrorBox onRetry={() => load()}>{error}</ErrorBox> : <SkeletonList rows={7} />}</div></>;
  return <>{top}{b ? <BoxAsk b={b} people={data.people} /> : <Note tone="warn" className="mt-4">هذا الصندوق غير موجود في زوهو، أو أُوقف.</Note>}</>;
}

function BoxAsk({ b, people }: { b: Box; people: Person[] }) {
  const [kind, setKind] = useState<Kind>(b.kind);
  const [owner, setOwner] = useState<number | null>(b.owner);
  const [branch, setBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const now = people.find((p) => p.id === owner);
  const was = people.find((p) => p.id === b.owner);
  const need = kind === 'work' && !!now && !now.branch;
  const moved = was && (kind === 'closed' || was.id !== now?.id) ? was : null;
  const save = async () => {
    if (need && !branch) { setError(`اختر فرع ${now!.name}: منه يُعرف موقع مصاريفه في زوهو.`); return; }
    setBusy(true); setError('');
    try {
      await api('/api/admin/boxes/' + b.id, { method: 'POST', body: { kind, owner: kind === 'closed' ? null : owner, branch: need ? branch : '' } });
      toast(kind === 'closed' ? 'الصندوق مغلق' : 'حُفظ');
      goTo(LIST);
    } catch (e) { setError(errText(e)); setBusy(false); }
  };
  return (
    <>
      <p className="mb-0 mt-2 text-center text-base text-muted"><Ltr>{b.code}</Ltr>، فيه <Amount value={b.balance} /></p>
      <section className="mt-7">
        <PlainHead title="ما نوعه؟" />
        <Segmented label="نوع الصندوق" className="mt-2" value={kind} onChange={(v) => { setKind(v); setError(''); }} options={KINDS} />
        <p className="mb-0 mt-2 text-sm text-muted">{kind === 'closed' ? 'مغلق: لا يراه أي موظف، ولا يُسلَّم إليه. يبقى عندك ما دام فيه مال، لتفرغه.'
          : <>للعمل: قبض ومصروف وتسليم.<span className="block">للتخزين: يدخله المال ويخرج منه فقط، وأنت من يحرّكه.</span></>}</p>
      </section>
      {kind === 'closed' ? null : (
        <section className="mt-7">
          <PlainHead title="مع من؟" />
          <div role="radiogroup" aria-label="مع من؟" className="[&>button+button]:border-t [&>button+button]:border-line">
            {[...people.filter((p) => p.active || p.id === b.owner), null].map((p) => {
              const on = owner === (p?.id ?? null);
              return (
                <button key={p?.id ?? 0} type="button" role="radio" aria-checked={on} data-owner={p?.id ?? 0} onClick={() => { setOwner(p?.id ?? null); setBranch(''); setError(''); }}
                  className="flex min-h-15 w-full items-center justify-between gap-3 py-2 text-start active:bg-surface-alt">
                  <span className="min-w-0 font-semibold">{p ? nameOf(p) : 'لا أحد'}</span>
                  <span aria-hidden className={cn('grid size-7 flex-none place-items-center rounded-full border-2', on ? 'border-selected bg-selected' : 'border-line-strong')}>{on ? <span className="size-2.5 rounded-full bg-selected-ink" /> : null}</span>
                </button>
              );
            })}
          </div>
          {need ? <div className="mt-5"><p className="mb-2 mt-0 text-base font-semibold">فرع {now!.name}</p><Segmented label="فرعه" value={branch || 'none'} onChange={(v) => { setBranch(v); setError(''); }} options={BRANCHES} /></div> : null}
          {kind === 'work' && !owner ? <p className="mb-0 mt-3 text-sm text-muted">لا أحد معه، فتؤكد أنت ما يصله.</p> : null}
        </section>
      )}
      {moved ? <p className="mb-0 mt-5 text-sm font-semibold text-warning">يخرج الصندوق من عند {moved.name}{now && kind !== 'closed' ? `، ويصير مع ${now.name}` : ''}.</p> : null}
      {error ? <FormError>{error}</FormError> : null}
      <Button variant="primary" size="lg" className="mt-6 w-full" disabled={busy} onClick={save}>{busy ? 'جارٍ الحفظ…' : 'احفظ'}</Button>
    </>
  );
}
