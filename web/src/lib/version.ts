import { writing } from './api';
import { HOME } from './places';

// النسخة الجديدة بعد النشر: التطبيق المثبّت يبقى مفتوحاً أياماً بشيفرته القديمة، لأن الهاتف يخفيه ولا يغلقه.
// حين يعود إليه الموظف أو ينتقل بين شاشتين نقارن ملفات الصفحة في الخادم بما يعمل الآن،
// ثم تُحمَّل الجديدة وحدها حين لا يضيع شيء: في الرئيسية أو رأس قسم، دون كتابة جارية ولا نافذة ولا نص مكتوب.
const EVERY = 10 * 60_000;
const files = (html: string) => html.match(/\/assets\/[\w.-]+\.(?:js|css)/g) || [];
const ROOTS = [HOME, '#cheques', '#cheques/out', '#box', '#coll'];

const calm = () => {
  const typed = [...document.querySelectorAll<HTMLInputElement>('main input, main textarea')].some((i) => i.type !== 'checkbox' && i.type !== 'radio' && i.value);
  return navigator.onLine && !writing() && !history.state?.overlay && !document.querySelector('[role=dialog]') && !typed
    && (ROOTS.includes(location.hash) || location.hash.startsWith('#s/'));
};

export function watchVersion(every = EVERY) {
  // ما في الصفحة لحظة الفتح، قبل أن يضيف المتصفح ملفات الشاشات التي تُحمَّل لاحقاً
  const mine = new Set(files(document.documentElement.outerHTML));
  let at = Date.now();
  let old = false;
  const look = async () => {
    if (!old && Date.now() - at >= every && navigator.onLine) {
      at = Date.now();
      try {
        const res = await fetch('/', { credentials: 'same-origin', cache: 'no-store' });
        // من انتهت جلسته يُحوَّل إلى الدخول: ليست نسخة جديدة
        if (res.ok && !res.redirected) old = files(await res.text()).some((f) => !mine.has(f));
      } catch { /* بلا شبكة: في المرة القادمة */ }
    }
    if (old && document.visibilityState === 'visible' && calm()) location.reload();
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') look(); });
  // بعد أن تُرسم الشاشة الجديدة
  window.addEventListener('hashchange', () => setTimeout(look, 500));
}

// شاشة تُحمَّل عند فتحها: بعد النشر لا يبقى ملفها القديم على الخادم، فتُفتح الصفحة من جديد بدل شاشة معطّلة.
// مرة واحدة في الدقيقة، حتى لا تدور الصفحة إن كان السبب غير ذلك
const KEY = 'shikati-reloaded';
export async function loadScreen<M>(get: () => Promise<M>): Promise<M> {
  try { return await get(); } catch (e) {
    const last = Number(sessionStorage.getItem(KEY)) || 0;
    if (!navigator.onLine || Date.now() - last < 60_000) throw e;
    sessionStorage.setItem(KEY, String(Date.now()));
    location.reload();
    return new Promise(() => { /* الصفحة تُحمَّل من جديد */ });
  }
}
