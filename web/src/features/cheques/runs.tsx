// تنفيذ العملية على الشيكات المحددة: الإيداع، والتسليم لزميل، والتحصيل اليدوي، ثم تحديث القائمة بعدها.
// بطاقة التنفيذ هنا لا في شاشتها: إن ضغط الموظف الرجوع أثناء الإرسال تغيّرت الشاشة وبقيت البطاقة حتى تعرض النتيجة.
import { useEffect, useRef, useState } from 'react';
import { toast } from '@/components/toast';
import { chequeWord, fmtAmount, itemsWord, sum } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { haptic } from '@/lib/motion';
import { CollectDialog } from './collect';
import { HandoverDialog } from './custody';
import { DepositRun, type DepositResult, type Recipient } from './deposit';
import type { Cheque } from './types';

export type RunRequest = { kind: 'deposit'; items: Cheque[]; date: string; to: Recipient } | { kind: 'give' | 'collect'; items: Cheque[] };

const ids = (items: Cheque[]) => new Set(items.map((c) => c.id));
const NONE = new Set<string>();

export function useRuns(load: (refresh: boolean) => Promise<boolean>, clear: () => void, data: unknown) {
  const [run, setRun] = useState<RunRequest | null>(null);
  const [leaving, setLeaving] = useState(NONE);
  const [gone, setGone] = useState(NONE);
  // عملية مفتوحة: لا تحديث للقائمة من نفسه
  const open = useRef(false);
  const start = (r: RunRequest) => { open.current = true; setRun(r); };
  // النافذة قد تُبلّغ بإغلاقها مرتين في اللمسة نفسها، والثانية تُظهر ما تمّ من جديد قبل وصول البيانات: يُقبل الإغلاق مرة واحدة
  const end = () => { const was = open.current; open.current = false; setRun(null); return was; };

  const failed = useRef(false);
  useEffect(() => { if (failed.current) { failed.current = false; setGone(NONE); } }, [data]);

  // ما تمّ ينطوي ثم يُخفى، حتى تصل البيانات الجديدة
  async function refresh(done: Cheque[], folded: boolean) {
    let hide: ReturnType<typeof setTimeout> | undefined;
    if (folded) setGone(ids(done));
    else if (done.length) {
      setLeaving(ids(done));
      hide = setTimeout(() => { setGone(ids(done)); setLeaving(NONE); }, 320);
    }
    const fresh = await load(true);
    clearTimeout(hide); // قد يصل التحديث قبل نهاية الحركة، فلا تُخفى البطاقة بعده
    setLeaving(NONE);
    // فشل التحديث: القائمة قديمة، فيبقى ما تمّ مخفياً حتى تصل بيانات جديدة
    failed.current = !fresh;
    setGone(fresh ? NONE : ids(done));
  }

  // شاشة «تم» عرضت النتيجة، فلا رسالة نجاح هنا. إن أُودع كل المحدد فإلى شاشة القسم، وإلا بقي ما لم يُودَع في القائمة ليُتحقق منه
  function afterDeposit(r: DepositResult, asked: number) {
    if (!end() || !r.attempted) return;
    clear();
    const all = r.done.length === asked;
    void refresh(r.done, all);
    if (all) goTo('#cheques');
  }

  function afterGive(r: { done: string[]; to: string }, asked: number) {
    if (!end() || !r.done.length) return;
    clear();
    toast(r.done.length === 1 ? `سُلّم الشيك إلى ${r.to}، وينتظر تأكيده.` : `سُلّمت ${chequeWord(r.done.length)} إلى ${r.to}، وتنتظر تأكيده.`);
    // ما سُلّم كله: إلى شاشة القسم، وفيها «سلّمتها وتنتظر جواب المستلم»
    if (r.done.length === asked) goTo('#cheques');
    void load(true);
  }

  function afterCollect(r: { done: Cheque[]; failed: Cheque[]; attempted: boolean }) {
    if (!end() || !r.attempted) return;
    clear();
    if (r.done.length) haptic('success');
    if (r.done.length && !r.failed.length) toast(`حُصّل ${itemsWord(r.done)} · ${fmtAmount(sum(r.done))}`);
    else if (r.done.length) toast(`حُصّل ${itemsWord(r.done)}، وبقي ${itemsWord(r.failed)} دون تحصيل`, 'warn');
    else toast('لم يُسجَّل أي تحصيل. راجع الرسائل.', 'err');
    void refresh(r.done, false);
  }

  const n = run?.items.length || 0;
  const view = !run ? null
    : run.kind === 'deposit' ? <DepositRun items={run.items} date={run.date} to={run.to} onClosed={(r) => afterDeposit(r, n)} />
      : run.kind === 'collect' ? <CollectDialog items={run.items} onClosed={afterCollect} />
        : <HandoverDialog items={run.items} onClosed={(r) => afterGive(r, n)} />;
  return { start, view, open, leaving, gone };
}
