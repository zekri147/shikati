import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { withTransition } from './motion';

// العنوان بعد # يحدد الشاشة. يُقرأ كقيمة تتغيّر مع كل تنقل.
// كل تغيير يمر بالانتقال بين الصفحات: الصفحة الجديدة تُرسم داخل الانتقال (flushSync)، فيلتقط المتصفح الصورتين.
let current = typeof location !== 'undefined' ? location.hash : '';
const subs = new Set<() => void>();
// ترتيب الشاشات في سجل الرجوع: رقم كل شاشة محفوظ في history.state، فيُعرف الرجوع من الدخول.
// منه يعود زر الرجوع وزر «الرئيسية» إلى الشاشة نفسها في السجل، بدل إضافة نسخة ثانية منها
const stack: string[] = [];
let at = 0;
const stamp = () => { history.replaceState({ ...(history.state || {}), i: at }, ''); stack[at] = current; };
// العنوان السابق داخل التطبيق: زر الرجوع في صفحة الشيك يعود إليه بدل شاشة ثابتة
export const cameFrom = () => stack[at - 1] || '';
// موضع التمرير لكل عنوان، يُحفظ لحظة مغادرته قبل رسم الصفحة الجديدة، فيعود إليه الرجوع
const scrolls = new Map<string, number>();
export const savedScroll = (h: string) => scrolls.get(h) || 0;
// العمق: الرئيسية، ثم القسم، ثم العملية، ثم صفحة التفاصيل. وصندوق المدير (‎#box/mine) بين القسم وعملياته
const depth = (h: string) => (!h || h === '#' || h === '#home' ? 0 : h.startsWith('#s/') || h === '#box' || h === '#cheques' || h === '#cheques/out' || h === '#coll' ? 1 : h === '#box/mine' ? 1.5 : /^#admin\/users\/\d+\/.|^#box\/(give|take)\/\d/.test(h) ? 4 : /\/c\/|^#admin\/(users|boxes|accounts)\/./.test(h) ? 3 : 2);

if (typeof window !== 'undefined') {
  // موضع التمرير يعيده التطبيق نفسه، فلا يتدخل المتصفح
  try { history.scrollRestoration = 'manual'; } catch { /* غير مدعوم */ }
  if (typeof history.state?.i === 'number') at = history.state.i;
  stamp();
  window.addEventListener('hashchange', () => {
    const next = location.hash;
    // رجوع أو تقدّم إلى شاشة لها رقم، أو شاشة جديدة بعد الحالية
    const known = typeof history.state?.i === 'number' ? (history.state.i as number) : null;
    if (next === current) { if (known !== null) at = known; return; }
    scrolls.set(current, window.scrollY);
    const a = depth(current);
    const b = depth(next);
    if (known === null) { at += 1; stack.length = at; } else at = known;
    withTransition(b > a ? 'forward' : b < a ? 'back' : 'tab', () => {
      flushSync(() => { current = next; stamp(); subs.forEach((s) => s()); });
    });
  });
}

// تبديل العنوان دون انتقال ولا سطر جديد في سجل الرجوع: لشاشة البداية، ولصفحة ما سُجّل بدل نموذجه
export function replaceHash(next: string) {
  if (next === current) return;
  history.replaceState(history.state, '', next);
  current = next;
  stack[at] = next;
  subs.forEach((s) => s());
}

// العودة إلى القسم أو الرئيسية: إلى آخر مرة فُتحت فيها إن كانت في السجل، وإلا تُفتح
export function goTo(target: string) {
  if (target === current) return;
  for (let j = at - 1; j >= 0; j--) if (stack[j] === target) {
    // خطوة نافذة بقيت في السجل تزيح الرجوع: تُفتح الشاشة المطلوبة إن لم يصل إليها
    window.addEventListener('popstate', () => setTimeout(() => { if (location.hash !== target) location.hash = target; }, 0), { once: true });
    history.go(j - at);
    return;
  }
  location.hash = target;
}

export function useHash(): string {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => current);
}
