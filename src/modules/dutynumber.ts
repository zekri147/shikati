// رقم الشيك محجوز لشيك ضرائب أو كناس (dutycheque.ts): يفحصه أيضاً شيك المورد (outcheque.ts وoutedit.ts)، فدفتر البنك واحد.
// ملف مستقل حتى لا تستورد الوحدات بعضها في حلقة.
export const FREE = "('failed', 'deleted')";
export const dutyTaken = (bank: string, chq: string) => `SELECT state FROM duty_cheques WHERE bank = ${bank} AND cheque_number = ${chq} AND state NOT IN ${FREE}`;
