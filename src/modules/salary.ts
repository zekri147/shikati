import type { Env } from '../env';
import { creditOf } from './personal';

// راتب سمير (بموافقة ZEKRI يوم 1/1/2027): يدفعه أمين أو إسماعيل من صندوقه.
// مصروف على ما علينا له (Salary Payable – Samir، 421-02) لا على مصاريف الأجور: الراتب نفسه يُقيَّد في زوهو أول كل شهر.
// رصيد الحساب هو ما بقي له، وهو حدّ الدفع دون موافقة. التسجيل والموافقة والقفل في cashexpense.ts، ولا كتابة هنا.

export const SALARY = { kind: 'راتب سمير', account: '7418406000005389022' };
// بالصندوق لا باسم المستخدم، كالمصروف الشخصي: Amine وSmail
const PAYERS = new Set(['7418406000000000361', '7418406000000260478']);
export const paysSalary = (box: string): boolean => PAYERS.has(box);

export const owedToSamir = (env: Env) => creditOf(env, SALARY.account, 'حساب الراتب');
