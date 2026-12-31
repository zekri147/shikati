// شاشات الشيكات والتحويلات ودفعات الموردين: يقرأ العنوان (routes.ts) ويفتح شاشته، ويحمل ما تشترك فيه (screen.tsx).
// كل شاشة في ملفها: القسم home.tsx، والإيداع depositpage.tsx، والتسليم givepage.tsx، والقوائم lists.tsx، والتسجيل register.tsx،
// وصفحة الشيك detail.tsx، والموردون outlist.tsx وoutdetail.tsx. وتنفيذ العمليات على المحدد في runs.tsx.
import { useEffect, useMemo, useRef, useState } from 'react';
import { PullToRefresh } from '@/components/pull';
import { Empty, ScreenHead } from '@/components/shell';
import type { Me } from '@/lib/api';
import { navigate } from '@/lib/back';
import { cameFrom, goTo, replaceHash, savedScroll } from '@/lib/hash';
import { placeHash, placeTitle } from '@/lib/places';
import { heldByMe } from './custody';
import { DepositPage } from './depositpage';
import { DetailPage } from './detail';
import { GivePage } from './givepage';
import { ChequesHome } from './home';
import { BankPage, HolderPage, NoDestPage, SearchResults, TransfersPage } from './lists';
import { OutDetailPage } from './outdetail';
import { OutPage } from './outlist';
import { RegisterPage } from './register';
import { FORMS, routeOf, type View } from './routes';
import { canPick, inTransit, isRost } from './rules';
import { useRuns } from './runs';
import { LOCATIONS, PAGE, useCheques, useKeepers, usePicks, type Screen } from './screen';
import { outHash } from './ui';
import type { Cheque } from './types';

export function ChequesModule({ me, hash }: { me: Me; hash: string }) {
  const isAdmin = me.user.role === 'admin';
  const route = useMemo(() => routeOf(hash, isAdmin), [hash, isAdmin]);
  const { view, id } = route;
  useEffect(() => { if (view === 'home' && hash !== '#cheques') replaceHash('#cheques'); }, [view, hash]);

  // لا تحديث من نفسه أثناء التأكيد أو التحديد
  const still = useRef<() => boolean>(() => false);
  const cheques = useCheques(me, () => still.current());
  const { data, fresh, load } = cheques;
  const picks = usePicks(data, isAdmin);
  const runs = useRuns(load, picks.clear, data);
  still.current = () => runs.open.current || picks.size > 0;
  const { keep, put } = useKeepers(isAdmin);
  // البحث في شاشة القسم: يبقى عند فتح شيك والرجوع منه، ويُمسح عند العودة إلى القسم
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  useEffect(() => { if (view === 'home') { setText(''); setStatus(''); picks.clear(); } }, [view]);

  // حفظ موضع التمرير لكل شاشة، والرجوع إليه
  const prevView = useRef<View>(view);
  const fromList = useRef(false);
  useEffect(() => {
    const prev = prevView.current;
    fromList.current = view === 'detail' && (prev !== 'detail' || fromList.current);
    prevView.current = view;
    document.title = 'ميداني';
    window.scrollTo(0, view === 'detail' || view === 'outdetail' || FORMS[view] ? 0 : savedScroll(hash));
  }, [view, id]);

  // التحويلات من الزبائن كلها، الأحدث أولاً
  const transfers = useMemo(() => [...(data?.all || []).filter((c) => c.transfer), ...(data?.other_transfers || [])]
    .sort((a, b) => (b.date || '').localeCompare(a.date || '')), [data]);
  const x: Screen = { ...cheques, me, isAdmin, transfers, picks, keep, put, leaving: runs.leaving, gone: runs.gone, start: runs.start };
  const reload = () => load(true);

  let page: React.ReactNode = null;
  const form = FORMS[view];
  if (view === 'home' || view === 'all') {
    page = (
      <>
        <PullToRefresh busy={x.busy} onRefresh={reload} />
        <ChequesHome me={me} data={data} transfers={transfers} isAdmin={isAdmin} gone={x.gone} error={x.error} busy={x.busy} at={x.loadedAt} onRefresh={reload} onChanged={reload}
          text={text} onText={(v) => { setText(v); put({ limit: PAGE }); }} searching={view === 'all'}>
          <SearchResults x={x} text={text} status={status} onStatus={(v) => { setStatus(v); put({ limit: PAGE }); }} />
        </ChequesHome>
      </>
    );
  } else if (view === 'deposit') page = <DepositPage x={x} />;
  else if (view === 'custody') page = <GivePage x={x} />;
  else if (view === 'transfers') page = <TransfersPage x={x} />;
  else if (view === 'bank') page = <BankPage x={x} />;
  else if (view === 'nodest') page = <NoDestPage x={x} />;
  else if (view === 'by') page = <HolderPage x={x} holder={id || ''} />;
  else if (view === 'out') {
    // لمن لا يحق له: يرفضها الخادم أيضاً
    page = data && !data.can_out ? <><ScreenHead title={placeTitle('vendors')} up="home" /><div className="mt-4"><Empty>ما دُفع للموردين يراه المدير ومن أذن له بدفعات الموردين.</Empty></div></>
      : <OutPage me={me} loc={keep.loc} locOptions={LOCATIONS} onLoc={(loc) => put({ loc })} />;
  } else if (view === 'outdetail' && id) {
    page = <OutDetailPage key={id} id={id} me={me} onBack={() => { if (cameFrom()) history.back(); else goTo('#cheques/out'); }} />;
  } else if (view === 'detail' && id) {
    const it = (items?: Cheque[]) => items?.find((c) => c.id === id);
    // «أودِع هذا الشيك» في صفحته: لشيك في الحوزة، دون قفل، وبعد وصول البيانات الجديدة. والرستمية لحاملها وحده
    const agb = it(data?.agb_in_hand.items);
    const rost = it(data?.rostomia_in_hand.items);
    const depositable = !fresh || !data?.can_deposit ? null
      : agb && !agb.lock && canPick(agb, isAdmin) ? agb : rost && !rost.lock && !inTransit(rost) && heldByMe(rost) ? rost : null;
    // «حصّلته» للمدير: مودع في البنك بانتظار التحصيل، دون قفل تحصيل
    const banked = fresh && isAdmin ? it(data?.agb_pending_collection.items) : undefined;
    page = (
      <DetailPage id={id} isAdmin={isAdmin} preview={it(data?.all) || it(transfers)} depositable={depositable} collectable={banked && !banked.clock ? banked : null}
        // يفتح شاشة الإيداع والشيك محدد فيها (ميداني 2.0)
        onDeposit={(c) => { put({ dest: isRost(c) ? 'rost' : '' }); picks.set([c]); navigate('#cheques/deposit'); }}
        onDeposited={reload} onBack={() => { if (fromList.current || cameFrom()) history.back(); else goTo(it(transfers) ? '#cheques/transfers' : '#cheques'); }} />
    );
  } else if (form) {
    // بعد التسجيل تحل صفحة الشيك أو التحويل محل النموذج في السجل، فالرجوع منها إلى القسم
    page = (
      <RegisterPage key={view} party={form.party} method={form.method} onSaved={reload} onClose={() => goTo(placeHash(form.place))}
        onDone={(pid) => replaceHash(form.party === 'vendor' ? (pid ? outHash(pid) : '#cheques/out') : '#cheques/c/' + pid)} />
    );
  }
  return <>{page}{runs.view}</>;
}
