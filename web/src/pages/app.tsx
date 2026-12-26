import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Modal, ModalActions } from '@/components/ui/dialog';
import { ErrorBox, Footer, Main, Note, SkeletonList } from '@/components/shell';
import { api, errText, logout, type Me } from '@/lib/api';
import { replaceHash, useHash } from '@/lib/hash';
import { load, save } from '@/lib/storage';
import { TRIAL } from '@/lib/trial';
import { clearCaches, readCache, writeCache } from '@/lib/cache';
import { ChequesModule } from '@/features/cheques/ChequesModule';
import { CollModule } from '@/features/coll/CollModule';
import { LockStrip } from '@/components/nav';
import { ACK, can, hasAck as canAck, HOME, openFor, openWhileLocked, placeOfHash, placesOf, type AccountAct } from '@/lib/places';
import { toggleTheme } from '@/lib/theme';
import { HomeScreen, PlaceScreen } from './places';
import { ackLeft, initAck, loadAckStatus, setAfterAck, useAckStatus } from '@/lib/ack';
import { toast } from '@/components/toast';
import { enablePasskey, passkeyOnDevice, passkeySupported } from '@/lib/passkey';
import { disablePush, enablePush, pushState, syncPush, testPush, type PushState } from '@/lib/push';

// الإدارة تُحمَّل حين يفتحها المدير وحده
const AdminModule = lazy(() => import('./admin'));
const MODULES: Record<string, React.ComponentType<{ me: Me; hash: string }>> = { cheques: ChequesModule, coll: CollModule, admin: AdminModule };

// العنوان لحظة فتح التطبيق: فارغ عند الفتح من الأيقونة وبعد الدخول، وفيه الشاشة عند الفتح من إشعار أو رابط
const OPENED_AT = typeof location !== 'undefined' ? location.hash.replace(/^#/, '') : '';
// التسجيل تحل صفحة ما سُجّل محله: يُعرف به أن الشاشة المقفلة جاءت بعد تسجيل ناجح
const FORMS = ['#cheques/new', '#cheques/transfer', '#cheques/out/new', '#cheques/out/transfer'];

// الهيكل العام: يقرأ المستخدم والأقسام المتاحة له، ويعرض القسم المطلوب بحسب العنوان بعد #
export function AppPage() {
  const hash = useHash();
  // المستخدم من آخر فتح: تظهر الشاشة فوراً، ويُتحقق من الجلسة في الخلفية (الجلسة المنتهية تعيد إلى الدخول)
  const [me, setMe] = useState<Me | null>(() => { const m = readCache<Me>('me')?.data; return m?.user.sections ? m : null; });
  const [error, setError] = useState('');
  // يُعاد السؤال عند العودة إلى التطبيق بعد دقيقة: قسم فتحه المدير أو أغلقه يظهر أثره دون إغلاق التطبيق.
  // إن أُغلق قسم، تُمسح البيانات المحفوظة على الهاتف حتى لا يبقى منها شيء
  useEffect(() => {
    let at = 0;
    const get = () => {
      at = Date.now();
      api<Me>('/api/me').then((m) => {
        const old = readCache<Me>('me')?.data;
        if (old?.user.sections?.some((s) => !can(m, s))) clearCaches();
        writeCache('me', m);
        setMe(m);
      }).catch((e) => setMe((old) => { if (!old) setError(errText(e)); return old; }));
    };
    get();
    const onVis = () => { if (document.visibilityState === 'visible' && Date.now() - at > 60_000) get(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const places = me ? placesOf(me) : [];

  // إقرار الدين (8/11/2026، بطلب ZEKRI): المندوب الذي لم يُنهِ إقرار صورة الدورة لا يفتح إلا الإقرار والتسجيل وتأكيد الاستلام،
  // والأقسام تعرض الباقي مقفلاً (openWhileLocked).
  // المدير لا يُقفل عليه. الحالة الأخيرة محفوظة على الهاتف، فيعمل القفل فوراً، ثم تُحدَّث من الخادم.
  if (me) initAck(me.user.username);
  const ack = useAckStatus();
  const hasAck = !!me && canAck(me);
  useAckRefresh(hasAck);
  const locked = hasAck && me!.user.role === 'rep' && ackLeft(ack) > 0;

  // شاشة البداية: الرئيسية في كل فتح للتطبيق (منذ 26/12/2026، وقبلها «اليوم»)،
  // أو الإقرار للمندوب ما دام لم ينهه (المدير لا يُقفل عليه).
  // مرة واحدة عند الفتح، وقبل الرسم. الفتح من إشعار أو رابط يبقى على شاشته.
  const landed = useRef(false);
  const autoHash = useRef('');
  useLayoutEffect(() => {
    if (!me || landed.current) return;
    landed.current = true;
    if (!OPENED_AT) { autoHash.current = locked ? ACK : HOME; replaceHash(autoHash.current); }
  }, [me]);
  // القفل: أي شاشة أخرى تعود إلى الإقرار، وتُحفظ لتُفتح بعده. وإن وصلت الحالة بعد أن فتح التطبيق على الرئيسية تلقائياً، يُنقل إلى الإقرار
  useLayoutEffect(() => {
    if (!locked) return;
    const auto = hash === HOME && autoHash.current === HOME;
    if (openWhileLocked(hash) && !auto) return;
    if (!auto && hash && hash !== '#') {
      setAfterAck(hash);
      // بعد تسجيل شيك: رسالة النجاح نفسها تذكر أن الشيك يُفتح بعد الإقرار
      if (FORMS.includes(prevHash.current) && /\/c\//.test(hash)) toast('تم التسجيل. أكمل إقرار الدين، ثم افتح ما سجّلته من آخر الشاشة.');
      else toast('أكمل إقرار الدين أولاً، ثم تُفتح لك الشاشة التي طلبتها.', 'warn');
    }
    autoHash.current = ACK;
    replaceHash(ACK);
  }, [locked, hash]);
  const prevHash = useRef(hash);
  useEffect(() => { prevHash.current = hash; }, [hash]);

  // العنوان: الرئيسية، أو القسم، أو عملية فيه. وما لا يعرفه التطبيق أو لا يحق للمستخدم يعود إلى الرئيسية، ومنه «اليوم» القديم
  const place = placeOfHash(hash);
  const wanted = hash.slice(1).split('/')[0];
  const known = hash === HOME || (place ? places.includes(place) : !!me && !!MODULES[wanted] && openFor(me, hash) && hash !== '#cheques/today');
  useLayoutEffect(() => {
    if (!me || !landed.current || known) return;
    // رابط أو إشعار قديم إلى قسم أُغلق له، أو أُغلق وهو فيه
    if (place || (MODULES[wanted] && !openFor(me, hash))) toast('هذا القسم غير مفتوح لك. اطلب من المدير فتحه.', 'warn');
    replaceHash(HOME);
  }, [me, known, hash]);
  const Mod = known && !place && hash !== HOME ? MODULES[wanted] : null;
  useEffect(() => { if (!Mod) document.title = place?.title || 'ميداني'; }, [Mod, place]);

  // «حسابي»: البصمة والإشعارات نافذتان فوق القسم، تُفتحان من جديد كلما طُلبتا
  const [ask, setAsk] = useState({ passkey: 0, notify: 0 });
  const onAct = (a: AccountAct) => {
    if (a === 'theme') toggleTheme();
    else if (a === 'logout') logout();
    else setAsk((s) => ({ ...s, [a]: s[a] + 1 }));
  };
  const strip = locked && hash !== ACK && !FORMS.includes(hash);

  return (
    <>
      <Main className="pt-[calc(16px+env(safe-area-inset-top))]">
        {error ? <ErrorBox>{error}</ErrorBox>
          : !me ? <SkeletonList className="mt-0" />
            : place && places.includes(place) ? <PlaceScreen key={place.id} place={place} me={me} locked={locked} onAct={onAct} />
              : Mod ? <Suspense fallback={<SkeletonList className="mt-0" />}><Mod key={wanted} me={me} hash={hash} /></Suspense>
                : <HomeScreen me={me} locked={locked} />}
      </Main>
      <Footer />
      {strip ? <LockStrip left={ackLeft(ack)} /> : null}
      {/* الترحيب بعد القفل لا فوقه: ينتظر حالة الإقرار، فيراه المندوب حين يُفتح له التطبيق */}
      {me && (!hasAck || ack) && !locked && hash !== ACK ? <Welcome me={me} /> : null}
      {me ? <PasskeyOffer key={'p' + ask.passkey} now={ask.passkey > 0} /> : null}
      {me && !TRIAL ? <NotifyOffer key={'n' + ask.notify} now={ask.notify > 0} admin={me.user.role === 'admin'} /> : null}
    </>
  );
}

// حالة إقرار الدين لصاحب رمز المندوب: تُطلب عند الفتح، وعند العودة إلى التطبيق بعد خمس دقائق.
// شاشة الإقرار تحدّثها بعد كل جواب.
function useAckRefresh(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let at = 0;
    const get = () => {
      at = Date.now();
      loadAckStatus().catch(() => { /* إن تعذّر الطلب تبقى الحالة الأخيرة */ });
    };
    get();
    const onVis = () => { if (document.visibilityState === 'visible' && Date.now() - at > 5 * 60_000) get(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [on]);
}

// بطاقة ترحيب تظهر مرة واحدة على كل جهاز عند أول دخول: ثلاث خطوات، ومكان المساعدة
const WELCOME_KEY = 'shikati-welcome-seen';
function Welcome({ me }: { me: Me }) {
  const [open, setOpen] = useState(() => load(WELCOME_KEY) !== '1');
  const close = () => { save(WELCOME_KEY, '1'); setOpen(false); };
  if (!open) return null;
  return (
    <Modal open={open} onClose={close} title={'مرحباً ' + me.user.display_name}>
      <p>ميداني يفتح على «الرئيسية»، وفيها الأقسام. ادخل القسم أولاً، ثم اختر العملية.</p>
      <ol className="my-1 mb-3 ps-6 [&>li]:my-2">
        {/* ما فُتح له وحده */}
        {can(me, 'cheques') ? (
          <>
            <li>كل شيك تستلمه: «الشيكات»، ثم «تسجيل شيك من عميل».</li>
            <li>الشيكات التي سلّمتها للبنك: «الشيكات»، ثم «إيداع». حدّدها، ثم اسحب الزر الأحمر لتأكيد الإيداع.</li>
          </>
        ) : null}
        {can(me, 'transfers') ? <li>التحويل البنكي من عميل: «التحويلات»، ثم «تسجيل تحويل من عميل».</li> : null}
        {me.user.role === 'rep' && canAck(me) ? (
          <>
            <li>ديون عملائك وفواتيرهم: «العملاء»، ثم «الديون»، ومنها الاتصال وواتساب.</li>
            <li>كل أسبوعين صباح السبت: أقِرّ بدين عملائك قبل أي عمل آخر.</li>
          </>
        ) : null}
        {can(me, 'vendors') ? <li>ما ندفعه نحن، بشيك أو تحويل: قسم «الموردون».</li> : null}
        {me.user.role === 'admin' ? <li>المستخدمون والتحقق والتقارير: قسم «الإدارة».</li> : null}
      </ol>
      <Note>العدد الأحمر على القسم هو ما ينتظرك فيه. والمساعدة في «حسابي».</Note>
      <ModalActions>
        <Button variant="primary" onClick={close} autoFocus>فهمت، ابدأ</Button>
        <Button asChild><a href="/help" onClick={() => save(WELCOME_KEY, '1')}>اقرأ المساعدة</a></Button>
      </ModalActions>
    </Modal>
  );
}

// عرض الدخول بالبصمة: مرة واحدة بعد الدخول على هاتف يدعمها ولم تُفعَّل عليه (بعد بطاقة الترحيب)،
// ومتى شاء الموظف من «حسابي» (أو العنوان ‎/?passkey=1). البصمة لا تخرج من الهاتف.
const ASKED_KEY = 'shikati-passkey-asked';
function PasskeyOffer({ now }: { now: boolean }) {
  const asked = now || new URLSearchParams(location.search).get('passkey') === '1';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (asked) history.replaceState(history.state, '', '/' + location.hash);
    if (!asked && (passkeyOnDevice() || load(ASKED_KEY) === '1' || load(WELCOME_KEY) !== '1')) return;
    passkeySupported().then((ok) => {
      if (ok) setOpen(true);
      else if (asked) toast('هذا الهاتف لا يدعم الدخول بالبصمة من المتصفح، أو لا قفل بالبصمة فيه.', 'warn');
    });
  }, []);
  const close = () => { save(ASKED_KEY, '1'); setOpen(false); };
  async function run() {
    setBusy(true); setError('');
    const r = await enablePasskey();
    setBusy(false);
    if (r.ok) { save(ASKED_KEY, '1'); setOpen(false); toast('فُعّل الدخول بالبصمة على هذا الهاتف'); return; }
    if (r.error) setError(r.error);
  }
  if (!open) return null;
  return (
    <Modal open={open} onClose={close} busy={busy} title="الدخول بالبصمة">
      <p>{passkeyOnDevice() ? 'البصمة مفعّلة على هذا الهاتف. يمكنك تفعيلها من جديد إن حُذفت.' : 'ادخل في المرة القادمة ببصمتك أو بوجهك بدل الاسم والرمز السري.'}</p>
      <Note>البصمة لا تخرج من هاتفك ولا تُرسل إلى التطبيق. والرمز السري يبقى صالحاً. إن ضاع الهاتف، يحذف المدير بصمته من الإدارة.</Note>
      {error ? <p className="mt-2 text-base text-danger">{error}</p> : null}
      <ModalActions>
        <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ التفعيل…' : 'فعّل البصمة'}</Button>
        <Button disabled={busy} onClick={close}>ليس الآن</Button>
      </ModalActions>
    </Modal>
  );
}

// إشعارات الهاتف: تُعرض مرة واحدة بعد عرض البصمة (في فتح لاحق)، ومتى شاء الموظف من «حسابي» (أو العنوان ‎/?notify=1).
// البطاقة نفسها تعرض حالة الهاتف: غير مفعّلة، أو مفعّلة (مع التجربة والإيقاف)، أو ممنوعة، أو تحتاج التثبيت في آيفون.
const NOTIFY_KEY = 'shikati-notify-asked';
function NotifyOffer({ now, admin }: { now: boolean; admin: boolean }) {
  const asked = now || new URLSearchParams(location.search).get('notify') === '1';
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (asked) history.replaceState(history.state, '', '/' + location.hash);
    syncPush();
    (async () => {
      const st = await pushState();
      if (asked) { setState(st); return; }
      // العرض التلقائي: مرة واحدة، بعد بطاقة الترحيب وعرض البصمة، وعلى هاتف يدعم الإشعارات
      if (st !== 'off' || load(NOTIFY_KEY) === '1' || load(WELCOME_KEY) !== '1') return;
      if (!passkeyOnDevice() && load(ASKED_KEY) !== '1' && await passkeySupported()) return;
      setState(st);
    })();
  }, []);
  const close = () => { save(NOTIFY_KEY, '1'); setState(null); setError(''); };
  async function run(what: 'enable' | 'test' | 'disable') {
    setBusy(what); setError('');
    try {
      if (what === 'enable') {
        const r = await enablePush();
        if (!r.ok) { if (r.error) setError(r.error); setState(await pushState()); return; }
        save(NOTIFY_KEY, '1'); setState(null);
        toast('فُعّلت الإشعارات على هذا الهاتف');
      } else if (what === 'test') {
        await testPush();
        setState(null);
        toast('أُرسل إشعار تجريبي. يصل خلال ثوانٍ.');
      } else {
        await disablePush();
        save(NOTIFY_KEY, '1'); setState(null);
        toast('أُوقفت الإشعارات على هذا الهاتف');
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy('');
    }
  }
  if (!state) return null;
  const what = admin
    ? 'سُلّم إليك شيك، أو رُفض شيك، أو تأخر إيداع شيك في عهدتك، أو جاءت صورة دين عملائك للإقرار. وكل صباح ملخص تنبيهات اليوم.'
    : 'سُلّم إليك شيك، أو رُفض شيك لعميلك، أو تأخر إيداع شيك في عهدتك، أو جاءت صورة دين عملائك للإقرار.';
  return (
    <Modal open onClose={close} busy={!!busy} title="إشعارات الهاتف">
      {state === 'on' ? (
        <>
          <p>الإشعارات مفعّلة على هذا الهاتف. يصلك تنبيه حين {what}</p>
          <Note>إن لم يصل الإشعار التجريبي، تحقق أن إشعارات ميداني مسموحة في إعدادات الهاتف، وأن وضع «عدم الإزعاج» متوقف.</Note>
          <Button className="mt-3 w-full" disabled={!!busy} onClick={() => run('disable')}>{busy === 'disable' ? 'جارٍ الإيقاف…' : 'أوقف الإشعارات على هذا الهاتف'}</Button>
        </>
      ) : state === 'off' ? (
        <>
          <p>يصلك على هذا الهاتف تنبيه، حتى والتطبيق مغلق، حين {what}</p>
          <Note>يظهر في الإشعار اسم العميل والمبلغ. وتتوقف الإشعارات عند الخروج من التطبيق.</Note>
        </>
      ) : state === 'denied' ? (
        <p>منعت الإشعارات لميداني في هذا الهاتف. لتفعيلها: افتح إعدادات الهاتف، ثم التطبيقات، ثم ميداني (أو كروم)، ثم الإشعارات، واسمح بها. ثم عد إلى هنا.</p>
      ) : state === 'install' ? (
        <p>في آيفون تعمل الإشعارات بعد تثبيت ميداني على الشاشة الرئيسية: زر المشاركة في سفاري، ثم «إضافة إلى الشاشة الرئيسية»، ثم افتح ميداني من أيقونته وفعّل الإشعارات من «حسابي».</p>
      ) : (
        <p>متصفح هذا الهاتف لا يدعم الإشعارات. افتح ميداني من كروم، أو من أيقونته على الشاشة الرئيسية.</p>
      )}
      {error ? <p className="mt-2 text-base text-danger">{error}</p> : null}
      <ModalActions>
        {state === 'off' ? <Button variant="primary" disabled={!!busy} onClick={() => run('enable')}>{busy === 'enable' ? 'جارٍ التفعيل…' : 'فعّل الإشعارات'}</Button> : null}
        {state === 'on' ? <Button variant="primary" disabled={!!busy} onClick={() => run('test')}>{busy === 'test' ? 'جارٍ الإرسال…' : 'أرسل إشعاراً تجريبياً'}</Button> : null}
        <Button disabled={!!busy} onClick={close}>{state === 'off' ? 'ليس الآن' : 'إغلاق'}</Button>
      </ModalActions>
    </Modal>
  );
}
