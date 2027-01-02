// الصندوق المختار لمن معه أكثر من صندوق (2/1/2027، بموافقة ZEKRI). يُرسل مع كل طلب للقسم (X-Box)، والخادم يفحص أنه له.
// في ذاكرة الصفحة وحدها: من حدّث الصفحة في وسط نموذج يُطلب منه أن يختار من جديد، فلا يُسجَّل في صندوق غير الذي يقصده.
export type MyBox = { id: string; title: string };
let now: MyBox | null = null;
export const myBox = () => now;
export const setMyBox = (b: MyBox | null) => { now = b; };
// مسودة كل صندوق وحدها
export const boxForm = (form: string) => (now ? `${form}:${now.id}` : form);
