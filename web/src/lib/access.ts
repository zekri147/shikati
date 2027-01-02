import { countNoun } from './format';

// كلمات الأذونات في شاشات «الإدارة»: الموظفون والصناديق والحسابات
export const BRANCH: Record<string, string> = { ALGER: 'الجزائر', 'EL EULMA': 'العلمة' };
export const BRANCHES = Object.entries(BRANCH).map(([value, label]) => ({ value, label }));
export const peopleWord = (n: number) => (n === 1 ? 'موظف واحد' : n === 2 ? 'موظفان' : countNoun(n, 'موظفين', 'موظفاً'));
