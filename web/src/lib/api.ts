import { clearCaches } from './cache';
import { clearDrafts } from './draft';
import { myBox } from './mybox';

// طلبات الخادم. لا إعادة تلقائية لأي طلب كتابة: الخطأ يصل كما هو إلى الشاشة.
// lost: لم يصل جواب التطبيق نفسه (انقطاع، أو مهلة، أو صفحة خطأ من الشبكة أو من كلاود فلير). في الكتابة لا نعرف إن نُفّذت
export class ApiError extends Error {
  constructor(message: string, public status: number, public lost = false) {
    super(message);
  }
}

// مهلة الانتظار: القراءة ثم الكتابة. الخادم نفسه ينتظر زوهو 30 ثانية في الطلب، والعملية قد تكون عدة طلبات
const READ_MS = 45_000;
const WRITE_MS = 120_000;
const NO_WRITE = /\/(preview|read|orient)$|^\/api\/(login|logout|passkey|push|client-error)|^\/api\/m\/box\/close(\/|$)/;
const CUT = 'لم يصل جواب من التطبيق. لا نعرف إن سُجّلت العملية: لا تعدها، بل حدّث الشاشة وتحقق أولاً.';

// كتابات لم يصل جوابها بعد: لا تُحمَّل النسخة الجديدة فوقها (lib/version.ts)
let pending = 0;
export const writing = () => pending > 0;

type Opts = { method?: string; body?: unknown; noRedirect?: boolean };

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const init: RequestInit = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
  if (opts.body !== undefined) {
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const box = path.startsWith('/api/m/box/') ? myBox() : null;
  if (box) (init.headers as Record<string, string>)['X-Box'] = box.id;
  // المعاينة وقراءة الصورة والدخول ترسل بيانات ولا تسجّل شيئاً، وإقفال الصندوق ومطابقته لا يتكرران مهما أُعيد طلبهما (قفل في الخادم): انقطاعها يُعاد كالقراءة
  const writes = init.method !== 'GET' && !NO_WRITE.test(path);
  const timer = new AbortController();
  const t = setTimeout(() => timer.abort(), init.method === 'GET' ? READ_MS : WRITE_MS);
  init.signal = timer.signal;
  if (writes) pending++;
  let res: Response;
  let data: any;
  try {
    // الهاتف نفسه يقول إنه بلا شبكة: الطلب لم يخرج، فالمحاولة من جديد آمنة
    if (writes && navigator.onLine === false) throw new ApiError('الهاتف بلا إنترنت، فلم يُرسل شيء. حاول حين تعود الشبكة.', 0);
    res = await fetch(path, init);
    data = await res.json().catch(() => null);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(writes ? CUT : timer.signal.aborted ? 'الشبكة بطيئة ولم يصل الجواب. حاول مجدداً.' : 'لا يوجد اتصال بالإنترنت. تحقق من الشبكة ثم حاول مجدداً.', 0, true);
  } finally { clearTimeout(t); if (writes) pending--; }
  // جواب ليس من التطبيق: صفحة خطأ من الطريق، أو رد انقطع في وسطه
  if (data === null) throw new ApiError(writes ? CUT : 'لم يصل جواب مفهوم من التطبيق. حاول بعد قليل.', res.status, true);
  if (res.status === 401 && !opts.noRedirect) {
    // العنوان يبقى بعد الدخول: من انتهت جلسته في نموذج يعود إليه، وفيه ما كتبه
    location.href = '/login' + location.hash;
    throw new ApiError(data.error || 'انتهت الجلسة.', 401);
  }
  if (!res.ok) throw new ApiError(data.error || 'حدث خطأ غير متوقع.', res.status);
  return data as T;
}

// انقطاع الرد بعد طلب كتابة: لا نعرف إن نُفّذ، فلا يُعرض زر إعادة
export const isCutOff = (e: unknown) => e instanceof ApiError && (e.status === 504 || e.lost);
// رفض صريح: لم يُكتب شيء، فالمحاولة التالية طلب جديد بمعرّف جديد. الخطأ 500 لا يؤكد ذلك فلا يدخل هنا
export const isRefused = (e: unknown) => e instanceof ApiError && !isCutOff(e) && e.status !== 500;
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// الأقسام التي يفتحها المدير أو يغلقها لكل موظف (src/sections.ts)
export type SectionId = 'cheques' | 'transfers' | 'customers' | 'vendors' | 'box';
export type Me = {
  user: { username: string; display_name: string; role: 'admin' | 'rep'; rep_code: string | null; sections: SectionId[] };
  modules: { id: string; title: string }[];
};

export async function logout() {
  clearCaches();
  clearDrafts(true);
  // الخروج يوقف إشعارات هذا الهاتف: لا تظهر أسماء العملاء والمبالغ لمن خرج
  try { await (await import('./push')).disablePush(); } catch { /* نكمل */ }
  try { await api('/api/logout', { method: 'POST', body: {}, noRedirect: true }); } catch { /* نكمل */ }
  location.href = '/login';
}
