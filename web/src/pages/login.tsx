import { useEffect, useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { loginWithPasskey, passkeyOnDevice, passkeySupported } from '@/lib/passkey';
import { Button } from '@/components/ui/button';
import { Field, Input, PasswordInput } from '@/components/ui/input';
import { Footer, FormError, PageTop } from '@/components/shell';
import { api, errText } from '@/lib/api';
import { clearCaches } from '@/lib/cache';

export function AuthCard({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      {/* ميداني 2.0: الشعار والعنوان على لوح أسود بزاوية مقطوعة، ثم النموذج مباشرة على الصفحة دون صندوق */}
      <PageTop bare title={title} sub={sub} />
      <main className="mx-auto w-[calc(100%-32px)] max-w-[400px] flex-1 pt-6">
        {children}
      </main>
      <Footer />
    </div>
  );
}

export function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // زر البصمة يظهر فقط على هاتف فُعّلت عليه، فلا يحيّر من لم يفعّلها
  const [bio, setBio] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  useEffect(() => { if (passkeyOnDevice()) passkeySupported().then(setBio); }, []);

  async function bioLogin() {
    setError('');
    setBioBusy(true);
    const r = await loginWithPasskey();
    if (r.ok) { clearCaches(); location.href = '/'; return; }
    setBioBusy(false);
    if (r.error) setError(r.error);
    if (!passkeyOnDevice()) setBio(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) { setError('أدخل اسم المستخدم والرمز السري.'); return; }
    setBusy(true);
    try {
      await api('/api/login', { method: 'POST', body: { username: username.trim(), password }, noRedirect: true });
      // بيانات مستخدم سابق على هذا الجهاز لا تبقى
      clearCaches();
      location.href = '/';
    } catch (ex) {
      setError(errText(ex));
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <AuthCard title="ميداني" sub="شيكات العملاء وتحصيلهم، لمندوبي إيلوناك.">
      {bio ? (
        <>
          <Button variant="primary" size="lg" className="mb-2" disabled={bioBusy} onClick={bioLogin}>
            <Fingerprint aria-hidden className="size-6" />{bioBusy ? 'جارٍ التحقق…' : 'الدخول بالبصمة'}
          </Button>
          <p className="mb-2 mt-0 text-center text-sm text-muted">أو بالاسم والرمز السري:</p>
        </>
      ) : null}
      <form onSubmit={submit} noValidate>
        <Field label="اسم المستخدم">
          <Input id="username" name="username" enterKeyHint="next" autoComplete="username" autoCapitalize="none" spellCheck={false} dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="الرمز السري">
          <PasswordInput id="password" name="password" autoComplete="current-password" dir="ltr" enterKeyHint="go" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <FormError>{error}</FormError>
        <Button id="login-btn" type="submit" variant={bio ? "plain" : "primary"} size="lg" disabled={busy}>{busy ? "جارٍ الدخول…" : "دخول"}</Button>
      </form>
      <a className="mt-2 flex min-h-11 items-center justify-center text-center text-base text-muted underline" href="/help">طريقة التثبيت على الهاتف والاستعمال</a>
    </AuthCard>
  );
}
