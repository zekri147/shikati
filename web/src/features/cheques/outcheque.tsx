// شيك منّا لمورد (للمدير وحده): شيك الشركة الصادر من أحد بنوكها، يُسجَّل دفعة مورد بطريقة «شيك»
// موزّعة آلياً على أقدم فواتير المورد، وحالته «سُلّم للمورد». ليس تظهيراً لشيك عميل.
// لا يُكتب شيء في زوهو قبل «سجّل دفعة المورد» في بطاقة التأكيد، ولا إعادة بعد انقطاع الرد.
import { useState } from 'react';
import { DateField } from '@/components/ui/datefield';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Num } from '@/components/ltr';
import { RecordConfirm, RecordError, useKeep, useRecord, type FormDraft } from '@/components/record';
import { Note } from '@/components/shell';
import { api } from '@/lib/api';
import { rememberParty } from '@/lib/draft';
import { fmtDate, parseAmount, todayIso } from '@/lib/format';
import { AllocList, KV, PartyPicker, type Party, type Suggest } from './pickers';
import { ConfirmShot, lastLocation, useChequePhoto, type Options } from './register';
import { BigInput, FormBar, RegisterShell, ShotArea, SideRow, type Shell } from './regkit';
import type { Line } from './types';

type Preview = { lines: Line[]; unused: number; balance: number | null };
type Saved = { vendor: Party | null; suggest: Suggest | null; amount: string; number: string; bank: string; location: string; date: string };

export function OutChequeForm({ shell, opts, draft, onDone }: { shell: Shell; opts: Options; draft: FormDraft<Saved>; onDone: (pid: string) => void }) {
  const banks = opts.out_banks || [];
  const was = draft.start;
  const today = todayIso();
  const [vendor, setVendor] = useState<Party | null>(was?.vendor || null);
  const [suggest, setSuggest] = useState<Suggest | null>(was?.suggest || null);
  const [amount, setAmount] = useState(was?.amount || '');
  const [number, setNumber] = useState(was?.number || '');
  const [bank, setBank] = useState(was?.bank || banks[0]?.key || '');
  const [location, setLocation] = useState(was?.location || lastLocation());
  const [date, setDate] = useState(was?.date || today);
  const { image, setImage, reading, readNote, onFile } = useChequePhoto(opts.reader, 'out', (a, n, s) => { if (a) setAmount(a); if (n) setNumber(n); setSuggest(s); });
  useKeep(draft, { vendor, suggest, amount, number, bank, location, date }, !!(vendor || amount || number), image, setImage);

  const amt = parseAmount(amount);
  const num = number.replace(/\D/g, '');
  const bankLabel = banks.find((b) => b.key === bank)?.label || '';
  const missing: string[] = [];
  if (!vendor) missing.push('المورد');
  if (!amt) missing.push('المبلغ');
  if (num.length !== 7) missing.push('رقم الشيك');
  if (!date) missing.push('التاريخ');
  if (!bank) missing.push('البنك');
  if (!location) missing.push('الموقع');

  const { confirm, ...rec } = useRecord<Preview>({
    draft, missing, lockedText: 'محاولة التسجيل السابقة لم تُعرف نتيجتها. تحقق من دفعات الموردين في زوهو قبل أي محاولة.',
    check: () => {
      const problems: string[] = [];
      if (num === '0000000') problems.push('رقم الشيك 7 أرقام');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) problems.push('تاريخ التسليم لا يكون بعد اليوم');
      return problems.length ? problems.join('، ') + '.' : null;
    },
    preview: () => api<Preview>('/api/m/cheques/register/out/preview', { method: 'POST', body: { vendor_id: vendor!.id, amount: amt, bank } }),
  });

  return (
    <RegisterShell {...shell} draft={draft} top={<ShotArea image={image} reading={reading} readNote={readNote} onFile={onFile} />}>
      {/* كشيك الزبون: المبلغ والرقم كبيران تحت الصورة */}
      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
        <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <BigInput label="رقم الشيك" inputMode="numeric" maxLength={7} placeholder="0000000" value={number} onChange={(e) => setNumber(e.target.value)} className="text-xl tracking-[0.12em]" />
      </div>

      <div><span className="block text-sm text-muted">المورد</span><PartyPicker kind="vendor" value={vendor} onChange={setVendor} suggest={suggest} underline /></div>

      <DateField label="تاريخ تسليم الشيك" value={date} max={today} onChange={setDate} hint="تاريخ الدفعة في زوهو." />

      <SideRow label="البنك">
        <Segmented label="البنك المسحوب عليه" value={bank} onChange={setBank} options={banks.map((b) => ({ value: b.key, label: b.label }))} />
      </SideRow>
      <SideRow label="الموقع">
        <Segmented label="الموقع" value={location} onChange={setLocation} options={opts.locations.map((l) => ({ value: l.key, label: l.label }))} />
      </SideRow>

      <RecordError rec={rec} />
      <FormBar {...rec.bar} busyLabel="جارٍ حساب التوزيع…" label="سجّل شيك المورد" amount={amt} />

      {confirm && vendor && amt ? (
        <RecordConfirm<{ vendor_payment_id: string; warning?: string }> rec={rec} title="تأكيد شيك صادر لمورد" path="/api/m/cheques/register/out" label="سجّل دفعة المورد"
          body={{ vendor_id: vendor.id, vendor: vendor.name, amount: amt, cheque_number: num, bank, location, date, image: image || undefined }}
          done={(r) => ({ text: r.warning || `سُجّل شيك ${num} للمورد ${vendor.name}`, tone: r.warning ? 'warn' : 'ok' })}
          onDone={(r) => { rememberParty('vendor', vendor); onDone(r.vendor_payment_id); }}>
          <ConfirmShot image={image} />
          <dl className="m-0 mt-2 flex flex-col">
            <KV label="المورد">{vendor.name}</KV>
            <KV label="المبلغ"><Amount value={amt} /></KV>
            <KV label="رقم الشيك"><Num>{num}</Num></KV>
            <KV label="البنك">{bankLabel}</KV>
            <KV label="الموقع">{opts.locations.find((l) => l.key === location)?.label}</KV>
            <KV label="تاريخ التسليم"><Num>{fmtDate(date)}</Num></KV>
          </dl>
          <h3 className="mb-1 mt-3 text-base">التوزيع على فواتير المورد</h3>
          <AllocList lines={confirm.lines} emptyText="لا فواتير غير مدفوعة لهذا المورد." />
          {confirm.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={confirm.unused} className="font-semibold" /> رصيداً مسبقاً عند المورد.</Note> : null}
          <BankBalance balance={confirm.balance} amount={amt} bankLabel={bankLabel} after="بعد هذا الشيك" before="في البنك قبل تسليم الشيك" />
          <p className="text-sm text-muted">ستُنشأ في زوهو دفعة مورد من حساب {bankLabel} بحالة «سُلّم للمورد». تأكد أن البيانات تطابق الشيك.</p>
        </RecordConfirm>
      ) : null}
    </RegisterShell>
  );
}

// رصيد البنك في زوهو قبل دفعة المورد وبعدها، للشيك وللتحويل: تحذير دون منع (اختيار ZEKRI يوم 29/11/2026).
// رصيد الدفاتر في زوهو قد يختلف عن كشف البنك، فالقرار للمستخدم.
export function BankBalance({ balance, amount, bankLabel, after: afterLabel, before }: { balance: number | null; amount: number; bankLabel: string; after: string; before: string }) {
  if (balance === null) {
    return <Note tone="warn" className="mb-2 mt-3">تعذّرت قراءة رصيد {bankLabel} من زوهو. تأكد من الرصيد {before}.</Note>;
  }
  const after = Math.round((balance - amount) * 100) / 100;
  return (
    <>
      <h3 className="mb-1 mt-3 text-base">رصيد {bankLabel} في زوهو</h3>
      <dl className="m-0 flex flex-col">
        <KV label="الرصيد الآن"><Amount value={balance} /></KV>
        <KV label={afterLabel}><Amount value={after} className={after < 0 ? 'text-danger' : undefined} /></KV>
      </dl>
      {after < 0
        ? <Note tone="warn" className="mb-2 mt-2">الرصيد في زوهو لا يكفي: ينقص <Amount value={-after} className="font-semibold" />. يمكنك المتابعة، لكن تأكد من الرصيد الفعلي {before}.</Note>
        : <Note compact plain className="mt-1">رصيد الدفاتر في زوهو، وقد يختلف عن كشف البنك.</Note>}
    </>
  );
}
