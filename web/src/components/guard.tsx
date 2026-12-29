import * as React from 'react';
import { CloudOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { HOME } from '@/lib/places';

// شاشة تعطّلت: بطاقة بزرّين بدل صفحة بيضاء، وسطر في سجل المدير. لا يُعاد أي طلب
export class Guard extends React.Component<{ children: React.ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(e: unknown) {
    const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    api('/api/client-error', { method: 'POST', body: { message, where: location.hash }, noRedirect: true }).catch(() => { /* دون اتصال أو دخول */ });
  }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-[760px] flex-col justify-center px-4 py-8">
        <h1 className="m-0 text-2xl font-bold">تعطّلت هذه الشاشة</h1>
        <p className="mb-6 mt-2 text-base text-muted">ما سجّلته من قبل محفوظ. إن كنت في وسط تسجيل، فتحقق منه في القائمة قبل أن تعيده. وإن تكرر العطل فأخبر المدير.</p>
        <Button variant="primary" size="lg" onClick={() => location.reload()}>افتح الشاشة من جديد</Button>
        <Button size="lg" className="mt-2" onClick={() => { location.hash = HOME; location.reload(); }}>إلى الرئيسية</Button>
      </main>
    );
  }
}

const watch = (cb: () => void) => {
  window.addEventListener('online', cb); window.addEventListener('offline', cb);
  return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); };
};

// الهاتف بلا شبكة: سطر ثابت فوق أزرار الشاشة يقول ما يُرى وما لا يُفعل، ويختفي حين تعود
export function OfflineBar() {
  const off = React.useSyncExternalStore(watch, () => !navigator.onLine);
  return (
    <div role="status">
      {off ? (
        <p className="offline-bar fixed inset-x-0 z-20 m-0 flex min-h-10 items-center justify-center gap-2 bg-bar px-4 pb-[calc(8px+env(safe-area-inset-bottom))] pt-2 text-center text-sm font-semibold text-white bottom-[var(--fixed-bottom,0px)]">
          <CloudOff aria-hidden className="size-4.5 flex-none" />بلا إنترنت: ترى آخر ما حُفظ، ولا تسجيل الآن
        </p>
      ) : null}
    </div>
  );
}
