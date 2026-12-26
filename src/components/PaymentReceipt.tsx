import { Printer } from 'lucide-react';
import type { Lang, Parent, Player, Settings, Subscription, Transaction } from '@/types';
import { paymentMethodLabel } from '@/lib/i18n';
import { receiptAmountInWords } from '@/lib/receipt-amount-words';

type Props = {
  subscription: Subscription;
  transactions: Transaction[];
  players: Player[];
  parents: Parent[];
  settings?: Settings | null;
  lang: Lang;
  officialReceiptNumber?: number;
  onClose: () => void;
};

export function PaymentReceipt({ subscription, transactions, players, parents, settings, lang, officialReceiptNumber, onClose }: Props) {
  const ar = lang === 'ar';
  const player = players.find((p) => p.id === subscription.playerId);
  const parent = parents.find((p) => p.id === player?.parentId);
  const tx = transactions.find((t) => t.subscriptionId === subscription.id);
  const rawReference = tx?.id || subscription.id;
  const number = officialReceiptNumber != null
    ? `SA-${String(officialReceiptNumber).padStart(6, '0')}`
    : rawReference.replace(/^txn-/, '').slice(0, 12).toUpperCase();
  const date = tx?.transactionDate || subscription.paidAt?.slice(0, 10) || '-';
  const payer = subscription.parentNameSnapshot || tx?.parentNameSnapshot || parent?.name || player?.parentName || player?.name || '-';
  const method = subscription.paymentMethod || 'cash';
  const methodChecks = [
    { key: 'cash', labelAr: 'نقداً', labelEn: 'Cash', checked: method === 'cash' },
    { key: 'benefit', labelAr: 'بنفت / تحويل', labelEn: 'Benefit / Transfer', checked: ['benefit', 'benefitpay', 'bank_transfer'].includes(method) },
    { key: 'card', labelAr: 'بطاقة', labelEn: 'Card', checked: method === 'card' },
  ];
  const brandName = settings?.name?.trim() || 'SHOOTER ACADEMY';
  const academyLogo = '/شعار_أكاديمية_شوتر_ثلاثي_الأبعاد copy 2.png';
  const fixedAmount = subscription.amount.toFixed(3);
  const playerName = subscription.playerNameSnapshot || tx?.playerNameSnapshot || player?.name || subscription.playerId;
  const phone = settings?.phone?.trim() || '32287776';
  const email = settings?.email?.trim() || 'shooter.academy.bh@gmail.com';
  return (
    <div className="receipt-overlay fixed inset-0 z-50 bg-black/50 p-4 overflow-y-auto" dir={ar ? 'rtl' : 'ltr'}>
      <div className="receipt-print-root shooter-receipt-sheet w-full max-w-3xl mx-auto bg-white rounded-lg shadow-xl">
        <div className="receipt-content shooter-receipt text-slate-900" dir="ltr">
          <header className="shooter-receipt-header">
            <img src={academyLogo} alt={brandName} />
            <div className="shooter-receipt-brand">
              <span lang="ar" dir="rtl">أكاديمية شوتر لكرة القدم</span>
              <strong>SHOOTER ACADEMY BAHRAIN</strong>
            </div>
            <div className="shooter-receipt-badge"><span lang="ar">فاتورة</span><strong>RECEIPT</strong></div>
          </header>
          <div className="shooter-receipt-contacts">
            <span>CR: 99710-1</span><span>PHONE: {phone}</span><span>EMAIL: {email}</span>
          </div>
          <div className="shooter-receipt-body">
            <img className="shooter-receipt-watermark" src={academyLogo} alt="" aria-hidden="true" />
            <div className="shooter-receipt-numbers">
              <Field en="No." ar="الرقم" value={number} />
              <Field en="Date" ar="التاريخ" value={date} />
            </div>
            <Field en="Received from" ar="استلمنا من" value={payer} />
            <Field en="Amount (BHD)" ar="المبلغ بالدينار البحريني" value={fixedAmount + ' BHD'} highlight />
            <Field en="Amount in words" ar="مبلغ وقدره كتابةً" value={receiptAmountInWords(fixedAmount, ar)} />
            <div className="shooter-receipt-method">
              <strong>Payment method</strong>
              <div className="shooter-receipt-options">
                {[methodChecks[1], methodChecks[0], methodChecks[2]].map((item) => (
                  <span key={item.key}>
                    <span className="shooter-receipt-check" aria-hidden="true">{item.checked ? '✓' : ''}</span>
                    {ar ? item.labelAr : item.labelEn}
                  </span>
                ))}
              </div>
              <span lang="ar" dir="rtl">طريقة الدفع</span>
            </div>
          </div>
          <div className="shooter-receipt-signatures">
            <div><span>Signature</span><span lang="ar" dir="rtl">التوقيع</span></div>
            <div><span>Receiver’s signature</span><span lang="ar" dir="rtl">توقيع المستلم</span></div>
          </div>
          <dl className="shooter-receipt-details" dir={ar ? 'rtl' : 'ltr'}>
            <div><dt>{ar ? 'عن اللاعب:' : 'For player:'}</dt><dd dir="auto">{playerName}</dd></div>
            <div><dt>{ar ? 'البيان:' : 'For:'}</dt><dd>{ar ? 'سداد اشتراك الأكاديمية' : 'Academy subscription payment'}</dd></div>
            <div><dt>{ar ? 'فترة الاشتراك:' : 'Subscription period:'}</dt><dd dir={ar ? 'rtl' : 'ltr'}>
              {ar ? <>من <bdi dir="ltr">{subscription.startDate}</bdi> إلى <bdi dir="ltr">{subscription.endDate}</bdi></>
                : <>{subscription.startDate} - {subscription.endDate}</>}
            </dd></div>
            <div><dt>{ar ? 'طريقة الدفع:' : 'Payment method:'}</dt><dd>{paymentMethodLabel(method, lang)}</dd></div>
            <div><dt>{ar ? 'مرجع العملية:' : 'Transaction reference:'}</dt><dd dir="ltr">{rawReference}</dd></div>
            {settings?.address && <div><dt>{ar ? 'العنوان:' : 'Address:'}</dt><dd dir="auto">{settings.address}</dd></div>}
          </dl>
        </div>
        <div className="receipt-no-print flex justify-end gap-2 p-4 border-t">
          <button onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-100 text-sm font-bold">{ar ? 'إغلاق' : 'Close'}</button>
          <button onClick={() => {
            document.body.classList.add('receipt-printing');
            const cleanup = () => document.body.classList.remove('receipt-printing');
            window.addEventListener('afterprint', cleanup, { once: true });
            window.print();
            window.setTimeout(cleanup, 1500);
          }} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-red-700 text-white text-sm font-bold"><Printer className="h-4 w-4"/>{ar ? 'طباعة' : 'Print'}</button>
        </div>
      </div>
    </div>
  );
}
function Field({ en, ar, value, highlight = false }: { en: string; ar: string; value: string; highlight?: boolean }) {
  return (
    <div className={highlight ? 'shooter-receipt-field shooter-receipt-amount' : 'shooter-receipt-field'}>
      <strong>{en}</strong>
      <span className="shooter-receipt-value" dir="auto">{value}</span>
      <span lang="ar" dir="rtl">{ar}</span>
    </div>
  );
}
