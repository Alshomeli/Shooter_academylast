export function NotFound({ lang }: { lang: 'ar' | 'en' }) {
  const ar = lang === 'ar';
  return (
    <main lang={lang} dir={ar ? 'rtl' : 'ltr'} className="mx-auto max-w-xl space-y-4 p-8 text-center">
      <h1 className="text-2xl font-bold">{ar ? 'الصفحة غير موجودة' : 'Page not found'}</h1>
      <p>{ar ? 'الرابط غير صحيح أو تغيّر مكان الصفحة.' : 'The link is invalid, or the page has moved.'}</p>
      <a className="inline-block font-bold underline" href={ar ? '/' : '/?lang=en'}>{ar ? 'العودة للرئيسية' : 'Back to home'}</a>
    </main>
  );
}
