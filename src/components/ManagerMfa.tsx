import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { normalizeOtp } from '@/lib/manager-mfa';
import type { Lang } from '@/types';

const primary = 'rounded-xl bg-brand-600 px-4 py-3 text-sm font-bold text-white hover:bg-brand-500 disabled:opacity-50';
const secondary = 'rounded-xl border border-slate-300 px-4 py-3 text-sm font-bold disabled:opacity-50';
const input = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-center text-slate-900';

function CodeForm({ lang, factorId, onVerified, onCancel, cancelLabel }: {
  lang: Lang; factorId: string; onVerified?: () => void; onCancel: () => void; cancelLabel: string;
}) {
  const ar = lang === 'ar';
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const valid = /^[0-9]{6}$/.test(code);
  async function verify(event: FormEvent) {
    event.preventDefault();
    if (busy || !valid) return;
    setBusy(true);
    setFailed(false);
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
      if (error) throw error;
      // The app re-reads the user and session on MFA_CHALLENGE_VERIFIED.
      onVerified?.();
    } catch {
      setFailed(true);
    } finally {
      setCode('');
      setBusy(false);
    }
  }
  return <form className="space-y-3" onSubmit={verify}>
    <label className="block text-sm font-bold">
      {ar ? 'رمز تطبيق التحقق من 6 أرقام' : '6-digit authenticator code'}
      <input dir="ltr" className={input + ' mt-2 tracking-widest'} inputMode="numeric" autoComplete="one-time-code"
        placeholder="000000" value={code} required disabled={busy} onChange={e => setCode(normalizeOtp(e.target.value))} />
    </label>
    {failed && <p role="alert" className="text-sm text-red-600">{ar ? 'تعذر التحقق. جرّب الرمز التالي من التطبيق.' : 'Verification failed. Try the next code in your app.'}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={primary} disabled={!valid || busy}>{ar ? 'تحقق' : 'Verify'}</button>
      <button className={secondary} type="button" disabled={busy} onClick={onCancel}>{cancelLabel}</button>
    </div>
  </form>;
}

export function ManagerChallenge({ lang, factorIds, onLogout, onVerified }: {
  lang: Lang; factorIds: string[]; onLogout: () => void; onVerified?: () => void;
}) {
  const ar = lang === 'ar';
  const [index, setIndex] = useState(0);
  const logout = ar ? 'تسجيل الخروج' : 'Sign out';
  return <main className="flex min-h-screen items-center justify-center bg-slate-950 p-4" dir={ar ? 'rtl' : 'ltr'}>
    <section className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 text-slate-900 shadow-xl">
      <ShieldCheck className="h-9 w-9 text-brand-600" />
      <h1 className="text-xl font-black">{ar ? 'التحقق بخطوتين' : 'Two-step verification'}</h1>
      {factorIds.length > 1 && <select className={input} aria-label={ar ? 'التطبيق' : 'Authenticator'} value={index} onChange={e => setIndex(Number(e.target.value))}>
        {factorIds.map((id, i) => <option key={id} value={i}>{ar ? 'التطبيق' : 'Authenticator'} {i+1}</option>)}
      </select>}
      {factorIds[index] ? <CodeForm key={factorIds[index]} lang={lang} factorId={factorIds[index]} onVerified={onVerified} onCancel={onLogout} cancelLabel={logout} />
        : <button className={secondary} onClick={onLogout}>{logout}</button>}
      <p className="text-sm text-slate-600">{ar ? 'إذا فقدت الوصول إلى التطبيق، تواصل مع مسؤول النظام لاستعادة الوصول.' : 'Contact the system administrator if you lose access to your authenticator.'}</p>
    </section>
  </main>;
}

type Setup = { id: string; qr: string; secret: string };

export function ManagerEnrollment({ lang, enrolled }: { lang: Lang; enrolled: boolean }) {
  const ar = lang === 'ar';
  const [setup, setSetup] = useState<Setup | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function start() {
    if (busy || enrolled) return;
    setFailed(false);
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp', issuer: 'Shooter Academy', friendlyName: 'Shooter ' + Date.now(),
      });
      if (error) throw error;
      const svg = data.totp.qr_code.replace(/^data:image\/svg\+xml;utf-8,/, '');
      setSetup({ id: data.id, qr: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), secret: data.totp.secret });
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  function cancel() {
    if (!setup) return;
    setSetup(null);
    // Only the pending factor created here can be cancelled.
    void supabase.auth.mfa.unenroll({ factorId: setup.id }).catch(() => undefined);
  }
  return <section className="space-y-3 rounded-2xl bg-white p-6 text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white">
    <h2 className="flex items-center gap-2 font-black"><ShieldCheck className="h-5 w-5" />{ar ? 'التحقق بخطوتين لحسابي' : 'Two-step verification for my account'}</h2>
    {enrolled ? <p role="status" className="font-bold text-emerald-700 dark:text-emerald-400">{ar ? 'مفعّل على حسابك' : 'Enabled on your account'}</p>
      : setup ? <div className="max-w-md space-y-4 text-sm">
        <p>{ar ? 'امسح الرمز بتطبيق التحقق، ثم أدخل الرمز المؤقت. لا تشارك الصورة أو المفتاح مع أي شخص.' : 'Scan with your authenticator and enter the temporary code. Keep the image and key private.'}</p>
        <img className="mx-auto w-60 max-w-full bg-white p-2" alt={ar ? 'رمز ربط تطبيق التحقق' : 'Authenticator setup QR'} src={setup.qr} />
        <details><summary className="cursor-pointer">{ar ? 'إظهار مفتاح الإدخال اليدوي' : 'Show manual setup key'}</summary>
          <code dir="ltr" className="block break-all py-2">{setup.secret}</code>
        </details>
        <CodeForm lang={lang} factorId={setup.id} onVerified={() => setSetup(null)} onCancel={cancel} cancelLabel={ar ? 'إلغاء' : 'Cancel'} />
      </div> : <>
        <p className="text-sm">{ar ? 'بعد التفعيل سيطلب الموقع رمز التطبيق عند تسجيل الدخول. احتفظ بإمكانية الوصول إلى تطبيقك عند تغيير الهاتف.' : 'After setup, the site will ask for a code at sign-in. Keep access to your authenticator when changing phones.'}</p>
        <button type="button" disabled={busy} onClick={start} className={primary}>{ar ? 'ربط تطبيق التحقق' : 'Set up authenticator'}</button>
      </>}
    {failed && <p role="alert">{ar ? 'تعذر بدء الربط. حدّث الصفحة وحاول مجددًا.' : 'Could not start setup. Refresh and try again.'}</p>}
  </section>;
}
