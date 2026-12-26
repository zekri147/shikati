// شريط ثابت في أعلى كل صفحة من نسخة التجربة، حتى لا تختلط بنسخة العمل. ومكانه محجوز فوق الصفحة في index.css
export function TrialBar() {
  return (
    <div id="trial-bar" role="note" className="fixed inset-x-0 top-0 z-30 bg-trial pt-[env(safe-area-inset-top)] text-ink-black">
      <p className="m-0 flex h-7 items-center justify-center px-4 text-sm font-semibold">نسخة تجربة: لا يُكتب شيء في زوهو</p>
    </div>
  );
}
