// بطاقة التأكيد في شاشات «الإدارة»: نص، أو حقل واحد، أو اختيار
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { FormError } from '@/components/shell';
import { errText } from '@/lib/api';

type Choice = { label: string; value: string; options: { value: string; label: string }[] };
// also: قائمة ثانية تُطلب مع الأولى (حساب التسبيق مع الحساب الجاري)، وتختفي حين تكون الأولى فارغة
export type Ask = { title: string; text: string; okText: string; danger?: boolean; password?: boolean; field?: { label: string; value: string; placeholder: string; text?: boolean }; choices?: Choice; also?: Choice; run: (v?: string, also?: string) => Promise<void> };

// بطاقة تأكيد بدل نوافذ المتصفح. مع password يطلب رمزاً سرياً في حقل مخفي، ومع field نصاً قصيراً.
export function AskDialog({ a, onClose }: { a: Ask; onClose: () => void }) {
  const [v, setV] = useState(a.field?.value ?? a.choices?.value ?? '');
  const [w, setW] = useState(a.also?.value ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(true);
  const finish = () => { setOpen(false); setTimeout(onClose, CLOSE_MS); };
  async function ok() {
    if (a.password && v.length < 8) { setError('الرمز السري 8 أحرف على الأقل.'); return; }
    setBusy(true);
    try { await a.run(a.password || a.field || a.choices ? v : undefined, a.also ? w : undefined); setBusy(false); finish(); }
    catch (e) { setBusy(false); setError(errText(e)); }
  }
  return (
    <Modal open={open} onClose={finish} busy={busy} title={a.title}>
      <p>{a.text}</p>
      {a.password || a.field ? (
        <Field label={a.field ? a.field.label : 'الرمز السري الجديد (8 أحرف على الأقل)'}>
          <Input autoFocus type={a.password ? 'password' : 'text'} dir={a.field?.text ? 'auto' : 'ltr'} autoComplete={a.password ? 'new-password' : 'off'}
            autoCapitalize={a.field?.text ? 'words' : a.field ? 'characters' : undefined} spellCheck={false} placeholder={a.field?.placeholder} value={v} onChange={(e) => setV(e.target.value)} />
        </Field>
      ) : null}
      {a.choices ? <ChoiceField c={a.choices} value={v} onChange={setV} /> : null}
      {a.also && v ? <ChoiceField c={a.also} value={w} onChange={setW} /> : null}
      {error ? <FormError>{error}</FormError> : null}
      <ModalActions>
        <Button variant={a.danger ? 'danger' : 'primary'} disabled={busy} onClick={ok}>{a.okText}</Button>
        <Button disabled={busy} onClick={finish} autoFocus={!a.password && !a.field}>إلغاء</Button>
      </ModalActions>
    </Modal>
  );
}

const ChoiceField = ({ c, value, onChange }: { c: Choice; value: string; onChange: (v: string) => void }) => (
  <Field label={c.label}>
    <Select value={value} onChange={onChange} options={c.options} />
  </Field>
);
