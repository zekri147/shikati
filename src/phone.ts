// أرقام هواتف الزبائن من زوهو، بصيغة دولية لروابط الاتصال وواتساب.

// ‏+213-0561765718 أو 0561765718 تصبح 213561765718
export function intlPhone(raw: string | undefined): string {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('2130')) d = '213' + d.slice(4);
  else if (d.startsWith('0') && d.length === 10) d = '213' + d.slice(1);
  else if (d.length === 9 && /^[567]/.test(d)) d = '213' + d;
  return /^\d{11,15}$/.test(d) ? d : '';
}

// رقم الوصل بواتساب: أول رقم محمول. الثابت الجزائري لا واتساب له، فيختار الموظف الزبون في واتساب نفسه
export const whatsappPhone = (c: { mobile?: string; phone?: string } | undefined) =>
  [intlPhone(c?.mobile), intlPhone(c?.phone)].find((p) => p && (!p.startsWith('213') || /^213[567]\d{8}$/.test(p))) || '';
