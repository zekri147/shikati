// افتتاحية الشعار: مرة واحدة عند كل فتح للتطبيق، لا عند العودة إليه ولا بين صفحاته. ولمسة في أي مكان تتخطاها.
// ملف عادي في رأس الصفحة، فيعمل قبل أول رسم. وإن لم يعمل تبقى الافتتاحية مخفية، فلا تحجب التطبيق أبداً.
(() => {
  const root = document.documentElement;
  try {
    if (sessionStorage.getItem('shikati-intro')) return;
    sessionStorage.setItem('shikati-intro', '1');
  } catch { return; }
  root.classList.add('intro');
  const end = () => root.classList.remove('intro', 'intro-skip');
  const skip = (e) => {
    if (!root.classList.contains('intro')) return;
    e.preventDefault();
    e.stopPropagation();
    root.classList.add('intro-skip');
    setTimeout(end, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300);
  };
  addEventListener('click', skip, true);
  addEventListener('keydown', skip, true);
  addEventListener('animationend', (e) => { if (e.animationName === 'intro-out') end(); });
  // مع «تقليل الحركة» يظهر الشعار ثابتاً ثانية واحدة. والمهلة الطويلة احتياط إن لم يصل خبر نهاية الحركة
  setTimeout(end, matchMedia('(prefers-reduced-motion: reduce)').matches ? 1000 : 5000);
})();
