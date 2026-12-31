// ما بعد التسجيل (30/12/2026، بموافقة ZEKRI على النص): وصل قصير للزبون يفتحه الموظف في واتساب ويرسله بنفسه،
// ومعه في الشيك «سجّل شيكاً آخر لنفس الزبون». التطبيق لا يرسل شيئاً: يفتح واتساب والرسالة مكتوبة فيه.
import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Money } from '@/components/plain';
import { fmtAmount, fmtDate, todayIso } from '@/lib/format';
import { cn } from '@/lib/utils';

// الصيغة التي اعتمدها ZEKRI: «استلمنا منكم اليوم 30/12/2026 مبلغ 45,000 دج نقداً». ما استُلم قبل اليوم يُكتب «يوم»
const dinars = (n: number) => fmtAmount(n).replace(' DA', '').replace(/ /g, ',') + ' دج';
const on = (date: string) => `${date === todayIso() ? 'اليوم' : 'يوم'} ${fmtDate(date)}`;
const letter = (what: string) => `السلام عليكم، استلمنا منكم ${what}. شكراً لكم. شركة إيلوناك.`;
export const cashLetter = (amount: number) => letter(`${on(todayIso())} مبلغ ${dinars(amount)} نقداً`);
export const chequeLetter = (amount: number, number: string, date: string) => letter(`${on(date)} شيكاً رقم ${number} بمبلغ ${dinars(amount)}`);

// phone فارغ: لا رقم محمول للزبون في زوهو، فيفتح واتساب ويختار الموظف الزبون من أسمائه
export function Recorded({ name, amount, text, phone, again, onClose }: {
  name: string; amount: number; text: string; phone: string; again?: { label: string; onClick: () => void }; onClose: () => void;
}) {
  // الأزرار تظهر مكان زر التسجيل: لا تُقبل قبل لحظة، حتى لا تغلق البطاقة لمسةٌ زائدة
  const [ready, setReady] = useState(false);
  useEffect(() => { const t = setTimeout(() => setReady(true), 600); return () => clearTimeout(t); }, []);
  return (
    <div data-recorded>
      <div role="status" className="flex items-start gap-3 py-3">
        <span aria-hidden className="grid size-11 flex-none place-items-center bg-tile text-success"><Check className="size-6" strokeWidth={2.4} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold leading-snug [overflow-wrap:anywhere]"><bdi>{name}</bdi></span>
          <Money value={amount} className="text-xl" />
        </span>
      </div>
      <div className="border-t border-line pt-3">
        <div className="text-sm text-muted">رسالة الوصل للزبون</div>
        <p className="m-0 mt-1 text-base leading-relaxed">{text}</p>
        <p className="m-0 mt-2 text-sm text-muted">{phone ? 'تُفتح في واتساب، ولا تصل إلى الزبون حتى تضغط أنت «إرسال».' : 'لا رقم محمول لهذا الزبون في زوهو: اختره في واتساب، ثم أرسل.'}</p>
      </div>
      <div className={cn('mt-4 flex flex-col gap-2 [&>*]:w-full [&>*]:py-3', !ready && 'pointer-events-none')}>
        <Button asChild variant="primary"><a href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener">أرسل الوصل بواتساب</a></Button>
        {again ? <Button onClick={again.onClick}>{again.label}</Button> : null}
        <Button variant={again ? 'ghost' : 'plain'} onClick={onClose}>تم</Button>
      </div>
    </div>
  );
}
