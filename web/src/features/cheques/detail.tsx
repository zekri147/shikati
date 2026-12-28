// صفحة تفاصيل الشيك: كل ما في زوهو عن الشيك دون فتح زوهو. وفي أسفلها شريط العمليات:
// العمل الأنسب لحالة الشيك، ثم «تعديل»، ثم «المزيد» (التراجع ببطاقة تأكيد).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/dropdown';
import { Badge } from '@/components/ui/badge';
import { Amount, BigAmount, Num } from '@/components/ltr';
import { ErrorBox, FormError, Note, SkeletonList, Slab, SlabTop } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, isCutOff } from '@/lib/api';
import { navigate } from '@/lib/back';
import { useFixedBottom } from '@/lib/layout';
import { daysText, fmtDate, fmtDateTime, todayIso } from '@/lib/format';
import { cn } from '@/lib/utils';
import { haptic, sharedStyle } from '@/lib/motion';
import { DEST_LABELS, StatusBadge, statusText } from './ui';
import { ChequeImage } from './media';
import { AllocList, Block, KV, PartyPicker, type Party } from './pickers';
import { EditPanel } from './edit';
import { CollectDialog } from './collect';
import { CustodyBlock } from './custody';
import { DeleteTransferDialog } from './transfer';
import type { Cheque, Line } from './types';

const LOCK_TEXT: Record<string, string> = {
  pending: 'الإيداع قيد التنفيذ الآن', done: 'سجّل التطبيق إيداعه',
  unknown: 'بانتظار التحقق: انقطع الرد أثناء إيداعه أو التراجع عنه', failed: 'محاولة إيداع لم تتم',
};
const ENDORSE_TEXT: Record<string, string> = {
  pending: 'التظهير قيد التنفيذ الآن', done: 'ظُهّر من التطبيق للمورد',
  unknown: 'بانتظار التحقق: انقطع الرد بعد إرسال دفعة المورد', failed: 'محاولة تظهير لم تتم',
};
const ACTION_TEXT: Record<string, string> = {
  deposit: 'إيداع', 'deposit.release': 'تحرير القفل', 'deposit.reverted': 'إلغاء الإيداع في زوهو', register: 'تسجيل الشيك',
  endorse: 'التظهير لمورد', transfer: 'تسجيل تحويل بنكي', collect: 'تحصيل يدوي', 'undo.collect': 'تراجع عن التحصيل', 'undo.deposit': 'تراجع عن الإيداع', 'undo.endorse': 'تراجع عن التظهير', 'undo.register': 'حذف التسجيل',
  edit: 'تعديل الشيك', 'register.read': 'قراءة الصورة',
};

export type Detail = any;

// preview: الشيك من القائمة، فيظهر رأسه فوراً قبل وصول التفاصيل
// collectable: للمدير، شيك مودع في AGB بانتظار التحصيل، فيظهر «حصّلته» (التحصيل اليدوي، 24/11/2026)
// onDeposit: «أودِع هذا الشيك» يفتح شاشة الإيداع والشيك محدد فيها، فيؤكَّد بالسحب (ميداني 2.0)
export function DetailPage({ id, isAdmin, onBack, preview, depositable, collectable, onDeposit, onDeposited }: {
  id: string; isAdmin: boolean; onBack: () => void; preview?: Cheque; depositable?: Cheque | null; collectable?: Cheque | null;
  onDeposit?: (c: Cheque) => void; onDeposited?: () => void;
}) {
  const [collectingOne, setCollectingOne] = useState(false);
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const [deletingTransfer, setDeletingTransfer] = useState(false);
  const endorseRef = useRef<HTMLElement>(null);

  const reload = useCallback(async () => {
    setEditing(false);
    try {
      const x = await api('/api/m/cheques/detail/' + encodeURIComponent(id));
      setD(x);
      setError('');
      document.title = 'شيك ' + x.customer;
    } catch (e) {
      setError(errText(e));
    }
  }, [id]);
  useEffect(() => { setD(null); reload(); }, [reload]);

  // الحالة من التفاصيل نفسها: لا «حصّلته» إن تغيّرت بعد تحميل القائمة
  const collectOne = d && collectable && d.status === 'مودع في البنك' ? collectable : null;
  // الشريط السفلي للعمل الرئيسي وحده: الإيداع أو التحصيل أو إتمام التظهير. التعديل والتراجع في «المزيد» أعلى الصفحة
  const hasBar = !!d && !editing && (d.can_endorse || !!depositable || !!collectOne);
  useFixedBottom(84, hasBar);

  // رأس الصفحة (ميداني 2.0): لوح أسود فيه الرجوع والعنوان و«المزيد»، ثم بطاقة الشيك الحمراء
  const titleOf = (c: { transfer?: string | null; cheque_number?: string }) => (c.transfer ? <>تحويل إلى {c.transfer}</> : c.cheque_number ? <>شيك <Num>{c.cheque_number}</Num></> : 'تفاصيل الشيك');
  if (error && !d) return <><Slab><SlabTop onBack={onBack} extra="تفاصيل الشيك" /></Slab><ErrorBox>{error}</ErrorBox></>;
  if (!d) {
    return (
      <>
        <Slab>
          <SlabTop onBack={onBack} extra={preview ? titleOf(preview) : 'تفاصيل الشيك'} />
          {preview ? <ChequeFace c={preview} /> : null}
        </Slab>
        <SkeletonList rows={4} />
      </>
    );
  }

  const en = d.app.endorsement;
  const lock = d.app.lock;
  const u = d.undo;
  // حذف التحويل كله، لصاحبه وللمدير (منذ 25/11/2026 هنا بدل «تحويلات سجّلتها»)
  const td = d.transfer_delete || null;
  // التحويل البنكي من عميل (منذ 24/11/2026 يُحصَّل يدوياً مثل الشيك): دون رقم شيك، ويُودَع في البنك عند تسجيله
  const tr: string | null = d.transfer || null;

  return (
    <>
      <Slab>
        <SlabTop onBack={onBack} extra={titleOf(d)} end={d.edit || u || td ? (
          <Menu dir="rtl">
            <MenuTrigger asChild>
              <button type="button" aria-label="المزيد: تعديل أو تراجع" className="flex size-11 flex-none items-center justify-center bg-hero-raised text-white active:bg-press-on-dark">
                <MoreHorizontal aria-hidden className="size-5.5" />
              </button>
            </MenuTrigger>
            <MenuContent align="end" className="min-w-[280px]">
              {d.edit ? (
                <MenuItem blocked={!d.edit.allowed} className="flex-col items-start py-2" onSelect={() => {
                  // التعديل غير المسموح يشرح سببه بدل زر معطّل بلا تفسير
                  if (!d.edit.allowed) { toast(d.edit.blocker || 'تعديل هذا الشيك غير متاح.', 'warn'); return; }
                  setEditing(true);
                  window.scrollTo(0, 0);
                }}>
                  <span className={cn('block', !d.edit.allowed && 'text-muted')}>{tr ? 'تعديل التحويل' : 'تعديل الشيك'}</span>
                  {!d.edit.allowed && d.edit.blocker ? <span className="mt-1 block text-sm font-normal text-muted">{d.edit.blocker}</span> : null}
                </MenuItem>
              ) : null}
              {u ? (
                <MenuItem danger blocked={!u.allowed} className="flex-col items-start py-2"
                  onSelect={() => { if (!u.allowed) { toast(u.blocker, 'warn'); return; } setUndoOpen(true); }}>
                  <span className={cn('block', !u.allowed && 'text-muted')}>{u.title}</span>
                  <span className="mt-1 block text-sm font-normal text-muted">{u.allowed ? u.effect : u.blocker}</span>
                </MenuItem>
              ) : null}
              {/* التحويل يُحذف كله (إيداعه ثم دفعته)، وبعد التراجع عن التحصيل إن كان محصّلاً */}
              {td ? (
                <MenuItem danger blocked={!td.allowed} className="flex-col items-start py-2"
                  onSelect={() => { if (!td.allowed) { toast(td.blocker, 'warn'); return; } setDeletingTransfer(true); }}>
                  <span className={cn('block', !td.allowed && 'text-muted')}>احذف التحويل</span>
                  <span className="mt-1 block text-sm font-normal text-muted">{td.allowed ? td.effect : td.blocker}</span>
                </MenuItem>
              ) : null}
            </MenuContent>
          </Menu>
        ) : undefined} />
        {/* زر «الصورة» حُذف (6/12/2026): الصورة نفسها تحت البطاقة مباشرة */}
        <ChequeFace c={d} />
      </Slab>
      <div className="mt-4 flex flex-col gap-3" aria-live="polite">
        {editing && d.edit ? <EditPanel d={d} onSaved={reload} onCancel={() => setEditing(false)} /> : null}
        {en && en.state === 'unknown' ? <Note tone="alert">بانتظار التحقق: انقطع الرد بعد إرسال دفعة المورد لهذا الشيك. تحقق في زوهو قبل أي محاولة جديدة.</Note> : null}
        {d.can_endorse ? <EndorsePanel d={d} reload={reload} innerRef={endorseRef} /> : null}
        {d.wrong_account ? <Note tone="warn">{isAdmin ? d.wrong_account + '.' : 'سُجّل هذا الشيك في حساب خطأ في زوهو. أبلغ المدير ليصحّحه قبل إيداعه.'}</Note> : null}
        {d.box_alert ? <Note tone="alert">صندوق غير مطابق: {d.box_alert}</Note> : null}
        {lock && lock.state === 'unknown' ? <Note tone="alert">بانتظار التحقق: انقطع الرد أثناء إيداع هذا الشيك أو التراجع عن إيداعه. تحقق في زوهو، ثم احسمه في «الإدارة»، ثم «التحقق».</Note> : null}

        {/* الصورة أولاً وكبيرة: هي الدليل الذي يطابقه الموظف مع الشيك في يده. تُكبَّر باللمس */}
        {d.has_image ? (
          <figure className="m-0">
            <ChequeImage id={d.id} hasImage v={d.edit ? d.edit.version : ''} size="big" />
            <figcaption className="mt-1 text-sm text-muted">اضغط الصورة لتكبيرها{d.captured_at ? <> · صُوّرت <Num>{d.captured_at}</Num></> : null}</figcaption>
          </figure>
        ) : d.drive_url ? <a className="flex min-h-11 items-center justify-center bg-surface-alt p-2 text-center text-sm font-semibold text-danger no-underline" href={d.drive_url} target="_blank" rel="noopener noreferrer">الصورة في غوغل درايف</a>
          : <div className="flex min-h-11 items-center justify-center bg-surface-alt p-2 text-center text-sm text-soft">{tr ? 'لا توجد صورة لهذا التحويل' : 'لا توجد صورة لهذا الشيك'}</div>}

        <ChequePath d={d} />

        {/* العهدة للشيك في الحوزة: من يحمله، والتسليم والاستلام */}
        {d.custody ? <CustodyBlock id={d.id} k={d.custody}
          cheque={{ id: d.id, customer: d.customer, cheque_number: d.cheque_number, amount: d.amount, has_image: !!d.has_image, v: d.edit ? d.edit.version : '' }} onChanged={() => { reload(); onDeposited?.(); }} /> : null}

        {/* بيانات الشيك: سطور «عنوان وقيمة» في مجموعة واحدة، لا مربع لكل معلومة */}
        <Block title={tr ? 'بيانات التحويل' : 'بيانات الشيك'}>
          <dl className="m-0 flex flex-col">
            {tr ? <KV label="البنك">{tr === 'البنك' ? 'غير محدد في زوهو' : tr}</KV> : <KV label="رقم الشيك">{d.cheque_number ? <Num>{d.cheque_number}</Num> : ''}</KV>}
            <KV label={tr ? 'تاريخ التحويل' : 'تاريخ الاستلام'}><Num>{fmtDate(d.date)}</Num></KV>
            {d.deposit_date && !tr ? <KV label="تاريخ الإيداع"><Num>{fmtDate(d.deposit_date)}</Num></KV> : null}
            {tr ? null : <KV label="الوجهة">{d.destination ? DEST_LABELS[d.destination] || d.destination : 'غير محددة'}</KV>}
            <KV label="الموقع">{d.location}</KV>
            <KV label="مندوب الزبون">{d.rep || 'غير محدد في زوهو'}</KV>
            <KV label="سجّله">{d.created_by}</KV>
          </dl>
        </Block>

        {/* بيانات المحاسبة في زوهو للمدير وحده */}
        {isAdmin ? (
          <Block title="في زوهو">
            <dl className="m-0 flex flex-col">
              <KV label="رقم الدفعة">{d.number ? <Num>{d.number}</Num> : ''}</KV>
              <KV label="الحساب">{d.account ? <Num>{d.account}</Num> : ''}</KV>
              {d.unused_amount ? <KV label="مبلغ غير موزّع"><Amount value={d.unused_amount} /></KV> : null}
              {d.refunds ? <KV label="استردادات"><Num>{String(d.refunds)}</Num></KV> : null}
              {d.description ? <KV label="الوصف">{d.description}</KV> : null}
              {d.fiscal !== undefined ? <KV label="الملف الجبائي للزبون">{d.fiscal || ''}</KV> : null}
            </dl>
          </Block>
        ) : null}

        <Block title={tr ? 'الفواتير المسدّدة بهذا التحويل' : 'الفواتير المسدّدة بهذا الشيك'}>
          {d.invoices.length ? (
            <ul className="m-0 list-none p-0">
              {d.invoices.map((i: any) => (
                <li key={i.number} className="border-b border-line py-2 text-base last:border-b-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2"><Num className="font-semibold">{i.number}</Num><Amount value={i.applied} className="font-semibold" /></div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-muted">
                    <span>بتاريخ <Num>{fmtDate(i.date)}</Num></span>
                    {i.balance > 0 ? <span>باقي الفاتورة <Amount value={i.balance} /></span> : <span>سُدّدت كاملة</span>}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">الدفعة غير موزّعة على أي فاتورة.</p>}
        </Block>

        {/* قسم الإيداع لما أُودع فقط: «لم يُودَع بعد» يظهر في مسار الشيك (6/12/2026) */}
        {tr || !d.deposits.length ? null : <Block title="الإيداع في البنك">
          <ul className="m-0 list-none p-0">
            {d.deposits.map((x: any, i: number) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line py-2 text-base last:border-b-0">
                <span className="font-semibold">{x.account || 'حساب غير معروف'}</span>{x.date ? <Num>{fmtDate(x.date)}</Num> : null}
              </li>
            ))}
          </ul>
        </Block>}

        <Block title="سجل العمليات">
          {d.log.length ? <ul className="m-0 list-none p-0">{[...d.log].reverse().map((l: string, i: number) => <LogLine key={i} line={l} />)}</ul>
            : <p className="text-sm text-muted">لا توجد عمليات مسجّلة بعد.</p>}
        </Block>

        {lock || d.app.history.length || en ? (
          <Block title="في التطبيق">
            {en ? <p><span className="font-semibold">{ENDORSE_TEXT[en.state] || en.state}</span>
              {en.vendor ? <span className="text-muted"> · {en.vendor}</span> : null}
              {en.display_name ? <span className="text-muted"> · {en.display_name}</span> : null}</p> : null}
            {lock ? <p><span className="font-semibold">{LOCK_TEXT[lock.state] || lock.state}</span>
              {lock.by ? <span className="text-muted"> · {lock.by}</span> : null}
              {lock.started_at ? <span className="text-muted"> · <Num>{fmtDateTime(lock.started_at)}</Num></span> : null}</p> : null}
            {d.app.history.length ? (
              <ul className="m-0 list-none p-0">
                {d.app.history.map((h: any, i: number) => (
                  <li key={i} className="border-b border-line py-2 text-base last:border-b-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-semibold">{ACTION_TEXT[h.action] || h.action}</span><Num className="text-sm text-muted">{fmtDateTime(h.at)}</Num></div>
                    <div className="text-sm text-muted">{[h.username, h.details].filter(Boolean).join(' · ')}</div>
                  </li>
                ))}
              </ul>
            ) : null}
          </Block>
        ) : null}
      </div>

      {/* العمل الرئيسي لحالة الشيك، ثابتاً في الأسفل قريباً من الإبهام */}
      {hasBar ? (
        <div className="detailbar fixed inset-x-0 bottom-0 z-20 bg-background px-4 pb-[calc(12px+env(safe-area-inset-bottom))] pt-2">
          {depositable && !d.can_endorse ? (
            <Button variant="primary" size="lg" className="cut-md w-full" onClick={() => onDeposit?.(depositable)}>
              {depositable.destination === 'ROSTOMIA' ? 'سلّم هذا الشيك للرستمية' : 'أودِع هذا الشيك'}
            </Button>
          ) : collectOne && !d.can_endorse ? (
            <Button variant="primary" size="lg" className="cut-md w-full" onClick={() => setCollectingOne(true)}>حصّلته</Button>
          ) : d.can_endorse ? (
            <Button variant="primary" size="lg" className="cut-md w-full" onClick={() => {
              endorseRef.current?.scrollIntoView({ block: 'start' });
              endorseRef.current?.querySelector('input')?.focus({ preventScroll: true });
            }}>إتمام التظهير</Button>
          ) : null}
        </div>
      ) : null}

      {collectingOne && collectOne ? <CollectDialog items={[collectOne]} onClosed={(r) => {
        setCollectingOne(false);
        if (!r.attempted) return;
        if (r.done.length) { haptic('success'); toast(tr ? 'حُصّل التحويل، وصارت حالته «محصّل».' : 'حُصّل الشيك، وصارت حالته «محصّل».'); }
        onDeposited?.(); reload();
      }} /> : null}
      {deletingTransfer && td ? <DeleteTransferDialog t={{ payment_id: d.id, customer: d.customer, amount: d.amount, bank: tr || '', date: d.date, effect: td.effect }}
        onClose={(deleted) => { setDeletingTransfer(false); if (deleted) { onDeposited?.(); navigate('#cheques/transfers'); } }} /> : null}
      {undoOpen && u ? <UndoDialog d={d} onClose={(after) => { setUndoOpen(false); if (after === 'gone') navigate('#cheques'); else if (after === 'reload') { reload(); onDeposited?.(); } }} /> : null}
    </>
  );
}

// بطاقة الشيك الحمراء في رأس الصفحة: الوجهة والموقع والحالة، والعميل، والمبلغ كبيراً، ثم الرقم وتاريخ الاستلام
// dateWord: فعل التاريخ، مثل «سُلّم» لشيك الشركة الصادر
export function ChequeFace({ c, dateWord }: { dateWord?: string; c: { customer: string; amount: number; cheque_number?: string; status?: string; destination?: string | null; location?: string; date?: string; transfer?: string | null } }) {
  const where = [c.transfer ? 'تحويل بنكي' : c.destination ? DEST_LABELS[c.destination] || c.destination : 'الوجهة غير محددة', c.location].filter(Boolean).join(' · ');
  return (
    <div className="cut mt-5 flex min-h-[176px] animate-rise flex-col bg-brand px-5 pb-3 pt-4 text-white">
      <div className="text-sm">{where}{c.status ? <> · <span className="font-semibold">{statusText(c.status)}</span></> : null}</div>
      <h1 className="m-0 mt-2 text-base font-semibold leading-snug [overflow-wrap:anywhere]" style={sharedStyle(true, 'cust')}>{c.customer}</h1>
      <BigAmount value={c.amount} className="text-right text-4xl max-[360px]:text-3xl" unitClassName="opacity-100" style={sharedStyle(true, 'amt')} />
      <div className="mt-auto flex justify-between gap-3 border-t border-dashed border-line-on-dark pt-2 text-sm">
        <span>{c.cheque_number && !c.transfer ? <Num className="tracking-[0.18em]">{'N° ' + c.cheque_number}</Num> : null}</span>
        {c.date ? <span>{dateWord || (c.transfer ? 'حُوّل' : 'استُلم')} <Num>{fmtDate(c.date).slice(0, 5)}</Num></span> : null}
      </div>
    </div>
  );
}

// التواريخ داخل النص («بتاريخ 2026-12-03») بصيغة التطبيق يوم/شهر/سنة، معزولة حتى لا ينقلب ترتيبها
function withDates(text: string): React.ReactNode {
  const parts = text.split(/(\d{4}-\d{2}-\d{2})/);
  return parts.length === 1 ? text : parts.map((x, i) => (i % 2 ? <Num key={i}>{fmtDate(x)}</Num> : x));
}

// سطر من سجل الدفعة في زوهو: «2026-11-01 — نص». التاريخ يُعرض يوم/شهر/سنة في سطر صغير فوق النص
function LogLine({ line }: { line: string }) {
  const m = line.match(/^(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?\s*[—–-]\s*(.*)$/);
  return (
    <li className="border-b border-line py-2 text-base last:border-b-0 [overflow-wrap:anywhere]">
      {m ? <><Num className="block text-sm text-muted">{fmtDate(m[1])}</Num><span>{withDates(m[2])}</span></> : withDates(line)}
    </li>
  );
}

// مسار الشيك من التسجيل إلى نهايته، بتواريخه من زوهو. المرحلة الحالية حمراء، والقادمة باهتة.
function ChequePath({ d }: { d: Detail }) {
  type Step = { label: string; when: string; state: 'done' | 'now' | 'todo'; alert?: boolean };
  const st: string = d.status || '';
  const days = d.date ? Math.max(0, Math.round((Date.parse(todayIso()) - Date.parse(String(d.date).slice(0, 10))) / 86_400_000)) : 0;
  const short = (iso?: string) => (iso ? fmtDate(iso).slice(0, 5) : '—');
  const deposited = !!d.deposit_date || st === 'مودع في البنك' || st === 'محصّل' || st === 'مرفوض';
  // التحويل: سُجّل، ثم في البنك من يوم إيداعه (أو وصوله للتحويل القديم)، ثم حُصّل
  if (d.transfer) {
    const inBank = st === 'مودع في البنك';
    // تحويل قديم سُجّل في زوهو في الحوزة، دون حالة ولا إيداع: لا نقول إنه في البنك
    const notYet = !st && !d.deposits.length && d.account === 'Cheques in Hand';
    const tSteps: Step[] = [
      { label: 'سُجّل' + (d.created_by ? ' · ' + d.created_by : ''), when: '', state: 'done' },
      { label: `في ${d.transfer}` + (inBank ? ' · ' + daysText(days) : ''), when: notYet ? '' : short(d.deposit_date || d.date), state: notYet ? 'todo' : inBank ? 'now' : 'done' },
      { label: 'حُصّل', when: '', state: st === 'محصّل' ? 'now' : 'todo' },
    ];
    return <PathList title="مسار التحويل" steps={tSteps} />;
  }
  const steps: Step[] = [
    { label: 'سُجّل' + (d.created_by ? ' · ' + d.created_by : ''), when: short(d.date), state: 'done' },
    st === 'في الحوزة'
      ? { label: 'في الحوزة · ' + daysText(days), when: 'الآن', state: 'now' }
      : { label: 'في الحوزة', when: '', state: 'done' },
  ];
  if (st === 'مظهّر لمورد') steps.push({ label: 'ظُهّر لمورد', when: 'الآن', state: 'now' });
  else if (st === 'مرفوض') steps.push({ label: 'أُودع', when: short(d.deposit_date), state: 'done' }, { label: 'مرفوض', when: 'الآن', state: 'now', alert: true });
  else if (st && !['في الحوزة', 'مودع في البنك', 'محصّل'].includes(st)) steps.push({ label: st, when: 'الآن', state: 'now' });
  else {
    steps.push({ label: 'أُودع في البنك', when: short(d.deposit_date), state: st === 'مودع في البنك' ? 'now' : deposited ? 'done' : 'todo' });
    steps.push({ label: 'حُصّل', when: '', state: st === 'محصّل' ? 'now' : 'todo' });
  }
  return <PathList title="مسار الشيك" steps={steps} />;
}

type PathStep = { label: string; when: string; state: 'done' | 'now' | 'todo'; alert?: boolean };
function PathList({ title, steps }: { title: string; steps: PathStep[] }) {
  return (
    <Block title={title}>
      <ol className="m-0 list-none p-0">
        {steps.map((s, i) => (
          <li key={i} className="flex items-stretch gap-3" aria-current={s.state === 'now' ? 'step' : undefined}>
            <div className="flex w-4 flex-none flex-col items-center">
              <span aria-hidden className={cn('cut-xs mt-1 size-4 flex-none',
                s.state === 'done' ? 'bg-foreground' : s.state === 'now' ? 'bg-brand' : 'bg-line-strong')} />
              {i < steps.length - 1 ? <span aria-hidden className={cn('w-0.5 flex-1', s.state === 'done' ? 'bg-foreground' : 'bg-line')} /> : null}
            </div>
            <div className="flex flex-1 justify-between gap-2 pb-2">
              <span className={cn(s.state === 'todo' ? 'text-muted' : 'font-semibold', s.alert && 'text-danger')}>{s.label}</span>
              {s.when ? <span className="text-sm text-muted">{s.when}</span> : null}
            </div>
          </li>
        ))}
      </ol>
    </Block>
  );
}

// إتمام التظهير: اختيار المورد ← معاينة التوزيع على فواتيره ← دفعة المورد. طلب واحد دون إعادة.
function EndorsePanel({ d, reload, innerRef }: { d: Detail; reload: () => void; innerRef: React.RefObject<HTMLElement> }) {
  const [vendor, setVendor] = useState<Party | null>(null);
  const [preview, setPreview] = useState<{ lines: Line[]; unused: number } | null>(null);
  const [pError, setPError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dead, setDead] = useState(false);

  useEffect(() => {
    setPreview(null); setPError(''); setError('');
    if (!vendor) return;
    let alive = true;
    api('/api/m/cheques/endorse/preview', { method: 'POST', body: { vendor_id: vendor.id, amount: d.amount } })
      .then((p) => { if (alive) setPreview(p); }).catch((e) => { if (alive) setPError(errText(e)); });
    return () => { alive = false; };
  }, [vendor, d.amount]);

  async function go() {
    if (!vendor) return;
    setBusy(true);
    setError('');
    try {
      const res = await api('/api/m/cheques/endorse', { method: 'POST', body: { payment_id: d.id, vendor_id: vendor.id, vendor: vendor.name } });
      toast(res.warning || 'تم التظهير للمورد', res.warning ? 'warn' : 'ok');
      reload();
    } catch (e) {
      setError(errText(e));
      // انقطاع الرد: لا إعادة
      if (isCutOff(e)) setDead(true);
      setBusy(false);
    }
  }

  return (
    <Block title="إتمام التظهير لمورد" innerRef={innerRef}>
      <p className="text-sm text-muted">الشيك مسجّل في حساب الشيكات المظهّرة، ولم تُنشأ دفعة المورد بعد. اختر المورد الذي سُلّم له الشيك.</p>
      <PartyPicker kind="vendor" value={vendor} onChange={setVendor} />
      {vendor && !preview && !pError ? <p className="text-sm text-muted">جارٍ حساب التوزيع…</p> : null}
      {pError ? <FormError>{pError}</FormError> : null}
      {preview ? (
        <div>
          <h3 className="mb-1 mt-3 text-base">التوزيع على فواتير المورد</h3>
          <AllocList lines={preview.lines} emptyText="لا فواتير غير مدفوعة لهذا المورد." />
          {preview.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={preview.unused} className="font-semibold" /> رصيداً مسبقاً عند المورد.</Note> : null}
        </div>
      ) : null}
      {error ? <FormError>{error}</FormError> : null}
      {preview && !dead ? <Button variant="primary" size="lg" className="mt-2" disabled={busy} onClick={go}>{busy ? 'جارٍ إنشاء دفعة المورد…' : 'إتمام التظهير'}</Button> : null}
    </Block>
  );
}

// التراجع عن آخر عملية: بطاقة تشرح ما سيُحذف، ثم طلب واحد دون إعادة
function UndoDialog({ d, onClose }: { d: Detail; onClose: (after: 'gone' | 'reload' | null) => void }) {
  const u = d.undo;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (after: 'gone' | 'reload' | null) => { setOpen(false); setTimeout(() => onClose(after), CLOSE_MS); };

  async function run() {
    setBusy(true);
    try {
      const res = await api('/api/m/cheques/undo', { method: 'POST', body: { payment_id: d.id, kind: u.kind } });
      toast(res.warning || res.message, res.warning ? 'warn' : 'ok');
      setBusy(false);
      finish(u.kind === 'register' ? 'gone' : 'reload');
    } catch (e) {
      setFailed(errText(e));
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => finish(failed ? 'reload' : null)} busy={busy} title={u.title}>
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="الزبون">{d.customer}</KV>
        <KV label="المبلغ"><Amount value={d.amount} /></KV>
        <KV label="رقم الشيك">{d.cheque_number ? <Num>{d.cheque_number}</Num> : ''}</KV>
      </dl>
      <Note tone="warn" className="mt-3 text-base">{u.effect}</Note>
      {/* التراجع عن التحصيل اليدوي يغيّر الحالة وحدها، لا حذف فيه */}
      <p className="text-sm text-muted">{u.kind === 'collect' ? 'يُكتب في سجل الشيك أنك تراجعت عن التحصيل، ويمكنك تحصيله من جديد بعدها.' : 'الحذف في زوهو نهائي، ويُسجَّل باسمك في سجل العمليات.'}</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!failed ? <Button variant="danger" disabled={busy} onClick={run}>{busy ? (u.kind === 'collect' ? 'جارٍ التراجع…' : 'جارٍ الحذف…') : u.title}</Button> : null}
        <Button disabled={busy} onClick={() => finish(failed ? 'reload' : null)} autoFocus>{failed ? 'إغلاق' : 'إلغاء'}</Button>
      </ModalActions>
    </Modal>
  );
}
