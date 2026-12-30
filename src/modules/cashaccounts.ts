// الحسابات التي يحوّل إليها المدير النقد من صندوق أو خزنة، أو يأخذه منها (بموافقة ZEKRI يوم 30/12/2026).
// الاسم كما في زوهو دون ترجمة: إن تغيّر هناك فغيّره هنا. لا يُضاف حساب إلا بطلبه.
// خارج القائمة عمداً: حسابات اليورو، والحسابات القديمة، ورأس المال، وبنك الورشة.
export interface CashAccount { id: string; title: string; group: string; bank?: boolean }

const GROUPS: [string, [string, string][]][] = [
  ['الشركاء', [
    ['7418406000001453651', 'Partner Current Account – Amin'],
    ['7418406000001453916', 'Partner Current Account – Azzeddine (Drawings – Azzeddine)'],
    ['7418406000001453932', 'Partner Current Account – Bouras Mohamed (Drawings – Bouras Mohamed)'],
    ['7418406000000362790', 'Partner Current Account – Elouaret Omar (Drawings – ELOUARET OMAR)'],
    ['7418406000001453924', 'Partner Current Account – Mama Zilouka (Drawings – Mama Zilouka)'],
    ['7418406000001453896', 'Partner Current Account – Mustapha (Drawings – Mustapha)'],
    ['7418406000001453904', 'Partner Current Account – Smail'],
    ['7418406000001453876', 'Partner Current Account – Zakaria (Drawings – Zakaria)'],
    ['7418406000001380096', 'Partner Advance – Amine (Masarif Amine)'],
    ['7418406000001380296', 'Partner Advance – Azzedine (Masarif Azzedine)'],
    ['7418406000001380108', 'Partner Advance – Mustapha (Masarif Mustapha)'],
    ['7418406000001380510', 'Partner Advance – Omar (Masarif Omar)'],
    ['7418406000001380080', 'Partner Advance – Smail (Masarif Smail)'],
    ['7418406000001380088', 'Partner Advance – Zakaria (Masarif Zakaria)'],
  ]],
  ['صندوق تقرت', [['7418406000003134728', 'Cash – Touggourt (CAISSE TOUGGOURT)']]],
  ['الأجور', [
    ['7418406000007147056', 'Salary Payable – Brahim (SALAIRE BRAHIM)'],
    ['7418406000005389022', 'Salary Payable – Samir'],
    ['7418406000004453131', 'Salary Payable – Yacine (SALAIRE YACINE)'],
    ['7418406000013708095', 'Meal Allowance Payable – Yacine (CUISINE YACINE)'],
  ]],
  ['البنوك', [
    ['7418406000000261404', 'Bank – AGB'],
    ['7418406000000261410', 'Bank – CPA'],
    ['7418406000000903878', 'Bank Ammar Rostomia'],
  ]],
  ['ديون وسلف', [
    ['7418406000001658003', 'Self Liabilities'],
    ['7418406000008889198', 'Bouras Alhadi'],
    ['7418406000000864007', 'Advance – Ihsan (SELF IHSAN)'],
  ]],
  ['الزكاة والصدقة', [
    ['7418406000001472842', 'Zakat Payable – Mustapha (ZAKAT-MUSTAPHA)'],
    ['7418406000001472858', 'Zakat Payable – Omar (ZAKAT-OMAR)'],
    ['7418406000001472890', 'Zakat Payable – Smail (ZAKAT-SMAIL)'],
    ['7418406000001472850', 'Zakat Payable – Zakaria (ZAKAT-ZAKARIA)'],
    ['7418406000001101145', 'Sadaka Payable (ELO-DONATION)'],
  ]],
  ['الإيجار المسبق', [
    ['7418406000013740002', 'Prepaid Rent – Algiers Showroom (PREPAID RENT ALGER)'],
    ['7418406000013694028', 'Prepaid Rent – El Eulma Showroom (PREPAID RENT SHOWROOM EULMA)'],
    ['7418406000013725051', 'Prepaid Rent – El Eulma Warehouse (PREPAID RENT OUANAS)'],
  ]],
];

export const CASH_ACCOUNTS: CashAccount[] = GROUPS.flatMap(([group, list]) => list.map(([id, title]) => ({ id, title, group, ...(group === 'البنوك' ? { bank: true } : {}) })));
export const cashAccount = (id: string) => CASH_ACCOUNTS.find((a) => a.id === id);
