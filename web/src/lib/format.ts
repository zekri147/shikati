// صيغ العرض: المبالغ بفاصل مسافة للآلاف ووحدة DA، والتواريخ يوم/شهر/سنة بتوقيت الجزائر.

export function fmtAmount(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  const v = Number(n);
  const [whole, frac] = Math.abs(v).toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return (v < 0 ? '-' : '') + grouped + (frac === '00' ? '' : '.' + frac) + ' DA';
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

// وقت السجل مخزّن بتوقيت غرينتش؛ يُعرض بتوقيت الجزائر: DD/MM/YYYY HH:MM
export function fmtDateTime(utc: string): string {
  const d = new Date(utc.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return utc;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Algiers', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

// تاريخ مختصر في البطاقة: دون السنة إن كانت السنة الحالية
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const full = fmtDate(iso);
  return iso.slice(0, 4) === String(new Date().getFullYear()) ? full.slice(0, 5) : full;
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
export const sum = <T extends { amount: number }>(items: T[]) => round2(items.reduce((s, c) => s + c.amount, 0));
export const norm = (s: unknown) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

export function parseAmount(s: string): number | null {
  const v = Number(String(s || '').replace(/[\s ]/g, '').replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? round2(v) : null;
}

// ——— صيغ العدد بالعربية ———
// من 3 فأكثر: 3–10 جمع (شيكات)، و11–99 مفرد منصوب (شيكاً)، والمئات والألوف وما بعدها بواحد أو اثنين
// مفرد مجرور (100 شيك، 201 يوم)، وما بعدها بـ3–10 جمع (103 شيكات). المفرد المجرور هو المنصوب دون تنوينه
export function countNoun(n: number, few: string, many: string): string {
  const r = n % 100;
  if (n <= 10 || (r >= 3 && r <= 10)) return `${n} ${few}`;
  if (n >= 100 && r <= 2) return `${n} ${many.replace(/(اً|ًا)$/, '')}`;
  return `${n} ${many}`;
}
const word = (n: number, one: string, two: string, few: string, many: string) =>
  n === 1 ? one : n === 2 ? two : countNoun(n, few, many);

// عدد الشيكات: رفعاً (شيكان) أو جرّاً بعد «إيداع» (شيكين)
export const chequeWord = (n: number, gen = false) => word(n, 'شيك واحد', gen ? 'شيكين' : 'شيكان', 'شيكات', 'شيكاً');
// التحويلات البنكية (منذ 24/11/2026 تنتظر تحصيلها مع الشيكات)، وعدد مختلط منهما
export const transferWord = (n: number, gen = false) => word(n, 'تحويل واحد', gen ? 'تحويلين' : 'تحويلان', 'تحويلات', 'تحويلاً');
export function itemsWord(items: { transfer?: string }[], gen = false): string {
  const t = items.filter((x) => x.transfer).length;
  const c = items.length - t;
  if (!t) return chequeWord(c, gen);
  if (!c) return transferWord(t, gen);
  return `${chequeWord(c, gen)} و${transferWord(t, gen)}`;
}
// للشيك الصادر: النوع بدل اسم البنك
export const outWord = (items: { kind: string }[]) => itemsWord(items.map((o) => ({ transfer: o.kind === 'transfer' ? '1' : undefined })));
export const customersWord = (n: number) => word(n, 'زبون واحد', 'زبونان', 'زبائن', 'زبوناً');
export const invoicesWord = (n: number) => word(n, 'فاتورة واحدة', 'فاتورتان', 'فواتير', 'فاتورة');
export const daysWord = (n: number) => word(n, 'يوماً واحداً', 'يومين', 'أيام', 'يوماً');

export function daysText(n: number): string {
  if (n === 0) return 'اليوم';
  if (n === 1) return 'منذ يوم';
  if (n === 2) return 'منذ يومين';
  return 'منذ ' + countNoun(n, 'أيام', 'يوماً');
}

// مدة بالأيام دون «منذ»: يوم واحد، يومان، 9 أيام، 17 يوماً
export function daysCount(n: number): string {
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومان';
  return countNoun(n, 'أيام', 'يوماً');
}

export function relTime(ts: number): string {
  const m = Math.floor((Date.now() - ts) / 60_000);
  if (m < 1) return 'الآن';
  if (m === 1) return 'منذ دقيقة';
  if (m === 2) return 'منذ دقيقتين';
  if (m <= 10) return `منذ ${m} دقائق`;
  if (m < 60) return `منذ ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h === 1) return 'منذ ساعة';
  if (h === 2) return 'منذ ساعتين';
  if (h <= 10) return `منذ ${h} ساعات`;
  if (h < 24) return `منذ ${h} ساعة`;
  return h < 48 ? 'منذ يوم' : 'منذ يومين';
}

// ——— التاريخ مكتوباً بالعربية: لا يلتبس اليوم بالشهر مهما كانت لغة الهاتف ———
const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
// أسماء الأشهر كما تُكتب في الجزائر
const MONTHS = ['جانفي', 'فيفري', 'مارس', 'أفريل', 'ماي', 'جوان', 'جويلية', 'أوت', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

export function isoAddDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

// «السبت 7 نوفمبر»، والسنة إن لم تكن الحالية
export function longDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso || '')) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const year = String(y) === todayIso().slice(0, 4) ? '' : ' ' + y;
  return `${WEEKDAYS[wd]} ${d} ${MONTHS[m - 1]}${year}`;
}

// الحرفان الأولان من اسم الزبون، دون الشكل القانوني (SARL وEURL…)
const LEGAL = new Set(['SARL', 'EURL', 'SPA', 'SNC', 'ETS', 'STE', 'STÉ', 'EI', 'SA']);
export const initials = (name: string) => {
  const w = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((x) => x && !LEGAL.has(x.toUpperCase()));
  return (w.slice(0, 2).map((x) => x[0]).join('') || name.slice(0, 1)).toUpperCase();
};

export const newRequestId = () =>
  crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

// اسم من زوهو داخل جملة عربية: معزول الاتجاه، وإلا انقلب القوس في آخره
// والشرطة في «Cash Box – Amine» لا تنفصل عن كلمتيها في آخر السطر
export const tie = (t: string) => t.replace(/ ([–-]) /g, '\u00a0$1\u00a0');
export const iso = (t: string) => `\u2068${tie(t)}\u2069`;
