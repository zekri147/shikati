// ما كتبه الموظف في نموذج لم يُسجَّل بعد (30/12/2026، بموافقة ZEKRI)، وآخر من سجّل لهم. على هذا الهاتف وحده، ولصاحبه وحده.
// يبقى إلى آخر اليوم، ويُمحى عند الخروج، أو حين يدخل مستخدم آخر، أو حين يُغلق للموظف قسم.
// أهم قاعدة: المسودة تُمحى قبل إرسال التسجيل لا بعده (hold)، ولا تعود إلا برفض صريح (release).
// فإن انقطع الرد أو أُغلق التطبيق في وسط الإرسال، يُفتح النموذج فارغاً، ولا يُسجَّل الشيء مرتين.
import { todayIso } from './format';

const DRAFT = 'midani-draft:';
const RECENT = 'midani-recent:';
let user = '';

const keys = () => { try { return Object.keys(localStorage); } catch { return []; } };
const read = <T>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* التخزين ممتلئ أو غير متاح */ } };
const remove = (key: string) => { try { localStorage.removeItem(key); } catch { /* غير متاح */ } };

// ——— الصور: في قاعدة المتصفح (IndexedDB)، لأن حجمها يملأ التخزين الصغير ———
// ما في التخزين الصغير هو الحقيقة: صورة لا مسودة لها تُحذف
let db: Promise<IDBDatabase> | null = null;
const openDb = () => (db ||= new Promise((ok, no) => {
  const r = indexedDB.open('midani', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
}));
async function photos<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const s = (await openDb()).transaction('photos', mode).objectStore('photos');
    return await new Promise<T>((ok, no) => { const r = run(s); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  } catch { return undefined; /* نافذة خاصة، أو قاعدة غير متاحة: تبقى البيانات دون الصورة */ }
}

type Kept = { day: string; photo: boolean; data: unknown };
const fresh = (k: Kept | null) => !!k && k.day === todayIso();

// صاحب الهاتف الآن: يُمحى ما لغيره، وما مضى يومه
export function draftUser(name: string) {
  if (user === name) return;
  user = name;
  for (const k of keys()) {
    if (k.startsWith(DRAFT) && !(k.startsWith(`${DRAFT}${user}:`) && fresh(read<Kept>(k)))) remove(k);
    if (k.startsWith(RECENT) && !k.startsWith(`${RECENT}${user}:`)) remove(k);
  }
  void sweep();
}
async function sweep() {
  for (const k of (await photos('readonly', (s) => s.getAllKeys())) || []) if (!read(String(k))) void photos('readwrite', (s) => s.delete(k));
}
// عند الخروج: كل شيء. وحين يُغلق قسم: المسودات
export function clearDrafts(recent = false) {
  for (const k of keys()) if (k.startsWith(DRAFT) || (recent && k.startsWith(RECENT))) remove(k);
  void sweep();
}

export type Draft<T> = {
  // ما وُجد عند فتح النموذج، أو null
  start: T | null;
  photo: () => Promise<string>;
  keep: (data: T, filled: boolean) => void;
  keepPhoto: (src: string) => void;
  hold: () => void;
  release: () => void;
  readonly held: boolean;
};

export function openDraft<T>(form: string): Draft<T> {
  const key = `${DRAFT}${user}:${form}`;
  const found = read<Kept>(key);
  const kept = fresh(found) ? found : null;
  let photo = !!kept?.photo;
  let held = false;
  let last: { data: T; filled: boolean } | null = null;
  const put = () => {
    if (held || !last) return;
    if (last.filled || photo) write(key, { day: todayIso(), photo, data: last.data }); else remove(key);
  };
  return {
    start: kept ? (kept.data as T) : null,
    async photo() {
      if (!photo) return '';
      const src = await photos<string>('readonly', (s) => s.get(key));
      if (!src) { photo = false; put(); }
      return src || '';
    },
    keep(data, filled) { last = { data, filled }; put(); },
    keepPhoto(src) { photo = true; put(); void photos('readwrite', (s) => s.put(src, key)); },
    hold() { held = true; remove(key); },
    release() { held = false; put(); },
    get held() { return held; },
  };
}

// ——— آخر من سجّل لهم: لا يُحفظ إلا بعد تسجيل ناجح ———
type Party = { id: string; name: string };
const RECENT_MAX = 5;
export const recentParties = (kind: 'customer' | 'vendor'): Party[] => read<Party[]>(`${RECENT}${user}:${kind}`) || [];
export function rememberParty(kind: 'customer' | 'vendor', p: Party) {
  write(`${RECENT}${user}:${kind}`, [{ id: p.id, name: p.name }, ...recentParties(kind).filter((x) => x.id !== p.id)].slice(0, RECENT_MAX));
}
