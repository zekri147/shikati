import type { Env } from '../env';

// ما خرج من الصندوق ولم يظهر في رصيده بعد: تسليم أو مصروف ينتظر، أو قيد الكتابة، أو لم تُعرف نتيجته.
// كل تسليم ومصروف يُفحص بهذا المجموع، فلا يُصرف المبلغ نفسه مرتين.
const OPEN = "('waiting', 'pending', 'unknown')";
const WRITING = "('pending', 'unknown')";
// ‎box وid: مكان الصندوق ومعرّف الطلب المستثنى في الأمر، مثل ‎?1
const sum = (states: string, box: string, id: string) =>
  `(SELECT COALESCE(SUM(amount), 0) FROM cash_handovers WHERE from_box = ${box} AND request_id != ${id} AND state IN ${states})` +
  ` + (SELECT COALESCE(SUM(amount), 0) FROM cash_expenses WHERE box = ${box} AND request_id != ${id} AND state IN ${states})`;

// المجموع نفسه داخل إدخال ذرّي
export const heldSql = (box: string, id: string) => sum(OPEN, box, id);

const round2 = (n: number) => Math.round(n * 100) / 100;
const read = async (env: Env, states: string, box: string, except: string) =>
  round2((await env.DB.prepare(`SELECT ${sum(states, '?1', '?2')} AS s`).bind(box, except).first<number>('s')) || 0);

export const heldOf = (env: Env, box: string) => read(env, OPEN, box, '');
// عند الكتابة نفسها: ما هو قيد الكتابة في عملية أخرى. المنتظر حُسب حين سُجّل كل منها
export const writingOf = (env: Env, box: string, except: string) => read(env, WRITING, box, except);

// العمليات المعلّقة في صندوق الموظف: تمنع إغلاق القسم (admin.ts) وتغيير صاحب الصندوق أو نوعه (boxaccess.ts)
export async function boxOpen(env: Env, boxes: string[]): Promise<{ handovers: number; expenses: number }> {
  if (!boxes.length) return { handovers: 0, expenses: 0 };
  const ours = '(SELECT value FROM json_each(?1))';
  const r = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM cash_handovers WHERE (from_box IN ${ours} OR to_box IN ${ours}) AND state IN ${OPEN}) AS handovers, ` +
    `(SELECT COUNT(*) FROM cash_expenses WHERE box IN ${ours} AND state IN ${OPEN}) AS expenses`).bind(JSON.stringify(boxes)).first<{ handovers: number; expenses: number }>();
  return r || { handovers: 0, expenses: 0 };
}
