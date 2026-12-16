import { useEffect, useMemo, useState } from 'react';
import { TrendingUp, Trophy, Brain, Target, Activity, FileText, Lightbulb, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { Player, Team, Staff, Match, Training, Transaction, Subscription, Tournament, Parent, Attendance, PlayerEvaluation, Lang, Role } from '@/types';
import { PageHeader } from '@/components/ui';
import { AIOperationsPanel } from '@/components/AIOperationsPanel';
import { ChatGPTIntegrationStatus } from '@/components/ChatGPTIntegrationStatus';
import { tr } from '@/lib/i18n';
import { fetchDocumentedPlayerIds } from '@/lib/uploads';

interface AICenterProps {
  players: Player[];
  subscriptions: Subscription[];
  transactions: Transaction[];
  staff: Staff[];
  teams: Team[];
  matches: Match[];
  trainings: Training[];
  tournaments: Tournament[];
  parents: Parent[];
  attendance: Attendance[];
  evaluations: PlayerEvaluation[];
  activeRole: Role;
  canShowMunqidh: boolean;
  onRefresh: () => Promise<void>;
  lang: Lang;
}

export function AICenter({ players, subscriptions, transactions, matches, trainings, evaluations, activeRole, canShowMunqidh, lang, onRefresh }: AICenterProps) {
  const t = tr(lang);
  const openMunqidh = () => window.dispatchEvent(new Event('shooter:open-munqidh'));
  const [documentedIds, setDocumentedIds] = useState<string[] | null>(null);
  useEffect(() => {
    let active = true;
    setDocumentedIds(null);
    if (activeRole === 'manager' || activeRole === 'receptionist') {
      fetchDocumentedPlayerIds().then(ids => { if (active) setDocumentedIds(ids); }).catch(() => { if (active) setDocumentedIds(null); });
    }
    return () => { active = false; };
  }, [activeRole]);
  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <PageHeader title={t.aiCenter} subtitle="مساعد ذكي لتحليل بيانات الأكاديمية واتخاذ القرارات">
        {canShowMunqidh && <button type="button" onClick={openMunqidh} className="rounded-xl bg-teal-700 px-4 py-2 text-white">{lang === 'ar' ? 'المنقذ الذكي' : 'Smart Munqidh'}</button>}
      </PageHeader>

      <AIInsights players={players} subscriptions={subscriptions} transactions={transactions} matches={matches} trainings={trainings} documentedIds={documentedIds} evaluations={evaluations} currency={t.currency} />

      <ChatGPTIntegrationStatus lang={lang} />

      <AIOperationsPanel activeRole={activeRole} lang={lang} subscriptions={subscriptions} players={players} evaluations={evaluations} trainings={trainings} matches={matches} onCompleted={onRefresh} />

      {canShowMunqidh && <button type="button" onClick={openMunqidh} className="w-full rounded-xl bg-teal-700 p-4 text-white font-bold">
        {lang === 'ar' ? 'افتح المنقذ الذكي للمحادثة' : 'Open Smart Munqidh chat'}
      </button>}
    </div>
  );
}

function AIInsights({ players, subscriptions, transactions, matches, trainings, documentedIds, evaluations, currency }: {
  players: Player[]; subscriptions: Subscription[]; transactions: Transaction[]; matches: Match[]; trainings: Training[]; documentedIds: string[] | null; evaluations: PlayerEvaluation[]; currency: string;
}) {
  const insights = useMemo(() => {
    const net = transactions.filter((tx) => tx.type === 'revenue').reduce((s, tx) => s + tx.amount, 0) - transactions.filter((tx) => tx.type === 'expense').reduce((s, tx) => s + tx.amount, 0);
    const totalSubs = subscriptions.length;
    const collectionRate = totalSubs > 0 ? Math.round((subscriptions.filter((s) => s.status === 'paid').length / totalSubs) * 100) : 0;
    const completed = matches.filter((m) => m.result !== 'scheduled');
    const winRate = completed.length > 0 ? Math.round((matches.filter((m) => m.result === 'win').length / completed.length) * 100) : 0;
    const covered = new Set(documentedIds);
    const withDocs = players.filter(player => covered.has(player.id)).length;
    const docCoverage = players.length > 0 ? Math.round((withDocs / players.length) * 100) : 0;
    const published = evaluations.filter((ev) => ev.status === 'published');
    const byPlayer = new Map<string, PlayerEvaluation[]>();
    published.forEach((ev) => byPlayer.set(ev.playerId, [...(byPlayer.get(ev.playerId) || []), ev]));
    const latest = Array.from(byPlayer.values()).map((items) => {
      const sorted = [...items].sort((a, b) => a.evaluationDate.localeCompare(b.evaluationDate));
      return sorted[sorted.length - 1];
    });
    const progressHistory = Array.from(byPlayer.values()).filter((items) => items.length >= 2).length;
    const today = new Date().toISOString().slice(0, 10);
    const reassessmentDue = latest.filter((ev) => ev.reassessmentDate && ev.reassessmentDate <= today).length;
    const alerts: { icon: typeof AlertTriangle; text: string; level: 'warning' | 'success' | 'info' }[] = [];
    const unpaidAmount = subscriptions.filter((s) => s.status === 'unpaid').reduce((s, sub) => s + sub.amount, 0);
    if (unpaidAmount > 0) alerts.push({ icon: AlertTriangle, text: `${subscriptions.filter((s) => s.status === 'unpaid').length} اشتراك متأخر بقيمة ${unpaidAmount.toLocaleString()} ${currency}`, level: 'warning' });
    if (net < 0) alerts.push({ icon: AlertTriangle, text: `الوضع المالي سلبي بـ ${Math.abs(net).toLocaleString()} ${currency}`, level: 'warning' });
    else if (net > 0) alerts.push({ icon: CheckCircle2, text: `فائض مالي ${net.toLocaleString()} ${currency}`, level: 'success' });
    if (winRate >= 60 && completed.length > 0) alerts.push({ icon: Trophy, text: `معدل فوز ممتاز ${winRate}%`, level: 'success' });
    else if (winRate < 40 && completed.length > 0) alerts.push({ icon: AlertTriangle, text: `معدل الفوز منخفض ${winRate}%`, level: 'warning' });
    if (documentedIds !== null && players.length > 0 && docCoverage < 50) alerts.push({ icon: FileText, text: `${players.length - withDocs} لاعب بدون مستندات`, level: 'info' });
    if (reassessmentDue > 0) alerts.push({ icon: AlertTriangle, text: `${reassessmentDue} إعادة تقييم لاعب مستحقة`, level: 'warning' });
    if (trainings.length === 0) alerts.push({ icon: Lightbulb, text: 'لا توجد تدريبات مسجلة', level: 'info' });
    return { net, collectionRate, winRate, docCoverage, progressHistory, reassessmentDue, alerts };
  }, [players, subscriptions, transactions, matches, trainings, documentedIds, evaluations, currency]);

  const alertStyles = {
    warning: 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800/30 text-amber-700 dark:text-amber-400',
    success: 'bg-brand-50 dark:bg-brand-900/20 border-brand-200 dark:border-brand-800/30 text-brand-700 dark:text-brand-400',
    info: 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800/30 text-blue-700 dark:text-blue-400',
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 p-4 sm:p-5 shadow-sm">
      <div className="flex items-center gap-2 mb-4">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand-500 to-brand-600 text-white flex items-center justify-center"><Brain className="h-4 w-4" /></div>
        <div><h3 className="text-sm font-black text-slate-900 dark:text-white">رؤى ذكية فورية</h3><p className="text-[11px] text-slate-400">تحليل آلي لبيانات الأكاديمية</p></div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 mb-4">
        <InsightCard icon={TrendingUp} label="صافي الحركة المالية" value={`${insights.net >= 0 ? '+' : ''}${insights.net.toLocaleString()}`} unit={currency} color={insights.net >= 0 ? 'emerald' : 'red'} />
        <InsightCard icon={Target} label="نسبة الاشتراكات المدفوعة" value={`${insights.collectionRate}%`} color={insights.collectionRate >= 70 ? 'emerald' : 'amber'} />
        <InsightCard icon={Trophy} label="معدل الفوز" value={`${insights.winRate}%`} color={insights.winRate >= 50 ? 'emerald' : 'amber'} />
        {documentedIds !== null && <InsightCard icon={FileText} label="تغطية المستندات" value={`${insights.docCoverage}%`} color={insights.docCoverage >= 70 ? 'emerald' : 'blue'} />}
        <InsightCard icon={TrendingUp} label="سجلات التطور" value={insights.progressHistory.toString()} color="blue" />
        <InsightCard icon={AlertTriangle} label="إعادة تقييم مستحقة" value={insights.reassessmentDue.toString()} color={insights.reassessmentDue > 0 ? 'amber' : 'emerald'} />
      </div>
      {insights.alerts.length > 0 && (
        <div className="space-y-2">
          {insights.alerts.slice(0, 4).map((alert, i) => {
            const Icon = alert.icon;
            return <div key={i} className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-xs font-semibold ${alertStyles[alert.level]}`}><Icon className="h-4 w-4 shrink-0" /><span>{alert.text}</span></div>;
          })}
        </div>
      )}
    </div>
  );
}

function InsightCard({ icon: Icon, label, value, unit, color }: { icon: typeof Activity; label: string; value: string; unit?: string; color: 'emerald' | 'red' | 'amber' | 'blue' }) {
  const colors = { emerald: 'text-brand-600 dark:text-brand-400', red: 'text-red-600 dark:text-red-400', amber: 'text-amber-600 dark:text-amber-400', blue: 'text-blue-600 dark:text-blue-400' };
  return (
    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
      <div className="flex items-center gap-1.5 mb-1"><Icon className={`h-3.5 w-3.5 ${colors[color]}`} /><span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">{label}</span></div>
      <p className={`text-base sm:text-lg font-black ${colors[color]}`}>{value}{unit && <span className="text-[10px] font-bold text-slate-400 ms-1">{unit}</span>}</p>
    </div>
  );
}
