// يوقف النشر الآلي إن كان التطبيق أو الفرع في كلاود فلير غير المقصود بهذا الأمر.
// كلاود فلير يفرض اسم التطبيق المربوط على wrangler (WRANGLER_CI_OVERRIDE_NAME) مهما كان الإعداد:
// فأمر نسخة العمل على تطبيق التجربة كان سيربطه بقاعدة العمل. خارج النشر الآلي لا يفعل شيئاً.
//   node scripts/ci-guard.mjs <اسم التطبيق> <الفرع>
import { readFileSync } from 'node:fs';

const [worker, branch] = process.argv.slice(2);
const stop = (m) => { console.error('ci-guard: ' + m); process.exit(1); };
const name = process.env.WRANGLER_CI_OVERRIDE_NAME;
const ref = process.env.WORKERS_CI_BRANCH;
if (name && name !== worker) stop(`هذا الأمر لتطبيق ${worker}، والتطبيق المربوط هو ${name}.`);
if (ref && ref !== branch) stop(`هذا الأمر للفرع ${branch}، والفرع الحالي هو ${ref}.`);

const dbId = (f) => readFileSync(f, 'utf8').match(/^database_id = "([^"]+)"/m)?.[1];
if (worker === 'midani-trial') {
  const id = dbId('wrangler.trial.toml');
  if (!id || /^0{8}-/.test(id)) stop('اكتب معرّف قاعدة التجربة في wrangler.trial.toml أولاً (TRIAL.md).');
  if (id === dbId('wrangler.toml')) stop('معرّف قاعدة التجربة هو معرّف قاعدة العمل نفسه.');
}
