import { useCallback, useEffect, useRef, useState } from 'react';
import { Send, Copy, CheckCircle2, Unplug } from 'lucide-react';
import { db } from '@/lib/store';
import type { Lang } from '@/types';

type Connection = { telegram_user_code: string; role: string; linked_at: string; last_seen_at: string; is_active: boolean };

export function TelegramLinkCard({ lang }: { lang: Lang }) {
  const isAr = lang === 'ar';
  const [pending, setPending] = useState<{code: string; expires: number} | null>(null);
  const code = pending?.code ?? '';
  const [expired, setExpired] = useState(false);
  const [checking, setChecking] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const latestCheck = useRef<symbol>();
  const [connection, setConnection] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    const request = Symbol();
    latestCheck.current = request;
    setChecking(true);
    try {
      const result = await db.getTelegramConnection();
      if (request !== latestCheck.current) return;
      setConnection(result);
      setUnavailable(false);
      if (result?.is_active) {
        setPending(null);
        setExpired(false);
        setError('');
      }
    } catch {
      if (request === latestCheck.current) setUnavailable(true);
    } finally {
      if (request === latestCheck.current) setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => { latestCheck.current = undefined; };
  }, [refresh]);

  useEffect(() => {
    if (busy) return;
    const resume = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [busy, refresh]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => {
      setPending(null);
      setExpired(true);
      void refresh();
    }, Math.max(0, pending.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [pending, refresh]);

  const generate = async () => {
    if (busy || checking || unavailable) return;
    const expires = Date.now() + 10 * 60_000;
    setBusy(true); setError(''); setCopied(false); setExpired(false); setPending(null);
    try { setPending({code: await db.createTelegramLinkCode(), expires}); }
    catch { setError(isAr ? 'تعذر إنشاء رمز الربط لهذا الحساب.' : 'Could not create a link code for this account.'); }
    finally { setBusy(false); }
  };
  const copy = async () => {
    if (!pending || pending.expires <= Date.now()) return;
    try {
      await navigator.clipboard.writeText(`/link ${code}`);
      setCopied(true);
      setError('');
    } catch {
      setError(isAr ? 'انسخ الأمر الظاهر يدويًا وأرسله في المحادثة الخاصة.' : 'Copy the displayed command manually and send it in the private chat.');
    }
  };
  const disconnect = async () => {
    if (!confirm(isAr ? 'هل تريد فصل Telegram عن حسابك؟ ستحتاج رمز ربط جديد لإعادة الاتصال.' : 'Disconnect Telegram? You will need a new link code to reconnect.')) return;
    setBusy(true); setError('');
    try {
      if (!await db.disconnectTelegram()) throw new Error('Disconnect not confirmed');
      const result = await db.getTelegramConnection();
      if (result?.is_active) throw new Error('Connection still active');
      setConnection(result);
      setPending(null);
    }
    catch { setError(isAr ? 'تعذر فصل Telegram الآن.' : 'Could not disconnect Telegram.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="rounded-2xl border border-sky-200 dark:border-sky-900 bg-sky-50/70 dark:bg-sky-950/20 p-4">
      <div className="flex items-start gap-3">
        <Send className="h-5 w-5 text-sky-600 shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="font-black text-sm">{isAr ? 'Telegram التشغيلي' : 'Operations Telegram'}</p>
          <div className="mt-2 text-xs" aria-live="polite">
            {checking ? (isAr ? 'جارٍ التحقق من الربط…' : 'Checking connection…') : (
              <>
                {unavailable && <span>{isAr ? 'تعذر التحقق من حالة الربط. ' : 'Connection status unavailable. '}</span>}
                {expired && <span>{isAr ? 'انتهت صلاحية الرمز. ' : 'The code has expired. '}</span>}
                <button type="button" disabled={busy} onClick={refresh} className="font-bold text-sky-800 underline dark:text-sky-300">
                  {isAr ? 'تحقق من حالة الربط' : 'Check connection'}
                </button>
              </>
            )}
          </div>
          {unavailable ? null : connection?.is_active ? (
            <>
              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                <span className="rounded-full bg-brand-100 text-brand-800 px-2.5 py-1 font-bold">{isAr ? '● متصل' : '● Connected'}</span>
                <code className="rounded-full bg-white dark:bg-slate-900 border px-2.5 py-1">{connection.telegram_user_code}</code>
                <span className="text-slate-500 px-1 py-1">{isAr ? (connection.role === 'manager' ? 'مدير' : connection.role === 'parent' ? 'ولي أمر' : connection.role === 'receptionist' ? 'موظف استقبال' : connection.role === 'accountant' ? 'محاسب' : connection.role === 'coach' ? 'مدرب' : 'غير معروف') : connection.role}</span>
              </div>
              <p className="text-xs text-slate-500 mt-2">{isAr ? 'آخر استخدام:' : 'Last used:'} {new Date(connection.last_seen_at).toLocaleString(isAr ? 'ar-BH' : 'en-BH')}</p>
              {connection.role === 'manager' && <p className="mt-2 text-xs">
                {isAr ? 'فصل هذا الربط لا يوقف تنبيهات الإدارة المفعّلة بشكل مستقل.' : 'Separately configured manager alerts remain active after disconnecting this link.'}
              </p>}
              <button type="button" disabled={busy || checking} onClick={disconnect} className="mt-3 rounded-xl border border-red-200 text-red-700 px-3 py-2 text-xs font-bold flex items-center gap-1">
                <Unplug className="h-4 w-4" />{isAr ? 'فصل Telegram' : 'Disconnect Telegram'}
              </button>
            </>
          ) : (
            <>
              <p className="text-xs text-slate-500 mt-1">{isAr ? 'أنشئ الرمز، ثم انسخ الأمر وأرسله في محادثتك الخاصة مع بوت شوتر. ارجع هنا للتحقق من الربط. الرمز صالح لعشر دقائق ولمرة واحدة.' : 'Send the copied command in your private chat with Shooter, then return here to check the connection. The code expires in 10 minutes and works once.'}</p>
              {!code ? (
                <button type="button" disabled={busy || checking} onClick={generate} className="mt-3 rounded-xl bg-sky-600 text-white px-4 py-2 text-xs font-bold disabled:opacity-50">
                  {busy ? (isAr ? 'جارٍ الإنشاء...' : 'Generating...') : (isAr ? 'إنشاء رمز الربط' : 'Generate link code')}
                </button>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <code dir="ltr" className="rounded-xl bg-white dark:bg-slate-900 border px-3 py-2 font-black tracking-widest">/link {code}</code>
                  <button type="button" onClick={copy} className="rounded-xl border px-3 py-2 text-xs font-bold flex items-center gap-1">
                    {copied ? <CheckCircle2 className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ' : 'Copy')}
                  </button>
                  <button type="button" onClick={generate} disabled={busy || checking} className="text-xs underline text-slate-500">{isAr ? 'رمز جديد' : 'New code'}</button>
                </div>
              )}
            </>
          )}
          <a href="https://t.me/Shooteracademy_bot" target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-sky-700 px-4 text-xs font-bold text-white hover:bg-sky-800">
            {isAr ? 'فتح بوت شوتر' : 'Open Shooter bot'}
          </a>
          {connection?.is_active && <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
            {isAr ? 'اكتب «مساعدة» في المحادثة لعرض الأوامر المتاحة حسب صلاحياتك.' : 'Send /help in the chat to see the commands available for your role.'}
          </p>}
          {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        </div>
      </div>
    </div>
  );
}
