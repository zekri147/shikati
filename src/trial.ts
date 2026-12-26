// نسخة التجربة (26/12/2026، بموافقة ZEKRI): تطبيق ثانٍ بقاعدته، يقرأ بيانات زوهو الحقيقية ولا يكتب فيها شيئاً.
// القفل الأول هنا: كل كتابة تعبر zohoRequest أو zohoUpload (zoho.ts)، فتعود برفض صريح قبل أن يخرج أي طلب.
// الرفض الصريح تعرفه كل العمليات: لا يبقى شيك مقفلاً ولا «بانتظار التحقق».
// القفل الثاني في زوهو نفسه: رمز تجديد بصلاحيات القراءة وحدها (TRIAL.md).
import type { Env } from './env';

export const TRIAL_TEXT = 'نسخة تجربة: لم يُكتب شيء في زوهو.';

export const isTrial = (env: Env) => env.TRIAL === '1';

// ما تعود به كل كتابة في نسخة التجربة، بشكل رفض زوهو
export const trialRefusal = () => ({ status: 403, data: { code: -1, message: TRIAL_TEXT } });

// عنوان نسخة التجربة بإعداد نسخة العمل: لا يُخدَم أي طلب حتى يُصحَّح النشر، لأن القاعدة المربوطة قد تكون قاعدة العمل
export const trialMisconfigured = (env: Env, host: string) => /(^|[.-])trial([.-]|$)/.test(host) && !isTrial(env);
