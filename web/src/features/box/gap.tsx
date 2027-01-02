// «فرق في صندوق» (2/1/2027، بموافقة ZEKRI على الصورة): يوافق المدير فيُسجَّل النقص على حساب راتب الموظف أو على الشريك،
// ويختار للزيادة الحساب الذي جاءت منه. بعدها يصير الفرق 0 ويُطابَق الصندوق في زوهو. والرد المقطوع لا يُعاد.
import { useCallback, useEffect, useState } from 'react';
import { Amount, Num } from '@/components/ltr';
import { Hero, LINES } from '@/components/plain';
import { ErrorBox, FormError, Note, ScreenHead, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { api, errText } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { gapWord, type Count } from './close';
import { PickField } from './pick';

type Detail = Count & {
  box: string; title: string; user: number; own: boolean; tries: number; blocked: string | null;
  target: { kind: 'personal' | 'salary'; title: string; left: number } | null; accounts: { id: string; title: string; group?: string }[];
};
const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <li className="flex min-h-13 items-center justify-between gap-4 py-3 text-base"><span className="flex-none font-semibold">{label}</span><span className="min-w-0 text-end [overflow-wrap:anywhere]">{children}</span></li>
);

export function GapScreen({ id }: { id: string }) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState('');
  const [account, setAccount] = useState<Detail['accounts'][number] | null>(null);
  const load = useCallback(() => { setError(''); api<Detail>('/api/m/box/close/gap?id=' + id).then(setD, (e) => setError(errText(e))); }, [id]);
  useEffect(() => { document.title = 'فرق في صندوق'; window.scrollTo(0, 0); load(); }, [load]);

  const short = !!d && d.diff < 0;
  const none = short && !d!.target && !d!.blocked;
  const why = !d ? '' : d.blocked || (none ? `اختر أولاً حساب راتب ${d.by} من صفحته.` : !short && !account ? 'اختر الحساب الذي جاءت منه الزيادة.' : '');
  async function run(action: 'settle' | 'recount') {
    if (action === 'settle' && why) { toast(why, 'err'); return; }
    setBusy(action); setFailed('');
    try {
      await api('/api/m/box/close/decide', { method: 'POST', body: { id: d!.id, action, account: account?.id } });
      if (action === 'settle') {
        // سُجّل الفرق. المطابقة بعده لا تعطّل النجاح: إن لم تكتمل الآن تكملها المهمة كل ساعة
        const z = await api<{ zoho: { state: string } }>('/api/m/box/close/zoho', { method: 'POST', body: { box: d!.box } }).catch(() => null);
        toast(z && ['done', 'covered'].includes(z.zoho.state) ? 'سُجّل الفرق، وطُوبق الصندوق في زوهو' : 'سُجّل الفرق، وأُقفل الصندوق');
      } else toast(`طُلبت إعادة العدّ من ${d!.by || 'الموظف'}`);
      goTo(d!.own ? '#box/mine' : '#box');
    } catch (e) { setFailed(errText(e)); setBusy(''); }
  }
  return (
    <>
      <ScreenHead title={d ? d.own ? 'فرق في صندوقي' : <>فرق في صندوق <bdi>{d.by}</bdi></> : 'فرق في صندوق'} up="box" />
      {!d ? error ? <ErrorBox onRetry={load}>{error}</ErrorBox> : <SkeletonList rows={5} /> : (
        <div data-gap-screen={d.id}>
          <Hero label={gapWord(d.diff)} value={Math.abs(d.diff)} />
          <ul className={LINES + ' mt-4'}>
            <Row label="الصندوق"><bdi>{d.title}</bdi></Row>
            <Row label="وقت العدّ"><Num>{fmtDateTime(d.at)}</Num></Row>
            <Row label={d.own ? 'عددت في يدك' : 'عدّ في يده'}><Amount value={d.counted} className="font-semibold" /></Row>
            <Row label={d.own ? 'المفروض أن يكون معك' : 'المفروض أن يكون معه'}><Amount value={d.expected} className="font-semibold" /></Row>
            <Row label="عدد مرات العدّ"><Num>{d.tries}</Num></Row>
            {d.target ? <Row label="يُسجَّل على"><bdi>{d.target.title}</bdi></Row> : null}
            {d.target ? <Row label={d.target.kind === 'salary' ? 'بقي له من راتبه' : 'رصيد حسابه الجاري'}><Amount value={d.target.left} className={d.target.left < -d.diff ? 'font-semibold text-warning' : 'font-semibold'} /></Row> : null}
          </ul>
          {d.first !== null ? <Note tone="warn" className="mt-3">غيّر ما عدّه بعد أن رأى الفرق: عدّ أولاً <Amount value={d.first} className="whitespace-nowrap" />. إن شككت فاطلب إعادة العدّ أمامك.</Note> : null}
          {d.target?.kind === 'salary' && d.target.left < -d.diff ? <Note tone="warn" className="mt-3">فوق ما بقي له من راتبه: يصير عليه دين للشركة.</Note> : null}
          {d.blocked ? <Note tone="warn" className="mt-3 text-base">{d.blocked}</Note> : null}
          {none ? <Note tone="warn" className="mt-3 text-base">لا حساب راتب له في التطبيق. <a href={'#admin/users/' + d.user} className="inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-4">اختره من صفحته</a>، ثم عد إلى هنا.</Note> : null}
          {!short && !d.blocked ? <div className="mt-5"><PickField label="من أي حساب جاءت الزيادة؟" placeholder="اختر الحساب" value={account} options={d.accounts} empty="لا حساب آخر مفتوح. افتحه من «الإدارة»، ثم «الحسابات»، ثم «الأخرى»." onChange={setAccount} /></div> : null}
          {failed ? <FormError>{failed}</FormError> : null}
          <div className="mt-6 grid gap-2">
            <Button variant="primary" size="lg" data-settle blocked={!!why} disabled={!!busy} onClick={() => run('settle')}>{busy === 'settle' ? 'جارٍ التسجيل…' : !short ? 'سجّل الزيادة' : d.target?.kind === 'personal' ? 'وافق وسجّله عليه' : 'وافق وسجّله راتباً'}</Button>
            {d.own ? <Button asChild size="lg"><a href="#box/close">أعد العدّ</a></Button> : <Button size="lg" data-ask-recount disabled={!!busy} onClick={() => run('recount')}>{busy === 'recount' ? 'جارٍ الطلب…' : 'اطلب إعادة العدّ'}</Button>}
          </div>
          <p className="mb-0 mt-3 text-sm text-muted">{d.own ? 'بعد تسجيلها يصير الفرق 0، ويُطابَق صندوقك في زوهو وحده.' : 'بعد موافقتك يصير الفرق 0، ويُطابَق صندوقه في زوهو وحده.'}</p>
        </div>
      )}
    </>
  );
}
