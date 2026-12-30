// قطعة التسجيل الواحدة (30/12/2026): كل نموذج يكتب في زوهو يُبنى بها، فتبقى قواعد الأمان في مكان واحد.
//   WithDraft      يحفظ ما كُتب حتى يُسجَّل، ويعيده عند فتح النموذج
//   useRecord      ما ينقص، ثم المعاينة، ثم بطاقة التأكيد
//   RecordConfirm  البطاقة: كتابة واحدة، ولا إعادة بعد انقطاع الرد
// القواعد: معرّف الطلب نفسه حتى يصل رفض صريح. والمنقطع يقفل النموذج. والمسودة تُمحى قبل الإرسال ولا تعود إلا بالرفض.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { FormError } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { api, errText, isCutOff, isRefused } from '@/lib/api';
import { afterOverlay } from '@/lib/back';
import { openDraft, type Draft } from '@/lib/draft';
import { newRequestId } from '@/lib/format';

export type FormDraft<T> = Draft<T> & { restart: () => void };

// «ابدأ من جديد» يبني النموذج من أوله، فلا يبقى حقل قديم
export function WithDraft<T>({ form, children }: { form: string; children: (draft: FormDraft<T>) => React.ReactNode }) {
  const [n, setN] = useState(0);
  const draft = useMemo<FormDraft<T>>(() => {
    const d = openDraft<T>(form);
    return Object.assign(d, { restart: () => { d.hold(); setN((x) => x + 1); } });
  }, [form, n]);
  return <Fragment key={n}>{children(draft)}</Fragment>;
}

// يحفظ مع كل تغيير. filled: كتب الموظف شيئاً، فالقيم الافتراضية وحدها لا تصنع مسودة
export function useKeep<T>(draft: Draft<T>, data: T, filled: boolean, image = '', setImage?: (src: string) => void) {
  useEffect(() => { draft.keep(data, filled); }, [draft, JSON.stringify(data), filled]);
  const shot = useRef(image);
  shot.current = image;
  // صورة جديدة التقطها قبل أن تصل القديمة تغلبها
  useEffect(() => { if (setImage) void draft.photo().then((src) => { if (src && !shot.current) setImage(src); }); }, [draft]);
  useEffect(() => { if (image) draft.keepPhoto(image); }, [draft, image]);
}

export function DraftNote({ draft }: { draft: FormDraft<any> }) {
  if (!draft.start || draft.held) return null;
  return (
    <div role="status" data-draft className="mt-4 flex items-center justify-between gap-3 border-y border-line py-1 text-sm text-muted">
      <span className="min-w-0">هذا ما كتبته ولم يُسجَّل بعد.</span>
      <button type="button" onClick={draft.restart} className="min-h-11 flex-none px-2 text-sm font-semibold text-foreground underline underline-offset-4 active:bg-surface-alt">ابدأ من جديد</button>
    </div>
  );
}

export function useRecord<P>({ draft, missing, check, preview, lockedText }: {
  draft: Draft<any>; missing: string[]; check?: () => string | null; preview: () => Promise<P>;
  // ما يُقال لمن يحاول بعد انقطاع الرد
  lockedText: string;
}) {
  const [error, setError] = useState('');
  const [loud, setLoud] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState<P | null>(null);
  const requestId = useRef(newRequestId());
  const locked = useRef(false);
  const errRef = useRef<HTMLDivElement>(null);
  const show = (t: string) => { setError(t); setTimeout(() => errRef.current?.scrollIntoView({ block: 'center' }), 0); };

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); return; }
    const wrong = check?.();
    if (wrong) { show(wrong); return; }
    if (locked.current) { show(lockedText); return; }
    setChecking(true);
    try { setConfirm(await preview()); } catch (e) { show(errText(e)); } finally { setChecking(false); }
  }
  return {
    error, setError, errRef, submit, confirm, close: () => setConfirm(null), draft, requestId, locked,
    // ما يأخذه الزر الثابت (FormBar) كما هو
    bar: { missing, loud, busy: checking, onSubmit: submit },
  };
}
export type Rec = Omit<ReturnType<typeof useRecord<any>>, 'confirm'>;

export const RecordError = ({ rec }: { rec: Pick<Rec, 'error' | 'errRef'> }) => <div ref={rec.errRef} className="empty:hidden">{rec.error ? <FormError>{rec.error}</FormError> : null}</div>;

export function RecordConfirm<R>({ rec, title, path, body, label, safe, done, onDone, children }: {
  rec: Rec; title: string; path: string; body: object; label: string;
  // لا يكتب في زوهو الآن (ينتظر موافقة أو تأكيداً): معرّف الطلب يمنع التكرار، فتصح الإعادة بعد انقطاع الشبكة
  safe?: boolean;
  // رسالة النجاح، أو التحذير الذي عاد مع التسجيل
  done: (res: R) => { text: string; tone?: 'ok' | 'warn' | 'err' }; onDone: (res: R) => void; children: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  // تكتمل حركة الإغلاق، ثم ترجع خطوة البطاقة في سجل المتصفح، ثم ننتقل
  const finish = (then?: () => void) => { setOpen(false); setTimeout(() => afterOverlay(() => { rec.close(); then?.(); }), CLOSE_MS); };

  async function run() {
    setBusy(true); setFailed('');
    rec.draft.hold();
    try {
      const res = await api<R>(path, { method: 'POST', body: { ...body, request_id: rec.requestId.current } });
      setBusy(false);
      finish(() => { const m = done(res); toast(m.text, m.tone || 'ok'); onDone(res); });
    } catch (e) {
      setFailed(errText(e));
      // لا إعادة: لا نعرف إن كان زوهو نفّذ الطلب
      if (isCutOff(e) && !safe) { setCut(true); rec.locked.current = true; }
      if (isRefused(e)) { rec.requestId.current = newRequestId(); rec.draft.release(); }
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => finish()} busy={busy} title={title}>
      {children}
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!cut ? <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ التسجيل…' : label}</Button> : null}
        <Button disabled={busy} onClick={() => finish()}>{cut ? 'إغلاق' : 'رجوع للتعديل'}</Button>
      </ModalActions>
    </Modal>
  );
}
