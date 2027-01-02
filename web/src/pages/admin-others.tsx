// «الأخرى» في «الحسابات والصناديق» (2/1/2027، بموافقة ZEKRI): ما يحوّل إليه المدير النقد ويأخذه منه (الشركاء والأجور والبنوك والديون).
// مفتاح لكل حساب، للمدير وحده: لا يراها أي موظف. الأسماء كما في زوهو، والجديد يظهر أعلى الشاشة مغلقاً. الخادم في src/modules/otheraccounts.ts.
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Fold } from '@/components/ui/collapsible';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { Ltr } from '@/components/ltr';
import { ASK_BOX, LINES, PlainHead } from '@/components/plain';
import { SearchLine } from '@/components/search';
import { Empty, ErrorBox, RefreshButton, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText } from '@/lib/api';
import { ChartNote, type Problem } from './admin-accounts';

type Other = { id: string; name: string; code: string; group: string; open: boolean; lock: string | null; fresh: boolean; partner: string | null };
type Data = { ok_at: number; problem: Problem; accounts: Other[] };

export function OthersTab({ onChanged }: { onChanged: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState('');
  const [show, setShow] = useState<'open' | 'closed'>('open');
  const [q, setQ] = useState('');
  const [lockedOpen, setLockedOpen] = useState(false);
  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    try { setData(await api<Data>('/api/admin/others' + (refresh ? '?refresh=1' : ''))); setError(''); }
    catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = data?.accounts || [];
  const fresh = all.filter((a) => a.fresh);
  const free = all.filter((a) => !a.lock);
  const opened = free.filter((a) => a.open);
  const closed = free.filter((a) => !a.open);
  const locked = all.filter((a) => a.lock);
  const list = words.length ? all.filter((a) => words.every((w) => `${a.name} ${a.code} ${a.group}`.toLowerCase().includes(w))) : show === 'open' ? opened : closed;
  const groups = [...list.reduce((m, a) => m.set(a.group, [...(m.get(a.group) || []), a]), new Map<string, Other[]>())];

  const change = async (a: Other, open: boolean) => {
    setSaving(a.id);
    try {
      await api('/api/admin/others/' + a.id, { method: 'POST', body: { open } });
      toast(open ? 'فُتح الحساب: تجده في «سلّم أو حوّل نقداً»' : 'أُغلق الحساب');
      await load(); onChanged();
    } catch (e) { toast(errText(e), 'err'); }
    setSaving('');
  };
  const keepClosed = async () => {
    setBusy(true);
    try { await api('/api/admin/others/seen', { method: 'POST', body: { ids: fresh.map((a) => a.id) } }); await load(); onChanged(); }
    catch (e) { toast(errText(e), 'err'); setBusy(false); }
  };
  const row = (a: Other) => (
    <li key={a.id} data-other={a.id} className="flex min-h-15 items-center justify-between gap-3 py-3">
      <span className="min-w-0 flex-1">
        <bdi className="block text-right font-semibold [overflow-wrap:anywhere]">{a.name}</bdi>
        <span className="flex flex-wrap gap-x-2 text-sm text-muted">{a.code ? <Ltr>{a.code}</Ltr> : null}{a.lock || a.partner ? <span>{a.lock || `المصروف الشخصي: ${a.partner}`}</span> : null}</span>
      </span>
      {a.lock ? null : <Switch label={a.name} on={a.open} disabled={!!saving} words={['مفتوح', 'مغلق']} onChange={(v) => change(a, v)} />}
    </li>
  );

  if (!data) return error ? <ErrorBox onRetry={load}>{error}</ErrorBox> : <SkeletonList rows={8} />;
  return (
    <>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="min-w-0 text-base leading-snug text-muted">ما تحوّل إليه النقد أو تأخذه منه. لا يراها أي موظف.</span>
        <RefreshButton busy={busy} loadedAt={data.ok_at} onClick={() => load(true)} />
      </div>
      {error ? <ErrorBox>{error}</ErrorBox> : null}
      <ChartNote problem={data.problem} />

      {fresh.length ? (
        <section className={`mt-4 ${ASK_BOX}`} data-new-others>
          <PlainHead title={fresh.length === 1 ? 'حساب جديد في زوهو' : 'حسابات جديدة في زوهو'} />
          <p className="m-0 text-sm text-muted">{fresh.length === 1 ? 'مغلق الآن. افتحه إن كنت تحوّل إليه نقداً.' : 'مغلقة الآن. افتح منها ما تحوّل إليه نقداً.'}</p>
          <ul className={LINES}>{fresh.map(row)}</ul>
          <Button className="mt-2 w-full" disabled={busy || !!saving} onClick={keepClosed}>{fresh.length === 1 ? 'أبقه مغلقاً' : 'أبقها كلها مغلقة'}</Button>
        </section>
      ) : null}

      <Segmented label="الحسابات" className="mt-4" value={show} onChange={(v) => { setShow(v); setQ(''); }}
        options={[{ value: 'open', label: `مفتوحة (${opened.length})` }, { value: 'closed', label: `مغلقة (${closed.length})` }]} />
      <SearchLine className="mt-3" label="ابحث عن حساب" placeholder="ابحث بالاسم أو الرمز" value={q} onChange={setQ} onClose={q ? () => setQ('') : undefined} />

      {groups.map(([g, items]) => (
        <section key={g} className="mt-6">
          <h2 className="m-0 text-sm font-semibold text-muted">{g}</h2>
          <ul className={LINES}>{items.map(row)}</ul>
        </section>
      ))}
      {list.length ? null : <div className="mt-6"><Empty>{words.length ? 'لا حساب يطابق البحث.' : show === 'open' ? 'لا حساب مفتوح: تحوّل النقد بين الصناديق والخزائن وحدها.' : 'لا حساب مغلق.'}</Empty></div>}

      {!words.length && show === 'closed' ? (
        <p className="mb-0 mt-6 text-sm text-muted">الحساب الذي له حسابات فرعية لا يظهر هنا: التسجيل في الفرع لا فيه.</p>
      ) : null}
      {!words.length && show === 'closed' && locked.length ? (
        <Fold className="mt-6" open={lockedOpen} onOpenChange={setLockedOpen} head={<span className="font-semibold">لا تُفتح من التطبيق ({locked.length})</span>}>
          <p className="m-0 text-sm text-muted">حسابات يكتبها زوهو أو المحاسبة، فلا يُحوَّل إليها نقد.</p>
          <ul className={LINES}>{locked.map(row)}</ul>
        </Fold>
      ) : null}
    </>
  );
}
