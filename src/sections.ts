import type { Env, User } from './env';
import { HttpError } from './http';

// إذن كل قسم لكل موظف (26/12/2026، بطلب ZEKRI): درجتان فقط، مفتوح أو مغلق، من «المستخدمون» في الإدارة.
// في الجدول user_sections: وجود السطر يعني مفتوح. المدير له كل الأقسام دائماً، و«الإدارة» له وحده، و«حسابي» للجميع.
// قسم جديد: أضفه هنا وفي places.ts بالاسم نفسه، فيبدأ مغلقاً لكل الموظفين. لا تضفه إلى DEFAULT_OPEN دون قرار ZEKRI.
export const SECTIONS = { cheques: 'شيكات الزبائن', transfers: 'تحويلات الزبائن', customers: 'ديون الزبائن', vendors: 'للموردين', box: 'الصندوق' } as const;
export type Section = keyof typeof SECTIONS;
export const SECTION_IDS = Object.keys(SECTIONS) as Section[];
export const isSection = (s: unknown): s is Section => typeof s === 'string' && Object.hasOwn(SECTIONS, s);

// ما يُفتح لحساب مندوب جديد، كما كان قبل الأذونات
const DEFAULT_OPEN: Section[] = ['cheques', 'transfers', 'customers'];

// الأقسام المفتوحة في عمود واحد مفصول بفاصلة، لكل استعلام يقرأ المستخدم. ‎`u` اسم جدول المستخدمين فيه
export const sectionsSql = (u: string) => `(SELECT GROUP_CONCAT(section) FROM user_sections WHERE user_id = ${u}.id) AS sections`;

type Holder = Pick<User, 'role' | 'sections'>;
export const can = (user: Holder, s: Section) => user.role === 'admin' || (user.sections || '').split(',').includes(s);
export const sectionsOf = (user: Holder) => SECTION_IDS.filter((s) => can(user, s));

// يرفض الطلب إن لم يُفتح للمستخدم أي قسم من المذكورة
export function requireSection(user: Holder, ...any: Section[]): void {
  if (any.some((s) => can(user, s))) return;
  throw new HttpError(403, `قسم «${SECTIONS[any[0]]}» غير مفتوح لك. اطلب من المدير فتحه.`);
}

// مع إنشاء الحساب في الدفعة نفسها (batch): حساب المندوب لا يبقى دون أقسامه
export const openDefaults = (env: Env, username: string) => env.DB.prepare(
  "INSERT OR IGNORE INTO user_sections (user_id, section) SELECT u.id, s.value FROM users u, json_each(?) s WHERE u.username = ? AND u.role = 'rep'",
).bind(JSON.stringify(DEFAULT_OPEN), username);
