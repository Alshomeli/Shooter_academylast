import { ListNumber } from '@/components/ListNumber';
import { supabase } from '@/lib/supabase';
import { PreplatformCoverage } from '@/components/PreplatformCoverage';
import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ClipboardList, Search, Eye, Clock, CheckCircle2, XCircle,
  AlertTriangle, ChevronRight, ChevronLeft, Loader2, Users,
  FileText, Camera, User, Shield, Trophy, Info, Trash2,
} from 'lucide-react';
import type { Lang, Role, Team, Player, RegistrationApplication, RegistrationStatus } from '@/types';
import { Badge, Modal, ConfirmDialog, PageHeader, EmptyState, StatCard } from '@/components/ui';
import { tr } from '@/lib/i18n';
import { BASE_MONTHLY_FEE_BHD } from '@/lib/family-payment';
import { readChildFeeOverrides, saveManagerChildFee } from '@/lib/family-payment-db';
import {
  fetchAllApplications, reviewApplication, approveApplication,
  finalizePlayer, getSignedUrl, errorMessage, deleteRegistrationApplication,
} from '@/lib/registration';

interface Props {
  lang: Lang;
  activeRole: Role;
  startAtPending?: boolean;
  teams: Team[];
  players: Player[];
  onRefresh: () => Promise<void>;
}

const STATUS_CONFIGS: Record<RegistrationStatus, { color: 'slate' | 'amber' | 'blue' | 'emerald' | 'red'; icon: typeof Clock }> = {
  draft: { color: 'slate', icon: FileText },
  pending: { color: 'amber', icon: Clock },
  under_review: { color: 'blue', icon: Eye },
  needs_info: { color: 'amber', icon: AlertTriangle },
  approved: { color: 'emerald', icon: CheckCircle2 },
  rejected: { color: 'red', icon: XCircle },
};

const maskCpr = (v?: string) => v && v.length > 4 ? '***' + v.slice(-4) : v || '—';

export function RegistrationAdmin({ lang, activeRole, startAtPending, teams, players, onRefresh }: Props) {
  const t = tr(lang);
  const isAr = lang === 'ar';

  const [apps, setApps] = useState<RegistrationApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [selectedApp, setSelectedApp] = useState<RegistrationApplication | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>(() => activeRole === 'manager' && startAtPending ? 'pending' : 'all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ type: string; id: string } | null>(null);
  const [deleteAppId, setDeleteAppId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');

  // Assignment state
  const [assignData, setAssignData] = useState<Record<string, { teamId: string; position: string; jerseyNumber: number }>>({});

  // Photo URLs
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});

  const loadApps = useCallback(async (afterSaved = false) => {
    if (activeRole !== 'manager') return [];
    setLoading(true);
    try {
      const data = await fetchAllApplications();
      setApps(data); setError('');
      return data;
    } catch (e) {
      if (afterSaved) {
        setError('');
        setActionNotice(lang === 'ar' ? 'تم حفظ القرار، لكن تعذر تحديث القائمة. حدّث الصفحة لعرض الحالة الجديدة؛ لا حاجة لإعادة القرار.' : 'Decision saved, but the list could not refresh. Refresh the page to see the new status; do not repeat the action.');
      } else setError(errorMessage(e, lang === 'ar'));
      return null;
    }
    finally { setLoading(false); }
  }, [activeRole, lang]);

  useEffect(() => {
    void loadApps();
    const refreshVisible = () => { if (document.visibilityState === 'visible') void loadApps(); };
    const timer = setInterval(refreshVisible, 60000);
    window.addEventListener('focus', refreshVisible);
    return () => { clearInterval(timer); window.removeEventListener('focus', refreshVisible); };
  }, [loadApps]);

  useEffect(() => {
    if (!selectedApp) return;
    let cancelled = false;
    setPhotoUrls({});
    const refresh = async () => {
      const results = await Promise.allSettled(selectedApp.documents.map(async doc => [doc.storagePath, await getSignedUrl(doc.storagePath)] as const));
      if (cancelled) return;
      setPhotoUrls(Object.fromEntries(results.flatMap(r => r.status === 'fulfilled' ? [r.value] : [])));
      if (results.some(r => r.status === 'rejected')) setError(lang === 'ar' ? 'تعذر تحميل بعض الملفات الخاصة. أعد فتح الطلب للمحاولة.' : 'Some private files could not be loaded. Reopen the application to retry.');
    };
    void refresh(); const timer = setInterval(() => void refresh(), 240000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [selectedApp, lang]);

  const statusLabel = (status: RegistrationStatus): string => {
    const map: Record<string, string> = {
      draft: t.regStatusDraft, pending: t.regStatusPending,
      under_review: t.regStatusUnderReview, needs_info: t.regStatusNeedsInfo,
      approved: t.regStatusApproved, rejected: t.regStatusRejected,
    };
    return map[status] || status;
  };

  const regTypeLabel = (rt: string): string =>
    rt === 'initial_onboarding' ? t.regTypeOnboardingShort : t.regTypeNewShort;

  /* ---- Counts ---- */
  const counts = useMemo(() => {
    const c: Record<string, number> = { pending: 0, under_review: 0, needs_info: 0, approved: 0, rejected: 0 };
    for (const a of apps) c[a.status] = (c[a.status] || 0) + 1;
    return c;
  }, [apps]);

  /* ---- Filtered ---- */
  const filtered = useMemo(() => {
    return apps.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (typeFilter !== 'all' && a.registrationType !== typeFilter) return false;
      const date = a.createdAt.slice(0, 10);
      if (dateFrom && date < dateFrom) return false;
      if (dateTo && date > dateTo) return false;
      if (search) {
        const q = search.toLowerCase();
        if (!a.parentName.toLowerCase().includes(q) && !a.parentPhone.includes(q)) return false;
      }
      return true;
    });
  }, [apps, statusFilter, typeFilter, search, dateFrom, dateTo]);

  /* ---- Actions ---- */
  const handleAction = async (type: string, appId: string) => {
    if (actionLoading || activeRole !== 'manager') return;
    setActionLoading(true); setError(''); setActionNotice('');
    try {
      if ((type === 'needs_info' || type === 'rejected') && !reviewNotes.trim()) throw new Error(isAr ? 'اكتب سبب القرار لولي الأمر.' : 'Add a reason for the parent.');
      if (type === 'approved') await approveApplication(appId);
      else if (type === 'under_review' || type === 'needs_info' || type === 'rejected') await reviewApplication(appId, type, reviewNotes.trim());
      else throw new Error('Unknown registration action.');
      setActionNotice(isAr ? 'تم حفظ القرار بنجاح.' : 'Decision saved successfully.');
      setReviewNotes(''); setConfirmAction(null);
      const updated = await loadApps(true);
      if (updated && selectedApp?.id === appId) setSelectedApp(updated.find(a => a.id === appId) || null);
      setReviewNotes(''); setConfirmAction(null);
      try { await onRefresh(); }
      catch { setActionNotice(isAr ? 'تم حفظ القرار، لكن تعذر تحديث بيانات الشاشة. حدّث الصفحة دون إعادة القرار.' : 'Decision saved, but screen data could not refresh. Refresh without repeating the action.'); }
    } catch (e) { setError(errorMessage(e, isAr)); throw e; }
    finally { setActionLoading(false); }
  };

  const handleFinalize = async (playerId: string) => {
    const data = assignData[playerId];
    if (actionLoading || activeRole !== 'manager') return;
    setActionLoading(true); setError('');
    try {
      await finalizePlayer(playerId, data?.teamId || '', data?.position || '', data?.jerseyNumber || 0);
      await onRefresh();
      const updated = await loadApps();
      if (updated && selectedApp) setSelectedApp(updated.find(a => a.id === selectedApp.id) || null);
    } catch (e) { setError(errorMessage(e, isAr)); }
    finally { setActionLoading(false); }
  };

  const setAssign = (playerId: string, field: string, value: string | number) => {
    setAssignData((prev) => ({
      ...prev,
      [playerId]: { ...prev[playerId], [field]: value } as typeof prev[string],
    }));
  };

  const handleDeleteApp = async () => {
    if (!deleteAppId || actionLoading || activeRole !== 'manager') return;
    setActionLoading(true); setError('');
    try {
      await deleteRegistrationApplication(deleteAppId);
      if (selectedApp?.id === deleteAppId) setSelectedApp(null);
      setDeleteAppId(null);
      await loadApps();
      await onRefresh();
    } catch (e) { setError(errorMessage(e, isAr)); }
    finally { setActionLoading(false); }
  };

  /* ---- Guard ---- */
  if (activeRole !== 'manager') {
    return (
      <div className="space-y-5" dir={isAr ? 'rtl' : 'ltr'}>
        <PageHeader title={t.registrationAdmin} subtitle="" />
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 p-10 text-center">
          <Info className="h-8 w-8 text-red-500 mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-700 dark:text-slate-300">{t.insufficientPermissions}</p>
        </div>
      </div>
    );
  }

  const inputCls = 'w-full bg-slate-50 dark:bg-slate-800 text-sm py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500/50 text-slate-800 dark:text-white';

  return (
    <div className="space-y-5" dir={isAr ? 'rtl' : 'ltr'}>
      <PageHeader
        title={t.registrationAdmin}
        subtitle={isAr ? `${apps.length} طلب تسجيل` : `${apps.length} registration requests`}
      />

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard icon={<Clock className="h-5 w-5" />} label={t.regStatusPending} value={counts.pending} color="amber" />
        <StatCard icon={<Eye className="h-5 w-5" />} label={t.regStatusUnderReview} value={counts.under_review} color="blue" />
        <StatCard icon={<AlertTriangle className="h-5 w-5" />} label={t.regStatusNeedsInfo} value={counts.needs_info} color="amber" />
        <StatCard icon={<CheckCircle2 className="h-5 w-5" />} label={t.regStatusApproved} value={counts.approved} color="emerald" />
        <StatCard icon={<XCircle className="h-5 w-5" />} label={t.regStatusRejected} value={counts.rejected} color="red" />
      </div>

      <button onClick={() => void loadApps()} disabled={loading} className="text-sm font-bold text-brand-600">{isAr ? 'تحديث الطلبات' : 'Refresh applications'}</button>
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder={isAr ? 'بحث بالاسم أو الهاتف...' : 'Search by name or phone...'}
            className={`${inputCls} pr-10`}
          />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputCls} max-w-40`}>
          <option value="all">{t.regFilterAll}</option>
          <option value="pending">{t.regStatusPending}</option>
          <option value="under_review">{t.regStatusUnderReview}</option>
          <option value="needs_info">{t.regStatusNeedsInfo}</option>
          <option value="approved">{t.regStatusApproved}</option>
          <option value="rejected">{t.regStatusRejected}</option>
        </select>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={`${inputCls} max-w-48`}>
          <option value="all">{t.regFilterAll}</option>
          <option value="initial_onboarding">{t.regTypeOnboardingShort}</option>
          <option value="new_application">{t.regTypeNewShort}</option>
        </select>
      </div>

      <div className="flex flex-wrap gap-3">
        <label className="text-xs text-slate-500">{isAr ? 'من تاريخ' : 'From'}<input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className={inputCls} /></label>
        <label className="text-xs text-slate-500">{isAr ? 'إلى تاريخ' : 'To'}<input type="date" min={dateFrom} value={dateTo} onChange={e => setDateTo(e.target.value)} className={inputCls} /></label>
      </div>
      {actionNotice && <p role="status" className="text-sm text-slate-600 dark:text-slate-300 font-bold">{actionNotice}</p>}
      {error && <p role="alert" className="text-xs text-red-500 font-bold">{error}</p>}

      {/* List */}
      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-brand-500" /></div>
      ) : filtered.length === 0 ? (
        <EmptyState icon={<ClipboardList className="h-8 w-8" />} title={t.regNoApplications} />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((app, index) => {
            const cfg = STATUS_CONFIGS[app.status];
            const StatusIcon = cfg.icon;
            return (
              <button
                key={app.id}
                onClick={() => { setSelectedApp(app); setReviewNotes(''); setError(''); }}
                className="w-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 p-4 hover:shadow-md transition-shadow cursor-pointer text-right"
              >
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    <StatusIcon className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-black text-slate-900 dark:text-white truncate"><span className="me-1.5"><ListNumber index={index} lang={lang} /></span>{app.parentName}</p>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <Badge color={cfg.color}>{statusLabel(app.status)}</Badge>
                      <span className="text-[11px] text-slate-400">{regTypeLabel(app.registrationType)}</span>
                      <span className="text-[11px] text-slate-400">· {app.children.length} {isAr ? 'لاعب' : 'player(s)'}</span>
                    </div>
                  </div>
                  <div className="text-xs text-slate-400 shrink-0" dir="ltr">
                    {app.createdAt.substring(0, 10)}
                  </div>
                  {isAr ? <ChevronLeft className="h-4 w-4 text-slate-400 shrink-0" /> : <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Detail modal */}
      {selectedApp && (
        <Modal open onClose={() => { if (!actionLoading) setSelectedApp(null); }} title={t.regApplicationDetails} size="xl">
          {error && <p role="alert" className="text-sm text-red-600 mb-3">{error}</p>}
          <AppDetail
            onRefresh={onRefresh}
            app={selectedApp}
            lang={lang}
            teams={teams}
            players={players}
            photoUrls={photoUrls}
            assignData={assignData}
            actionLoading={actionLoading}
            reviewNotes={reviewNotes}
            setReviewNotes={setReviewNotes}
            onAction={(type) => {
              if (type === 'approved' || type === 'rejected') {
                setConfirmAction({ type, id: selectedApp.id });
              } else {
                void handleAction(type, selectedApp.id).catch(() => {});
              }
            }}
            onDelete={() => setDeleteAppId(selectedApp.id)}
            onFinalize={handleFinalize}
            onAssignChange={setAssign}
          />
        </Modal>
      )}

      {/* Confirm dialogs */}
      <ConfirmDialog
        open={confirmAction?.type === 'approved'}
        onClose={() => setConfirmAction(null)}
        onConfirm={async () => { if (confirmAction) await handleAction('approved', confirmAction.id); }}
        title={t.regApprove}
        message={t.regApproveConfirm}
        confirmLabel={t.regApprove}
      />
      <ConfirmDialog
        open={confirmAction?.type === 'rejected'}
        onClose={() => setConfirmAction(null)}
        onConfirm={async () => { if (confirmAction) await handleAction('rejected', confirmAction.id); }}
        title={t.regReject}
        message={t.regRejectConfirm}
        confirmLabel={t.regReject}
      />
      <ConfirmDialog
        open={!!deleteAppId}
        onClose={() => setDeleteAppId(null)}
        onConfirm={handleDeleteApp}
        title={t.regDeleteApp}
        message={deleteAppId && apps.find(a => a.id === deleteAppId)?.status === 'approved'
          ? (isAr ? 'هذا الطلب تمت الموافقة عليه مسبقاً. سيتم حذف سجل طلب التسجيل فقط. هل أنت متأكد؟' : 'This application has already been approved. Only the registration record will be deleted. Are you sure?')
          : t.regDeleteAppConfirm}
        confirmLabel={t.delete}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Application detail                                                 */
/* ------------------------------------------------------------------ */

function AppDetail({
  app, lang, teams, players, photoUrls, assignData, actionLoading, reviewNotes, setReviewNotes,
  onAction, onDelete, onFinalize, onAssignChange, onRefresh,
}: {
  onRefresh: () => Promise<void>;
  app: RegistrationApplication;
  lang: Lang;
  teams: Team[];
  players: Player[];
  photoUrls: Record<string, string>;
  assignData: Record<string, { teamId: string; position: string; jerseyNumber: number }>;
  actionLoading: boolean;
  reviewNotes: string;
  setReviewNotes: (v: string) => void;
  onAction: (type: string) => void;
  onDelete: () => void;
  onFinalize: (playerId: string) => void;
  onAssignChange: (playerId: string, field: string, value: string | number) => void;
}) {
  const t = tr(lang);
  const isAr = lang === 'ar';

  const inputCls = 'w-full bg-slate-50 dark:bg-slate-800 text-sm py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500/50 text-slate-800 dark:text-white';

  const feeActionError = useCallback((error: unknown): string => {
    const e = error && typeof error === 'object' ? error as { message?: unknown; code?: unknown } : null;
    const message = typeof e?.message === 'string' ? e.message : typeof error === 'string' ? error : '';
    if (message.includes('PARENT_EMAIL_IDENTITY_CONFLICT') || message.includes('PARENT_AUTH_IDENTITY_CONFLICT') ||
        message.includes('PARENT_IDENTITY_CONFLICT') || message.includes('Existing parent CPR is linked') ||
        (e?.code === '23505' && message.includes('uq_parents_email_lower'))) {
      return isAr ? 'توجد بيانات ولي أمر متعارضة مع سجل سابق. تحقق من الرقم الشخصي والبريد وحساب الدخول قبل الاعتماد.' :
        'Parent identity conflicts with an existing record. Verify CPR, email and login before approving.';
    }
    if (e?.code === '23505') return isAr ? 'يوجد سجل مكرر. راجع البيانات قبل الاعتماد.' : 'A duplicate record exists. Review the data before approval.';
    if (message.includes('Exemption reason required')) return isAr ? 'سبب الإعفاء مطلوب.' : 'An exemption reason is required.';
    if (message.includes('An overlapping subscription already exists')) return isAr ? 'يوجد اشتراك متداخل بالفعل.' : 'An overlapping subscription already exists.';
    if (e?.code === '42501') return isAr ? 'لا تملك صلاحية تنفيذ الإجراء.' : 'You are not authorized to perform this action.';
    return error instanceof Error ? error.message : (isAr ? 'تعذر إكمال الإجراء. راجع البيانات وحاول مرة أخرى.' : 'Unable to complete the action. Review the data and try again.');
  }, [isAr]);

  const [monthlyFees, setMonthlyFees] = useState<Record<string, number>>({});
  const [feeError, setFeeError] = useState('');
  const [savingFee, setSavingFee] = useState<string | null>(null);
  const [feeNotice, setFeeNotice] = useState('');
  const [exemptionReasons, setExemptionReasons] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    setFeeError(''); setFeeNotice('');
    readChildFeeOverrides(app.children.map(child => child.id))
      .then(fees => { if (alive) setMonthlyFees(fees); })
      .catch(error => { if (alive) setFeeError(feeActionError(error)); });
    return () => { alive = false; };
  }, [app.id, app.children, feeActionError]);
  const saveFee = async (childId: string) => {
    setFeeError(''); setFeeNotice(''); setSavingFee(childId);
    try {
      await saveManagerChildFee(childId, monthlyFees[childId] ?? BASE_MONTHLY_FEE_BHD);
      setFeeNotice(isAr ? 'تم حفظ الرسوم لهذا اللاعب.' : 'Player monthly fee saved.');
    } catch (error) { setFeeError(feeActionError(error)); }
    finally { setSavingFee(null); }
  };

  const issueFee = async (childId: string) => {
    if (savingFee) return;
    setFeeError(''); setFeeNotice(''); setSavingFee(childId);
    try {
      const fee = monthlyFees[childId];
      if (fee === undefined) throw new Error(isAr ? 'احفظ قرار الرسوم لهذا اللاعب أولاً.' : 'Save this player fee decision first.');
      await saveManagerChildFee(childId, fee);
      const { error } = await supabase.rpc('issue_registration_subscription', {
        p_child_id: childId,
        p_exemption_reason: fee === 0 ? (exemptionReasons[childId] || '').trim() : null,
      });
      if (error) throw error;
      setFeeNotice(fee === 0 ? (isAr ? 'تم إصدار الإعفاء وتفعيل اللاعب.' : 'Exemption issued and player activated.') : (isAr ? 'تم إصدار طلب الدفع وإشعار ولي الأمر.' : 'Payment request issued and parent notified.'));
      await onRefresh();
    } catch (error) { setFeeError(feeActionError(error)); }
    finally { setSavingFee(null); }
  };

  const approveAndIssue = async () => {
    if (savingFee || actionLoading) return;
    setFeeError(''); setFeeNotice(''); setSavingFee('all');
    try {
      const decisions: Record<string, {amount: number; reason: string | null}> = {};
      for (const child of app.children) {
        const amount = monthlyFees[child.id] ?? BASE_MONTHLY_FEE_BHD;
        if (!Number.isFinite(amount) || amount < 0 || amount > 25 || Math.round(amount * 1000) !== amount * 1000)
          throw new Error(isAr ? 'راجع مبلغ كل لاعب (0 إلى 25 د.ب).' : 'Check each player fee (BHD 0 to 25).');
        const reason = (exemptionReasons[child.id] || '').trim();
        if (amount === 0 && reason.length < 3)
          throw new Error(isAr ? 'سبب الإعفاء مطلوب لكل لاعب معفى.' : 'Exemption reason is required for each exempt player.');
        decisions[child.id] = { amount, reason: amount === 0 ? reason : null };
      }
      const { error } = await supabase.rpc('approve_registration_with_subscriptions', {
        p_application_id: app.id,
        p_decisions: decisions,
      });
      if (error) throw error;
      setFeeNotice(isAr ? 'تم اعتماد التسجيل وإصدار اشتراك لكل لاعب، بما فيهم المعفون.' : 'Registration approved and subscriptions issued for all children, including exemptions.');
      await onRefresh();
    } catch (error) { setFeeError(feeActionError(error)); }
    finally { setSavingFee(null); }
  };

  const regTypeLabel = app.registrationType === 'initial_onboarding' ? t.regTypeOnboardingShort : t.regTypeNewShort;
  const cfg = STATUS_CONFIGS[app.status];

  const docTypeLabel = (dt?: string): string => {
    if (!dt) return '';
    const map: Record<string, string> = {
      parent_cpr: t.regDocParentCpr, player_cpr: t.regDocPlayerCpr,
      passport: t.regDocPassport, birth_certificate: t.regDocBirthCert,
      medical_report: t.regDocMedical, other: t.regDocOther,
    };
    return map[dt] || dt;
  };

  const positions = [
    { value: 'حارس مرمى', label: isAr ? 'حارس مرمى' : 'Goalkeeper' },
    { value: 'مدافع', label: isAr ? 'مدافع' : 'Defender' },
    { value: 'خط وسط', label: isAr ? 'خط وسط' : 'Midfielder' },
    { value: 'مهاجم', label: isAr ? 'مهاجم' : 'Forward' },
  ];

  return (
    <div className="space-y-5 max-h-[75vh] overflow-y-auto">
      {/* Status + type */}
      <div className="flex items-center gap-3 flex-wrap">
        <Badge color={cfg.color}>{
          ({ draft: t.regStatusDraft, pending: t.regStatusPending, under_review: t.regStatusUnderReview, needs_info: t.regStatusNeedsInfo, approved: t.regStatusApproved, rejected: t.regStatusRejected })[app.status]
        }</Badge>
        <Badge color="blue">{regTypeLabel}</Badge>
        <span className="text-xs text-slate-400" dir="ltr">{app.createdAt.substring(0, 10)}</span>
      </div>

      {/* Parent info */}
      <Section title={t.regParentInfo} icon={<User className="h-4 w-4" />}>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <Dt label={t.regFullName} value={app.parentName} />
          <Dt label={t.regCpr} value={maskCpr(app.parentNationalId)} />
          <Dt label={t.regPhone} value={app.parentPhone} />
          <Dt label={t.regEmail} value={app.parentEmail} />
          {app.parentWhatsapp && <Dt label={t.regWhatsapp} value={app.parentWhatsapp} />}
          {app.parentNationality && <Dt label={t.regNationality} value={app.parentNationality} />}
          {app.parentOccupation && <Dt label={t.regOccupation} value={app.parentOccupation} />}
          {app.parentWorkplace && <Dt label={t.regWorkplace} value={app.parentWorkplace} />}
          {app.parentAddress && <Dt label={t.regAddress} value={app.parentAddress} />}
        </dl>
      </Section>

      {(feeError || feeNotice) && <p role="status" className="text-sm text-amber-700">{feeError || feeNotice}</p>}
      {/* Children */}
      <Section title={t.regChildrenInfo} icon={<Users className="h-4 w-4" />}>
        {app.children.map((child, index) => {
          const photoDoc = app.documents.find((d) => d.childId === child.id && d.fileCategory === 'photo');
          const photoUrl = photoDoc ? photoUrls[photoDoc.storagePath] : undefined;
          const childDocs = app.documents.filter((d) => d.childId === child.id && d.fileCategory === 'document');
          const assign = child.playerId ? assignData[child.playerId] : undefined;
          const activated = players.some(p => p.id === child.playerId && p.status === 'active' && p.teamId);
          const birthYear = child.birthDate?.slice(0, 4);
          const birthTeam = teams.find((tm) => tm.status !== 'inactive' && tm.categoryKind !== 'goalkeeper' && birthYear && new RegExp(`(^|[^0-9])${birthYear}([^0-9]|$)`).test(tm.name));
          const selectedTeam = birthTeam || (assign?.teamId ? teams.find((tm) => tm.id === assign.teamId) : undefined);

          return (
            <div key={child.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3 mb-3">
              <div className="flex items-start gap-3">
                {photoUrl ? (
                  <img src={photoUrl} alt="" className="w-16 h-16 rounded-xl object-cover shrink-0 border border-slate-200 dark:border-slate-700" />
                ) : (
                  <div className="w-16 h-16 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                    <Camera className="h-6 w-6 text-slate-400" />
                  </div>
                )}
                <div>
                  <p className="text-sm font-black text-slate-900 dark:text-white"><span className="me-1.5"><ListNumber index={index} lang={lang} /></span>{child.fullName}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {t.regChildCpr}: {maskCpr(child.nationalId)} · {t.regChildBirthDate}: {child.birthDate}
                  </p>
                  {child.bloodType && <p className="text-xs text-slate-400">{t.regChildBloodType}: {child.bloodType}</p>}
                  {child.notes && <p className="text-xs text-slate-400 mt-1">{t.regNotes}: {child.notes}</p>}
                </div>
              </div>

              <div id={`registration-fee-${child.id}`} className="flex flex-wrap items-end gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-slate-900">
                <label className="text-xs font-bold">
                  {isAr ? 'الرسوم الشهرية المعتمدة (د.ب)' : 'Approved monthly fee (BHD)'}
                  <input type="number" min="0" max="25" step="0.001" className="mt-1 block w-28 rounded border bg-white p-2 text-sm" value={monthlyFees[child.id] ?? BASE_MONTHLY_FEE_BHD} onChange={e => setMonthlyFees(previous => ({ ...previous, [child.id]: Number(e.target.value) }))} />
                </label>
                <button type="button" disabled={savingFee !== null} onClick={() => void saveFee(child.id)} className="rounded-lg bg-red-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
                  {savingFee === child.id ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ رسوم اللاعب' : 'Save player fee')}
                </button>
                <div className="flex flex-col gap-2"><label className="text-xs font-bold">{isAr ? 'سبب الإعفاء (مطلوب للمبلغ صفر)' : 'Exemption reason (required for zero amount)'}<input type="text" maxLength={1000} value={exemptionReasons[child.id] || ''} onChange={e => setExemptionReasons(v => ({ ...v, [child.id]: e.target.value }))} className="mt-1 block w-full rounded border bg-white p-2 text-sm" /></label>{app.status === 'approved' && child.playerId && <button type="button" disabled={savingFee !== null} onClick={() => void issueFee(child.id)} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">{isAr ? 'إصدار الاشتراك (للطلبات المعتمدة سابقاً)' : 'Issue subscription for previously approved registration'}</button>}</div>
                <p className="text-xs text-amber-900">{isAr ? 'احفظ الرسوم لكل لاعب، ثم أصدر طلب الدفع بعد قبول التسجيل. المبلغ صفر يتطلب سبب إعفاء.' : 'Save each player fee, then issue the payment request after approval. Zero requires an exemption reason.'}</p>
              </div>
              {app.status === 'approved' && child.playerId && <PreplatformCoverage playerId={child.playerId} lang={lang} onSaved={onRefresh} />}
              {/* Child documents */}
              {childDocs.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {childDocs.map((doc) => (
                    <a key={doc.id} href={photoUrls[doc.storagePath]} target="_blank" rel="noreferrer" aria-disabled={!photoUrls[doc.storagePath]} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-brand-600 underline">
                      <FileText className="h-3 w-3" /> {docTypeLabel(doc.documentType)}
                    </a>
                  ))}
                </div>
              )}

              {/* Assignment UI for approved apps */}
              {activated && <Badge color="emerald">{isAr ? 'تم توزيع اللاعب وتفعيله' : 'Player assigned and activated'}</Badge>}
              {app.status === 'approved' && child.playerId && !activated && (
                <div className="p-3 rounded-lg bg-brand-50 dark:bg-brand-900/10 border border-brand-200 dark:border-brand-900/30 space-y-3">
                  <h4 className="text-xs font-black text-brand-700 dark:text-brand-400 flex items-center gap-1.5">
                    <Trophy className="h-3.5 w-3.5" /> {t.regAssignTeam}
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">{t.team}</label>
                      <select
                        value={selectedTeam?.id || ''}
                        disabled
                        className={inputCls}
                      >
                        <option value={selectedTeam?.id || ''}>{selectedTeam?.name || (isAr ? 'تحدد تلقائياً حسب سنة الميلاد' : 'Automatically selected by birth year')}</option>
                      </select>
                      {selectedTeam && (
                        <p className="text-[10px] text-slate-400 mt-0.5">{t.pitchNumber}: {selectedTeam.pitchNumber}</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">{t.regAssignPosition}</label>
                      <select
                        value={assign?.position || ''}
                        onChange={(e) => onAssignChange(child.playerId!, 'position', e.target.value)}
                        className={inputCls}
                      >
                        <option value="">—</option>
                        {positions.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">{isAr ? `${t.regAssignJersey} (اختياري)` : `${t.regAssignJersey} (optional)`}</label>
                      <input
                        type="number" min={1} step={1}
                        value={assign?.jerseyNumber || ''}
                        onChange={(e) => onAssignChange(child.playerId!, 'jerseyNumber', Number(e.target.value) || 0)}
                        className={inputCls}
                      />
                    </div>
                  </div>
                  <button
                    onClick={() => onFinalize(child.playerId!)}
                    disabled={actionLoading || !selectedTeam}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {actionLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Shield className="h-3.5 w-3.5" />}
                    {isAr ? 'تفعيل وإسناد للفئة' : 'Activate and assign category'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </Section>

      {/* Review notes */}
      {app.reviewNotes && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-900/30 text-xs text-amber-700 dark:text-amber-400">
          <span className="font-bold">{t.regReviewNotes}:</span> {app.reviewNotes}
        </div>
      )}

      {/* Registration decision and separate payment-request action. */}
      {(app.status === 'pending' || app.status === 'under_review' || app.status === 'needs_info' || app.status === 'approved') && (
        <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          {app.status !== 'approved' && <div>
            <label className="block text-xs font-bold text-slate-500 dark:text-slate-400 mb-1.5">{t.regReviewNotes}</label>
            <textarea
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              className={`${inputCls} min-h-16`}
              rows={2}
              placeholder={isAr ? 'أضف ملاحظات المراجعة (اختياري)...' : 'Add review notes (optional)...'}
            />
          </div>}
          <div className="flex flex-wrap gap-2">
            {app.status === 'pending' && (
              <ActionBtn onClick={() => onAction('under_review')} loading={actionLoading} color="blue" icon={<Eye className="h-3.5 w-3.5" />}>
                {t.regMarkUnderReview}
              </ActionBtn>
            )}
            {(app.status === 'pending' || app.status === 'under_review') && (
              <ActionBtn onClick={() => onAction('needs_info')} loading={actionLoading} color="amber" icon={<AlertTriangle className="h-3.5 w-3.5" />}>
                {isAr ? 'طلب استكمال بيانات التسجيل' : 'Request missing registration details'}
              </ActionBtn>
            )}
            {(app.status === 'pending' || app.status === 'under_review') && (
              <button type="button" disabled={savingFee !== null || actionLoading} onClick={() => void approveAndIssue()} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
                {savingFee === 'all' ? (isAr ? 'جارٍ اعتماد جميع الاشتراكات…' : 'Approving subscriptions…') : (isAr ? 'اعتماد التسجيل والاشتراكات' : 'Approve registration and subscriptions')}
              </button>
            )}
            {app.status !== 'approved' && <ActionBtn onClick={() => onAction('rejected')} loading={actionLoading} color="red" icon={<XCircle className="h-3.5 w-3.5" />}>
              {t.regReject}
            </ActionBtn>}
            <button type="button" disabled={savingFee !== null || actionLoading}
              onClick={() => {
                if (app.status !== 'approved') {
                  setFeeError(isAr ? 'يجب الموافقة على تسجيل اللاعب أولاً، ثم إصدار طلب دفع الاشتراك.' : 'Approve registration before issuing a subscription payment request.');
                  return;
                }
                const approvedChildren = app.children.filter(child => !!child.playerId);
                if (approvedChildren.length === 1 && monthlyFees[approvedChildren[0].id] !== undefined && monthlyFees[approvedChildren[0].id] > 0) {
                  void issueFee(approvedChildren[0].id);
                } else {
                  document.getElementById('registration-fee-' + approvedChildren[0]?.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  setFeeNotice(isAr ? 'حدّد المبلغ لكل لاعب ثم اضغط إصدار طلب الدفع بجانب اسمه. المبلغ صفر هو إعفاء وليس طلب دفع.' : 'Select each player fee and issue their request individually. Zero means exemption, not a payment request.');
                }
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
              {isAr ? 'طلب دفع الاشتراك' : 'Request subscription payment'}
            </button>
          </div>
        </div>
      )}
      {/* Delete button — manager may delete any application regardless of status */}
      <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
        <button
          onClick={onDelete}
          disabled={actionLoading}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold shadow-sm transition cursor-pointer disabled:opacity-50"
        >
          <Trash2 className="h-4 w-4" /> {t.regDeleteApp}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Sub-components                                                     */
/* ------------------------------------------------------------------ */

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="flex items-center gap-2 text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">
        {icon} {title}
      </h3>
      {children}
    </div>
  );
}

function Dt({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-slate-400">{label}</dt>
      <dd className="text-sm font-bold text-slate-800 dark:text-white">{value}</dd>
    </div>
  );
}

function ActionBtn({ onClick, loading, color, icon, children }: {
  onClick: () => void; loading: boolean; color: string;
  icon: React.ReactNode; children: React.ReactNode;
}) {
  const colors: Record<string, string> = {
    blue: 'bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400 hover:bg-blue-100',
    amber: 'bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 hover:bg-amber-100',
    emerald: 'bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-400 hover:bg-brand-100',
    red: 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 hover:bg-red-100',
  };
  return (
    <button
      onClick={onClick}
      disabled={loading}
      className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${colors[color]}`}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}
