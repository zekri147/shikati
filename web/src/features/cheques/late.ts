// أيام التأخر: عدد واحد للإشعار ولعلامة «متأخر» على الشيك (29/12/2026، بموافقة ZEKRI)، يحدده المدير من «إعدادات الإشعارات».
// يصل مع قائمة الشيكات. وتأخر التحصيل في البنك ثابت على 7 أيام، كما في الخادم.
export let LATE_DAYS = 7;
export const COLLECT_LATE_DAYS = 7;
export const setLate = (d: { late_days?: number } | null | undefined) => { if (d?.late_days) LATE_DAYS = d.late_days; };
