// صفحة الإدارة: الموظفون، وإضافة مستخدم، ومطابقة الأسبوع، والإيداعات، وسجل العمليات، والإشعارات.
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Modal, ModalActions } from '@/components/ui/dialog';
import { LINES, Money, PlainHead } from '@/components/plain';
import { afterOverlay } from '@/lib/back';
import { Amount, Ltr, Num } from '@/components/ltr';
import { ErrorBox, Note, ScreenHead } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, type Me, } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { AccessTab, AccountPage } from './admin-accounts';
import { BoxesTab, BoxPage } from './admin-boxes';
import { AskDialog, type Ask } from './admin-ask';
import { NewUser, ROLE, UserAccounts, UserPage } from './admin-user';
import { NotifyTab } from './admin-notify';
import { DayTab } from './admin-day';
import { AuditTab } from './admin-log';
import { HealthList, healthy, type Health } from './admin-health';
import { Fold } from '@/components/ui/collapsible';
import { BankSection } from './admin-bank';
import { bankNeeds, type BankData } from '@/lib/bankneeds';
import { replaceHash } from '@/lib/hash';
import { PLACES, placeHash } from '@/lib/places';

const DEP_STATE: Record<string, string> = { pending: 'قيد التنفيذ', done: 'تم', failed: 'لم يتم', unknown: 'بانتظار التحقق' };

function Section({ title, meta, children, className }: { title: string; meta?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('mt-6', className)}>
      <PlainHead title={title}>{meta}</PlainHead>
      {children}
    </section>
  );
}

// عمليات قسم «الإدارة» (26/12/2026): كل واحدة بعنوانها ‎#admin/<العملية> داخل التطبيق، وقائمتها في lib/places.ts
export default function AdminModule({ me, hash }: { me: Me; hash: string }) {
  // صفحة الموظف ونموذج موظف جديد (1/1/2027): ‎#admin/users/<رقمه> و‎#admin/users/new
  const user = hash.match(/^#admin\/users\/(\d+|new)$/)?.[1];
  // وصفحة الصندوق والحساب، وحسابات الموظف (2/1/2027)
  const spends = hash.match(/^#admin\/users\/(\d+)\/accounts$/)?.[1];
  const [, page, id] = hash.match(/^#admin\/(boxes|accounts)\/(\d{10,25})$/) || [];
  if (spends) return <UserAccounts key={spends} id={Number(spends)} />;
  if (page) return page === 'boxes' ? <BoxPage key={id} id={id} /> : <AccountPage key={id} id={id} />;
  if (user === 'new') return <NewUser />;
  return user ? <UserPage key={user} me={me} id={Number(user)} /> : <AdminOps hash={hash} />;
}

function AdminOps({ hash }: { hash: string }) {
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

  return (
    <>
      {tab === 'day' ? <DayTab /> : <ScreenHead title={op?.title || 'الإدارة'} up="admin" />}
      <div className="mt-4">
        {failed ? <ErrorBox onRetry={refresh}>{failed}</ErrorBox> : null}

        {tab === 'accounts' ? <AccessTab /> : null}
        {tab === 'boxes' ? <BoxesTab /> : null}

        {tab === 'notify' ? <div className="mt-6"><NotifyTab /></div> : null}

        {tab === 'users' ? <Section title="كل الموظفين">
          {!users ? <p className="text-muted">جارٍ التحميل…</p> : (
            <ul className={LINES}>
              {users.map((u) => (
                // لمس الموظف يفتح صفحته: ما يراه وما يسجّل فيه
                <li key={u.id}>
                  <a href={'#admin/users/' + u.id} className="user-row flex min-h-15 w-full items-center justify-between gap-3 py-3 text-foreground no-underline active:bg-surface-alt">
                    <span className="min-w-0">
                      <span className={cn('block font-semibold', !u.active && 'text-muted')}>{u.display_name}</span>
                      <span className="flex flex-wrap items-center gap-x-1 text-sm text-muted">
                        <Ltr>{u.username}</Ltr><span aria-hidden>·</span><span>{u.active ? 'نشط' : 'موقوف'}</span>
                        {u.rep_code ? <><span aria-hidden>·</span><span>الرمز <Ltr>{u.rep_code}</Ltr></span></> : u.role === 'rep' ? <><span aria-hidden>·</span><span className="text-warning">بلا رمز، فلا يرى ديوناً</span></> : null}
                      </span>
                    </span>
                    <Badge tone={u.active ? 'neutral' : 'warn'}>{ROLE[u.role] || u.role}</Badge>
                  </a>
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
          <Button variant="primary" size="lg" className="mt-4" onClick={() => { location.hash = '#admin/users/new'; }}>أضف موظفاً</Button>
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
