import { categoryPlayers } from '@/lib/goalkeepers';
import { useState, type FormEvent } from 'react';
import {
  CalendarDays, Dumbbell, Trophy, Plus, Edit2, Trash2, Clock, MapPin,
  Target, Users, FileText, Play, Flag,
} from 'lucide-react';
import type { Match, Training, Team, Player, PlayerEvaluation, Lang, Role } from '@/types';
import { Badge, Modal, ConfirmDialog, PageHeader, EmptyState, StatCard, SaveButton } from '@/components/ui';
import { trainingCalendar, bahrainCalendarToday } from '@/lib/training-calendar';
import { tr, statusLabel } from '@/lib/i18n';
import { askManagementAI } from '@/lib/ai-assistant';
import { TRAINING_TOPICS, buildTrainingProposalPrompt, parseTrainingProposal } from '@/lib/training-proposal';

interface SchedulesProps {
  startAddingTraining?: boolean;
  evaluations?: PlayerEvaluation[];
  startNewMatch?: boolean;
  startNewTraining?: boolean;
  matches: Match[];
  trainings: Training[];
  teams: Team[];
  players: Player[];
  onMatchesChange: (m: Match[]) => void;
  onTrainingsChange: (t: Training[]) => void;
  activeRole: Role;
  lang: Lang;
}

type SubTab = 'matches' | 'trainings';
type MatchResult = Match['result'];
type TrainingForm = Omit<Training, 'id'>;

const inputCls =
  'w-full bg-slate-50 dark:bg-slate-800 text-sm py-2.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500/50 text-slate-800 dark:text-white';

/* ---------- date / time helpers ---------- */
function formatDate(dateStr: string, lang: Lang): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function formatTime(dateStr: string, lang: Lang): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(lang === 'ar' ? 'ar-SA' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/* ---------- result styling map ---------- */
const RESULT_STYLES: Record<
  MatchResult,
  { badge: 'emerald' | 'red' | 'amber' | 'slate'; bar: string; icon: typeof Trophy }
> = {
  win: { badge: 'emerald', bar: 'bg-brand-500', icon: Trophy },
  loss: { badge: 'red', bar: 'bg-red-500', icon: Flag },
  draw: { badge: 'amber', bar: 'bg-amber-500', icon: Flag },
  scheduled: { badge: 'slate', bar: 'bg-slate-400', icon: Play },
};

/* ===================================================================== */
export function Schedules({
  matches, trainings, teams, players, onMatchesChange, onTrainingsChange, activeRole, lang, startNewMatch = false, startNewTraining = false, startAddingTraining = false, evaluations = [],
}: SchedulesProps) {
  const t = tr(lang);
  const isAr = lang === 'ar';
  const [tab, setTab] = useState<SubTab>(((startNewTraining && activeRole === 'manager') || (startAddingTraining && activeRole === 'coach')) ? 'trainings' : 'matches');

  const canEdit = activeRole === 'manager' || activeRole === 'coach';

  /* match modal / delete state */
  const [showMatch, setShowMatch] = useState(startNewMatch && activeRole === 'manager');
  const [guidedMatch, setGuidedMatch] = useState(startNewMatch && activeRole === 'manager');
  const [editMatch, setEditMatch] = useState<Match | null>(null);
  const [deleteMatchId, setDeleteMatchId] = useState<string | null>(null);

  /* training modal / delete state */
  const [showTraining, setShowTraining] = useState(((startNewTraining && activeRole === 'manager') || (startAddingTraining && activeRole === 'coach')));
  const [guidedTraining, setGuidedTraining] = useState(((startNewTraining && activeRole === 'manager') || (startAddingTraining && activeRole === 'coach')));
  const [editTraining, setEditTraining] = useState<Training | null>(null);
  const [deleteTrainingId, setDeleteTrainingId] = useState<string | null>(null);

  const teamName = (teamId: string) => teams.find((tm) => tm.id === teamId)?.name || (isAr ? 'فريق غير معروف' : 'Unknown team');
  const teamPlayersCount = (teamId: string) => { const team = teams.find(t => t.id === teamId); return team ? categoryPlayers(team, players).length : 0; };

  /* ---------- KPI calculations ---------- */
  const totalMatches = matches.length;
  const wins = matches.filter((m) => m.result === 'win').length;
  const scheduled = matches.filter((m) => m.result === 'scheduled').length;
  const goalsScored = matches
    .filter((m) => m.result !== 'scheduled')
    .reduce((sum, m) => sum + (m.academyScore || 0), 0);

  const totalTrainings = trainings.length;
  const totalMinutes = trainings.reduce((sum, tr) => sum + (tr.durationMinutes || 0), 0);

  /* ---------- handlers: matches ---------- */
  const handleSaveMatch = async (data: Omit<Match, 'id'>, id?: string) => {
    if (id) {
      await onMatchesChange(matches.map((m) => (m.id === id ? { ...data, id } : m)));
    } else {
      await onMatchesChange([...matches, { ...data, id: `match-${Date.now()}` }]);
    }
    setShowMatch(false);
    setEditMatch(null);
  };

  const handleDeleteMatch = async () => {
    if (deleteMatchId) await onMatchesChange(matches.filter((m) => m.id !== deleteMatchId));
    setDeleteMatchId(null);
  };

  /* ---------- handlers: trainings ---------- */
  const handleSaveTraining = async (data: TrainingForm, id?: string) => {
    if (id) {
      await onTrainingsChange(trainings.map((tr) => (tr.id === id ? { ...data, id } : tr)));
    } else {
      await onTrainingsChange([...trainings, { ...data, id: `training-${Date.now()}` }]);
    }
    setShowTraining(false);
    setEditTraining(null);
  };

  const handleDeleteTraining = async () => {
    if (deleteTrainingId) await onTrainingsChange(trainings.filter((tr) => tr.id !== deleteTrainingId));
    setDeleteTrainingId(null);
  };

  return (
    <div className="space-y-5" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <PageHeader title={t.schedules} subtitle={isAr ? 'جدولة المباريات والتدريبات وإدارة نتائج الفرق' : 'Schedule matches and trainings, manage team results'}>
        {canEdit && tab === 'matches' && (
          <button
            onClick={() => { setGuidedMatch(false); setShowMatch(true); }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-sm font-bold shadow-sm transition cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {isAr ? 'إضافة مباراة' : 'Add match'}
          </button>
        )}
        {canEdit && tab === 'trainings' && (
          <button
            onClick={() => { setGuidedTraining(false); setShowTraining(true); }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-sm font-bold shadow-sm transition cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {isAr ? 'إضافة تدريب' : 'Add training'}
          </button>
        )}
      </PageHeader>

      {/* ---------------- Sub-tab navigation ---------------- */}
      <div className="flex items-center gap-2 p-1 bg-slate-100 dark:bg-slate-800/60 rounded-xl w-fit">
        <button
          onClick={() => setTab('matches')}
          className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold transition cursor-pointer ${
            tab === 'matches'
              ? 'bg-brand-600 text-white shadow-sm'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
          }`}
        >
          <Trophy className="h-4 w-4" />
          {isAr ? 'المباريات' : 'Matches'}
          <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${tab === 'matches' ? 'bg-white/20' : 'bg-slate-200 dark:bg-slate-700'}`}>
            {totalMatches}
          </span>
        </button>
        <button
          onClick={() => setTab('trainings')}
          className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold transition cursor-pointer ${
            tab === 'trainings'
              ? 'bg-brand-600 text-white shadow-sm'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
          }`}
        >
          <Dumbbell className="h-4 w-4" />
          {isAr ? 'التدريبات' : 'Trainings'}
          <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${tab === 'trainings' ? 'bg-white/20' : 'bg-slate-200 dark:bg-slate-700'}`}>
            {totalTrainings}
          </span>
        </button>
      </div>

      {/* ============================================================= */}
      {/* MATCHES TAB                                                    */}
      {/* ============================================================= */}
      {tab === 'matches' && (
        <div className="space-y-5">
          {/* KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              icon={<CalendarDays className="h-5 w-5" />}
              label={isAr ? 'إجمالي المباريات' : 'Total matches'}
              value={totalMatches}
              sublabel={isAr ? 'كل المباريات المسجلة' : 'All recorded matches'}
              color="blue"
            />
            <StatCard
              icon={<Trophy className="h-5 w-5" />}
              label={isAr ? 'الانتصارات' : 'Wins'}
              value={wins}
              sublabel={totalMatches > 0 ? (isAr ? `${Math.round((wins / totalMatches) * 100)}% نسبة الفوز` : `${Math.round((wins / totalMatches) * 100)}% win rate`) : '—'}
              color="emerald"
            />
            <StatCard
              icon={<Play className="h-5 w-5" />}
              label={isAr ? 'مباريات قادمة' : 'Upcoming matches'}
              value={scheduled}
              sublabel={isAr ? 'مجدولة بانتظار اللعب' : 'Scheduled, awaiting play'}
              color="amber"
            />
            <StatCard
              icon={<Target className="h-5 w-5" />}
              label={isAr ? 'الأهداف المسجلة' : 'Goals scored'}
              value={goalsScored}
              sublabel={isAr ? 'أهداف الأكاديمية' : 'Academy goals'}
              color="red"
            />
          </div>

          {/* Match cards */}
          {matches.length === 0 ? (
            <EmptyState
              icon={<Trophy className="h-8 w-8" />}
              title={isAr ? 'لا توجد مباريات مسجلة' : 'No matches recorded'}
              subtitle={isAr ? 'ابدأ بإضافة مباراة جديدة لمتابعة النتائج والمواعيد' : 'Start by adding a new match to track results and dates'}
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {matches
                .slice()
                .sort((a, b) => new Date(b.matchDate).getTime() - new Date(a.matchDate).getTime())
                .map((m) => {
                  const rs = RESULT_STYLES[m.result];
                  const completed = m.result !== 'scheduled';
                  const teamCount = teamPlayersCount(m.teamId);
                  return (
                    <div
                      key={m.id}
                      className="relative bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 p-5 shadow-sm hover:shadow-md transition-shadow overflow-hidden"
                    >
                      {/* left color bar based on result (right side in RTL) */}
                      <div className={`absolute top-0 bottom-0 right-0 w-1.5 ${rs.bar}`} />

                      {/* header row */}
                      <div className="flex items-start justify-between gap-3 mb-4 pr-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`w-11 h-11 rounded-xl bg-gradient-to-br ${rs.bar} flex items-center justify-center text-white shrink-0 shadow-lg`}>
                            <rs.icon className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-black text-slate-900 dark:text-white truncate">
                              {teamName(m.teamId)}
                            </p>
                            <p className="text-[11px] font-bold text-slate-400">{t.against} {m.opponent}</p>
                          </div>
                        </div>
                        <Badge color={rs.badge}>{statusLabel(m.result, lang)}</Badge>
                      </div>

                      {/* score */}
                      {completed && (
                        <div className="flex items-center justify-center gap-3 mb-4 pr-2 py-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                          <span className="text-2xl font-black text-brand-600 dark:text-brand-400 tabular-nums">
                            {m.academyScore}
                          </span>
                          <span className="text-xs font-bold text-slate-400">—</span>
                          <span className="text-2xl font-black text-slate-500 dark:text-slate-400 tabular-nums">
                            {m.opponentScore}
                          </span>
                        </div>
                      )}

                      {/* meta */}
                      <div className="space-y-2.5 text-[12px] text-slate-500 dark:text-slate-400 pr-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <CalendarDays className="h-4 w-4 shrink-0 text-brand-500" />
                          <span className="font-semibold">{formatDate(m.matchDate, lang)}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Clock className="h-4 w-4 shrink-0 text-brand-500" />
                          <span className="font-semibold" dir="ltr">{formatTime(m.matchDate, lang)}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <MapPin className="h-4 w-4 shrink-0 text-brand-500" />
                          <span className="font-semibold">{m.location || (isAr ? 'غير محدد' : 'Not specified')}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Users className="h-4 w-4 shrink-0 text-brand-500" />
                          <span className="font-semibold">{teamCount} {isAr ? 'لاعب في التشكيلة' : 'players in squad'}</span>
                        </div>
                        {m.scorers && (
                          <div className="flex items-start gap-2">
                            <Target className="h-4 w-4 shrink-0 text-brand-500 mt-0.5" />
                            <span className="font-semibold leading-relaxed">{m.scorers}</span>
                          </div>
                        )}
                        {m.notes && (
                          <div className="flex items-start gap-2">
                            <FileText className="h-4 w-4 shrink-0 text-brand-500 mt-0.5" />
                            <span className="font-semibold leading-relaxed">{m.notes}</span>
                          </div>
                        )}
                      </div>

                      {/* actions */}
                      {canEdit && (
                        <div className="flex items-center gap-1 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 pr-2">
                          <button
                            onClick={() => setEditMatch(m)}
                            className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold text-blue-600 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/30 transition cursor-pointer"
                          >
                            <Edit2 className="h-3.5 w-3.5" /> {t.edit}
                          </button>
                          {activeRole === 'manager' && (
                          <button
                            onClick={() => setDeleteMatchId(m.id)}
                            className="flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold text-red-600 bg-red-50 dark:bg-red-900/20 hover:bg-red-100 dark:hover:bg-red-900/30 transition cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================= */}
      {/* TRAININGS TAB                                                  */}
      {/* ============================================================= */}
      {tab === 'trainings' && (
        <div className="space-y-5">
          {/* KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              icon={<Dumbbell className="h-5 w-5" />}
              label={isAr ? 'إجمالي الجلسات' : 'Total sessions'}
              value={totalTrainings}
              sublabel={isAr ? 'جلسات تدريبية مسجلة' : 'Recorded training sessions'}
              color="emerald"
            />
            <StatCard
              icon={<Clock className="h-5 w-5" />}
              label={isAr ? 'إجمالي الدقائق' : 'Total minutes'}
              value={totalMinutes}
              sublabel={totalTrainings > 0 ? (isAr ? `${Math.round(totalMinutes / totalTrainings)} دقيقة / جلسة` : `${Math.round(totalMinutes / totalTrainings)} min / session`) : '—'}
              color="blue"
            />
            <StatCard
              icon={<CalendarDays className="h-5 w-5" />}
              label={isAr ? 'متوسط المدة' : 'Average duration'}
              value={totalTrainings > 0 ? `${Math.round(totalMinutes / totalTrainings)}` : 0}
              sublabel={isAr ? 'دقيقة لكل تدريب' : 'minutes per training'}
              color="amber"
            />
            <StatCard
              icon={<Target className="h-5 w-5" />}
              label={isAr ? 'الأهداف التدريبية' : 'Training objectives'}
              value={trainings.filter((tr) => tr.objectives).length}
              sublabel={isAr ? 'جلسات بأهداف محددة' : 'Sessions with objectives'}
              color="red"
            />
          </div>

          {/* Training cards */}
          {trainings.length === 0 ? (
            <EmptyState
              icon={<Dumbbell className="h-8 w-8" />}
              title={isAr ? 'لا توجد تدريبات مسجلة' : 'No trainings recorded'}
              subtitle={isAr ? 'ابدأ بإضافة جلسة تدريبية جديدة لتنظيم برنامج الفرق' : 'Start by adding a new training session to organize team programs'}
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {trainings
                .slice()
                .sort((a, b) => new Date(b.sessionDate).getTime() - new Date(a.sessionDate).getTime())
                .map((tr) => {
                  const teamCount = teamPlayersCount(tr.teamId);
                  return (
                    <div
                      key={tr.id}
                      className="relative bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 p-5 shadow-sm hover:shadow-md transition-shadow overflow-hidden"
                    >
                      {/* emerald accent bar */}
                      <div className="absolute top-0 bottom-0 right-0 w-1.5 bg-brand-500" />

                      {/* header */}
                      <div className="flex items-start justify-between gap-3 mb-4 pr-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-brand-500 to-brand-600 flex items-center justify-center text-white shrink-0 shadow-lg">
                            <Dumbbell className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-black text-slate-900 dark:text-white truncate">
                              {tr.title}
                            </p>
                            <p className="text-[11px] font-bold text-brand-600 dark:text-brand-400">
                              {teamName(tr.teamId)}
                            </p>
                          </div>
                        </div>
                        <Badge color="emerald">
                          <Clock className="h-3 w-3" /> {tr.durationMinutes} {isAr ? 'د' : 'min'}
                        </Badge>
                      </div>

                      {/* meta */}
                      <div className="space-y-2.5 text-[12px] text-slate-500 dark:text-slate-400 pr-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <CalendarDays className="h-4 w-4 shrink-0 text-brand-500" />
                          <span className="font-semibold">{formatDate(tr.sessionDate, lang)}</span>
                          {tr.sessionTime && <span dir="ltr">{tr.sessionTime}</span>}
                        </div>
                        <div className="flex items-center gap-2">
                          <Clock className="h-4 w-4 shrink-0 text-brand-500" />
                          <span className="font-semibold">{isAr ? 'المدة:' : 'Duration:'} {tr.durationMinutes} {isAr ? 'دقيقة' : 'min'}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Users className="h-4 w-4 shrink-0 text-brand-500" />
                          <span className="font-semibold">{teamCount} {isAr ? 'لاعب في الفريق' : 'players in team'}</span>
                        </div>
                        {tr.objectives && (
                          <div className="flex items-start gap-2 mt-1 p-2.5 rounded-lg bg-brand-50 dark:bg-brand-900/10 border border-brand-100 dark:border-brand-900/20">
                            <Target className="h-4 w-4 shrink-0 text-brand-500 mt-0.5" />
                            <span className="font-semibold leading-relaxed text-slate-600 dark:text-slate-300">
                              {tr.objectives}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* actions */}
                      {canEdit && (
                        <div className="flex items-center gap-1 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 pr-2">
                          <button
                            onClick={() => setEditTraining(tr)}
                            className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold text-blue-600 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/30 transition cursor-pointer"
                          >
                            <Edit2 className="h-3.5 w-3.5" /> {t.edit}
                          </button>
                          {activeRole === 'manager' && (
                          <button
                            onClick={() => setDeleteTrainingId(tr.id)}
                            className="flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold text-red-600 bg-red-50 dark:bg-red-900/20 hover:bg-red-100 dark:hover:bg-red-900/30 transition cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================= */}
      {/* MODALS                                                         */}
      {/* ============================================================= */}
      {(showMatch || editMatch) && (
        <MatchForm
          match={editMatch}
          guidedNew={guidedMatch && !editMatch && activeRole === 'manager'}
          teams={teams}
          onSave={handleSaveMatch}
          onClose={() => {
            setShowMatch(false);
            setEditMatch(null);
          }}
          lang={lang}
        />
      )}

      {(showTraining || editTraining) && (
        <TrainingForm
          training={editTraining}
          trainings={trainings}
          evaluations={evaluations}
          guided={guidedTraining && !editTraining && canEdit}
          teams={teams}
          onSave={handleSaveTraining}
          onClose={() => {
            setShowTraining(false);
            setEditTraining(null);
          }}
          lang={lang}
        />
      )}

      <ConfirmDialog
        open={!!deleteMatchId}
        onClose={() => setDeleteMatchId(null)}
        onConfirm={handleDeleteMatch}
        title={isAr ? 'حذف المباراة' : 'Delete Match'}
        message={isAr ? 'هل أنت متأكد من حذف هذه المباراة؟ سيتم إزالة كل بيانات النتيجة والملاحظات ولا يمكن التراجع عن هذا الإجراء.' : 'Are you sure you want to delete this match? All result data and notes will be removed. This cannot be undone.'}
        confirmLabel={t.delete}
      />

      <ConfirmDialog
        open={!!deleteTrainingId}
        onClose={() => setDeleteTrainingId(null)}
        onConfirm={handleDeleteTraining}
        title={isAr ? 'حذف التدريب' : 'Delete Training'}
        message={isAr ? 'هل أنت متأكد من حذف هذه الجلسة التدريبية؟ سيتم إزالة أهداف التدريب ومدته ولا يمكن التراجع عن هذا الإجراء.' : 'Are you sure you want to delete this training session? Training objectives and duration will be removed. This cannot be undone.'}
        confirmLabel={t.delete}
      />
    </div>
  );
}

/* ===================================================================== */
/* MATCH FORM                                                            */
/* ===================================================================== */
function MatchForm({
  match,
  guidedNew = false,
  teams,
  onSave,
  onClose,
  lang,
}: {
  match: Match | null;
  guidedNew?: boolean;
  teams: Team[];
  onSave: (data: Omit<Match, 'id'>, id?: string) => void;
  onClose: () => void;
  lang: Lang;
}) {
  const t = tr(lang);
  const isAr = lang === 'ar';
  const [form, setForm] = useState({
    version: match?.version,
    teamId: match?.teamId || (!guidedNew ? teams.find(tm => tm.status !== 'inactive' && tm.categoryKind !== 'goalkeeper')?.id : '') || '',
    opponent: match?.opponent || '',
    matchDate: match?.matchDate ? toLocalDatetime(match.matchDate) : '',
    location: match?.location || '',
    result: (match?.result || 'scheduled') as MatchResult,
    academyScore: match?.academyScore ?? 0,
    opponentScore: match?.opponentScore ?? 0,
    scorers: match?.scorers || '',
    notes: match?.notes || '',
  });

  const isScheduled = form.result === 'scheduled';
  const showMatchDetails = !guidedNew || Boolean(form.teamId);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.teamId || !form.opponent || !form.matchDate) return;
    if (saving) return;
    setSaving(true); setSaveError('');
    try {
    await onSave(
      {
        version: match?.version,
        teamId: form.teamId,
        opponent: form.opponent,
        matchDate: new Date(form.matchDate).toISOString(),
        location: form.location,
        result: form.result,
        academyScore: isScheduled ? 0 : Number(form.academyScore),
        opponentScore: isScheduled ? 0 : Number(form.opponentScore),
        scorers: isScheduled ? undefined : form.scorers || undefined,
        notes: form.notes || undefined,
      },
      match?.id,
    );

    } catch { setSaveError(lang === 'ar' ? 'تعذر حفظ التغيير. راجع الرسالة وحاول مجددًا.' : 'Could not save this change. Review the error and retry.'); }
    finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} title={match ? (isAr ? 'تعديل بيانات المباراة' : 'Edit Match') : (isAr ? 'إضافة مباراة جديدة' : 'Add New Match')} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {saveError && <p role="alert" className="text-sm text-red-600">{saveError}</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label={t.team}>
            <select
              value={form.teamId}
              onChange={(e) => setForm({ ...form, teamId: e.target.value })}
              className={inputCls}
              required
            >
              {guidedNew && <option value="">{isAr ? 'اختر الفئة' : 'Select a category'}</option>}
              {!guidedNew && teams.length === 0 && <option value="">{isAr ? 'لا توجد فرق' : 'No teams'}</option>}
              {teams.filter(tm => (tm.status !== 'inactive' && tm.categoryKind !== 'goalkeeper') || tm.id === match?.teamId).map((tm) => (
                <option key={tm.id} value={tm.id}>
                  {tm.name} — {tm.ageGroup}
                </option>
              ))}
            </select>
          </Field>

          {showMatchDetails && <>
          <Field label={t.opponent}>
            <input
              value={form.opponent}
              onChange={(e) => setForm({ ...form, opponent: e.target.value })}
              placeholder={isAr ? 'مثال: أكاديمية النصر' : 'e.g. Al-Nasr Academy'}
              className={inputCls}
              required
            />
          </Field>

          <Field label={t.matchDate}>
            <input
              type="datetime-local"
              value={form.matchDate}
              onChange={(e) => setForm({ ...form, matchDate: e.target.value })}
              className={inputCls}
              dir="ltr"
              required
            />
          </Field>

          <Field label={t.location}>
            <input
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              placeholder={isAr ? 'مثال: ملعب الأكاديمية رقم 1' : 'e.g. Academy pitch #1'}
              className={inputCls}
            />
          </Field>

          <Field label={t.result}>
            <select
              value={form.result}
              onChange={(e) => setForm({ ...form, result: e.target.value as MatchResult })}
              className={inputCls}
            >
              <option value="scheduled">{t.scheduled}</option>
              <option value="win">{t.win}</option>
              <option value="loss">{t.loss}</option>
              <option value="draw">{t.draw}</option>
            </select>
          </Field>
          </>}
        </div>

        {/* score fields — hidden when scheduled */}
        {showMatchDetails && !isScheduled && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
            <Field label={t.academyScore}>
              <input
                type="number"
                min={0}
                value={form.academyScore}
                onChange={(e) => setForm({ ...form, academyScore: Number(e.target.value) })}
                className={inputCls}
                dir="ltr"
              />
            </Field>
            <Field label={t.opponentScore}>
              <input
                type="number"
                min={0}
                value={form.opponentScore}
                onChange={(e) => setForm({ ...form, opponentScore: Number(e.target.value) })}
                className={inputCls}
                dir="ltr"
              />
            </Field>
            <div className="col-span-2">
              <Field label={t.scorers}>
                <input
                  value={form.scorers}
                  onChange={(e) => setForm({ ...form, scorers: e.target.value })}
                  placeholder={isAr ? "مثال: أحمد علي (15')، خالد محمد (42')" : "e.g. Ahmed Ali (15'), Khalid Mohamed (42')"}
                  className={inputCls}
                />
              </Field>
            </div>
          </div>
        )}

        {showMatchDetails && <Field label={t.notes}>
          <textarea
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder={isAr ? 'ملاحظات إدارية أو فنية حول المباراة...' : 'Administrative or technical notes about the match...'}
            rows={3}
            className={`${inputCls} resize-none`}
          />
        </Field>}

        <div className="flex gap-2 justify-end pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
          >
            {t.cancel}
          </button>
          {showMatchDetails && <SaveButton loading={saving}>{t.save}</SaveButton>}
        </div>
      </form>
    </Modal>
  );
}

/* ===================================================================== */
/* TRAINING FORM                                                         */
/* ===================================================================== */
function TrainingForm({
  guided,
  training,
  teams,
  trainings,
  evaluations,
  onSave,
  onClose,
  lang,
}: {
  guided: boolean;
  training: Training | null;
  teams: Team[];
  trainings: Training[];
  evaluations: PlayerEvaluation[];
  onSave: (data: TrainingForm, id?: string) => void;
  onClose: () => void;
  lang: Lang;
}) {
  const t = tr(lang);
  const isAr = lang === 'ar';
  const useSteps = guided && !training;
  const [form, setForm] = useState({
    version: training?.version,
    teamId: training?.teamId || (useSteps ? '' : teams.find(tm => tm.status !== 'inactive')?.id || ''),
    title: training?.title || '',
    sessionDate: training?.sessionDate || '',
    sessionTime: training?.sessionTime?.slice(0, 5) || '',
    durationMinutes: training?.durationMinutes ?? 60,
    objectives: training?.objectives || '',
  });

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const chooseTeam = !useSteps || step === 1;
  const chooseTime = !useSteps || step === 2;
  const editPlan = !useSteps || step === 3;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const [proposalMode, setProposalMode] = useState<'manual'|'ai'>('manual');
  const [proposalPending, setProposalPending] = useState(false);
  const [proposalError, setProposalError] = useState('');
  const [proposal, setProposal] = useState<(ReturnType<typeof parseTrainingProposal> & {context:string;local:boolean}) | null>(null);
  const selectedTeam = teams.find(team => team.id === form.teamId);
  const proposalContext = JSON.stringify([form.teamId,form.sessionDate,form.sessionTime,form.durationMinutes,lang]);
  const activeProposal = proposal?.context === proposalContext ? proposal : null;
  const proposalDurationValid = Number.isInteger(form.durationMinutes) && form.durationMinutes >= 30 && form.durationMinutes <= 120;
  const requestProposal = async () => {
    if (!selectedTeam || !form.sessionDate || !proposalDurationValid || proposalPending || saving) return;
    setProposalPending(true); setProposal(null); setProposalError('');
    try {
      const prompt=buildTrainingProposalPrompt({teamId:selectedTeam.id,ageGroup:selectedTeam.ageGroup,date:form.sessionDate,duration:form.durationMinutes,sessions:trainings,evaluations,ar:isAr});
      const result=await askManagementAI('training',prompt,lang,{research:false});
      const parsed=parseTrainingProposal(result.reply);
      if (!parsed.body) throw new Error('Empty proposal');
      setProposal({...parsed,context:proposalContext,local:result.provider==='local'});
    } catch {
      setProposalError(isAr?'تعذر إنشاء الاقتراح. يمكنك المتابعة يدويًا أو المحاولة مجددًا.':'Unable to generate a proposal. Continue manually or retry.');
    } finally { setProposalPending(false); }
  };
  const useProposal = () => {
    if (!activeProposal) return;
    const topic=TRAINING_TOPICS.find(item=>item.id===activeProposal.topicId);
    setForm(prev=>({...prev,title:prev.title.trim() || (topic?(isAr?topic.ar:topic.en):prev.title),objectives:activeProposal.body}));
    setProposalMode('manual');
    setProposal(null);
  };
  const otherSessions = trainings.filter(item => item.teamId === form.teamId && item.id !== training?.id);
  const dates = trainingCalendar(bahrainCalendarToday(), selectedTeam?.trainingDays ?? [], otherSessions.map(item => item.sessionDate));
  const selectedDate = form.sessionDate ? trainingCalendar(form.sessionDate, selectedTeam?.trainingDays ?? [], otherSessions.map(item => item.sessionDate), 1)[0] : undefined;
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(form.sessionTime);
  const validSchedule = !!selectedDate && (!useSteps ? (!form.sessionTime || validTime) : validTime) && Number.isInteger(form.durationMinutes) && form.durationMinutes > 0;
  const duplicate = otherSessions.some(item => item.sessionDate === form.sessionDate && (item.sessionTime?.slice(0, 5) || '') === form.sessionTime && item.title.trim().toLowerCase() === form.title.trim().toLowerCase() && item.durationMinutes === Number(form.durationMinutes));
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editPlan || !selectedTeam || !form.title.trim() || !validSchedule || duplicate) return;
    if (saving) return;
    setSaving(true); setSaveError('');
    try {
    await onSave(
      {
        version: training?.version,
        teamId: form.teamId,
        title: form.title.trim(),
        sessionDate: form.sessionDate,
        sessionTime: form.sessionTime || (training?.sessionTime ? '' : undefined),
        durationMinutes: Number(form.durationMinutes),
        objectives: form.objectives,
      },
      training?.id,
    );

    } catch (error) {
      const info = error as { code?: string; message?: string };
      if (info?.code === '23505' && info.message?.includes('trainings_identical_session_uidx')) {
        setSaveError(isAr ? 'هالحصة مسجّلة من قبل لنفس الفئة والموعد.' : 'This training is already scheduled for the same team and time.');
      } else {
        setSaveError(isAr ? 'تعذر حفظ التغيير. راجع الرسالة وحاول مجددًا.' : 'Could not save this change. Review the error and retry.');
      }
    }
    finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} title={training ? (isAr ? 'تعديل بيانات التدريب' : 'Edit Training') : (isAr ? 'إضافة تدريب جديد' : 'Add New Training')} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {saveError && <p role="alert" className="text-sm text-red-600">{saveError}</p>}
        {useSteps && <p role="status" className="rounded-lg bg-brand-50 p-3 text-sm font-bold dark:bg-brand-950/20">
          {isAr ? `الخطوة ${step} من ٣: ${step === 1 ? 'الفئة' : step === 2 ? 'التاريخ والساعة' : 'العنوان والأهداف'}` : `Step ${step} of 3: ${step === 1 ? 'Team' : step === 2 ? 'Date and time' : 'Title and objectives'}`}
        </p>}
        {useSteps && !chooseTeam && <p className="text-sm font-semibold">{selectedTeam?.name}{editPlan && <span dir="ltr"> · {form.sessionDate} {form.sessionTime}</span>}</p>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {chooseTeam && <Field label={t.team}>
            <select aria-label={t.team} value={form.teamId} onChange={e => {
              setForm(prev => ({ ...prev, teamId: e.target.value }));
              setProposal(null); setProposalError('');
            }} className={inputCls} required>
              <option value="">{isAr ? 'اختر الفئة…' : 'Choose a team…'}</option>
              {teams.filter(tm => tm.status !== 'inactive' || tm.id === training?.teamId).map(tm => <option key={tm.id} value={tm.id}>{tm.name} — {tm.ageGroup}</option>)}
            </select>
          </Field>}
          {chooseTime && <>
            <Field label={t.sessionDate}>
              <input aria-label={t.sessionDate} type="date" value={form.sessionDate}
                onChange={e => setForm(prev => ({ ...prev, sessionDate: e.target.value }))} className={inputCls} dir="ltr" required />
            </Field>
            {guided && <Field label={isAr ? 'وقت الحصة (بتوقيت البحرين)' : 'Session time (Bahrain time)'}>
              <input aria-label={isAr ? 'وقت الحصة' : 'Session time'} type="time" value={form.sessionTime}
                onChange={e => setForm(prev => ({ ...prev, sessionTime: e.target.value }))} className={inputCls} dir="ltr" required={useSteps} />
            </Field>}
            <Field label={isAr ? 'المدة (دقائق)' : 'Duration (min)'}>
              <input aria-label={isAr ? 'مدة الحصة' : 'Session duration'} type="number" min={1} value={form.durationMinutes}
                onChange={e => setForm(prev => ({ ...prev, durationMinutes: Number(e.target.value) }))} className={inputCls} dir="ltr" required />
            </Field>
          </>}
          {editPlan && <Field label={t.title}>
            <input aria-label={t.title} value={form.title} onChange={e => setForm(prev => ({ ...prev, title: e.target.value }))}
              placeholder={isAr ? 'مثال: تدريب التمرير والاستلام' : 'e.g. Passing and receiving drill'} className={inputCls} required />
          </Field>}
        </div>

        {!training && chooseTime && selectedTeam && (
          <section aria-label={isAr ? 'تقويم التدريب السريع' : 'Quick training calendar'} className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h3 className="font-bold text-sm">{isAr ? 'اختر يوم التدريب' : 'Choose a training day'}</h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">{isAr ? '★ يوم معتمد · ✓ توجد حصة' : '★ Scheduled day · ✓ Existing session'}</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {dates.map(day => (
                <button key={day.date} type="button" disabled={saving} aria-pressed={form.sessionDate === day.date}
                  aria-label={`${isAr ? day.ar : day.en} ${day.date}${day.scheduled ? (isAr ? '، يوم تدريب معتمد' : ', scheduled day') : ''}${day.recorded ? (isAr ? '، حصص مسجلة: ' : ', existing sessions: ') + day.recorded : ''}`}
                  onClick={() => setForm(prev => ({...prev, sessionDate: day.date}))}
                  className={`min-h-12 rounded-lg border p-2 text-xs font-bold text-start ${form.sessionDate === day.date ? 'bg-brand-600 border-brand-600 text-white' : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'}`}>
                  <span>{day.scheduled ? '★ ' : ''}{isAr ? day.ar : day.en}</span>
                  <span className="block font-normal" dir="ltr">{day.date.slice(5)}</span>
                  {day.recorded > 0 && <span className="block">{isAr ? '✓ مسجلة: ' : '✓ Recorded: '}{day.recorded}</span>}
                </button>
              ))}
            </div>
            {selectedTeam.trainingTime && <p className="text-sm"><strong>{isAr ? 'الموعد المعتاد: ' : 'Usual team time: '}</strong>{selectedTeam.trainingTime}</p>}
            {selectedDate && selectedTeam.trainingDays.length > 0 && !selectedDate.scheduled && <p className="text-xs text-amber-700 dark:text-amber-400" role="status">{isAr ? 'هذا اليوم خارج جدول الفريق المعتاد. يمكنك متابعة إضافة حصة استثنائية.' : 'This date is outside the usual team schedule. You may add an exceptional session.'}</p>}
            {selectedDate && selectedDate.recorded > 0 && <p className="text-xs text-amber-700 dark:text-amber-400" role="status">{isAr ? 'توجد حصص في هذا اليوم؛ راجعها قبل إضافة حصة أخرى.' : 'Sessions already exist on this day; review them before adding another.'}</p>}
            <div>
              <p className="text-xs font-bold mb-1">{isAr ? 'مدة سريعة (بالدقائق)' : 'Quick duration (minutes)'}</p>
              <div className="flex flex-wrap gap-2">{[45,60,75,90].map(minutes => (
                <button key={minutes} type="button" aria-pressed={form.durationMinutes === minutes} disabled={saving} onClick={() => setForm(prev => ({...prev, durationMinutes:minutes}))} className={`px-3 py-2 rounded-lg border text-sm ${form.durationMinutes === minutes ? 'bg-brand-600 text-white border-brand-600' : 'border-slate-200 dark:border-slate-700'}`}>{minutes}</button>
              ))}</div>
            </div>
          </section>
        )}
        {editPlan && <>
        {duplicate && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{isAr ? 'توجد حصة مطابقة للفئة والتاريخ والعنوان والمدة. راجع سجل الحصص.' : 'An identical team, date, title and duration is already recorded. Review your sessions.'}</p>}
        <section aria-label={isAr ? 'طريقة إعداد التدريب' : 'Training planning method'} className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={proposalMode==='manual'} onClick={()=>setProposalMode('manual')} className={`flex-1 rounded-lg border px-3 py-2 font-bold text-sm ${proposalMode==='manual'?'bg-brand-600 border-brand-600 text-white':'border-slate-300 dark:border-slate-600'}`}>{isAr?'إعداد يدوي':'Manual plan'}</button>
            <button type="button" aria-pressed={proposalMode==='ai'} onClick={()=>setProposalMode('ai')} className={`flex-1 rounded-lg border px-3 py-2 font-bold text-sm ${proposalMode==='ai'?'bg-brand-600 border-brand-600 text-white':'border-slate-300 dark:border-slate-600'}`}>{isAr?'اقتراح بالذكاء الاصطناعي':'AI suggestion'}</button>
          </div>
          {proposalMode==='manual' ? (
            <div className="flex flex-wrap gap-2">
              {TRAINING_TOPICS.map(topic=><button key={topic.id} type="button" disabled={saving} onClick={()=>setForm(prev=>({...prev,title:isAr?topic.ar:topic.en}))} aria-pressed={form.title===(isAr?topic.ar:topic.en)} className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-bold">{isAr?topic.ar:topic.en}</button>)}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-300">{isAr?'اقترح نوع الحصة وخطة مناسبة للفئة والمدة، مع مراعاة تنويع المواضيع والتقييمات المنشورة المجمّعة. الاقتراح لا يحفظ أي بيانات.':'Suggest a topic and plan for the team and duration, considering topic variety and aggregated published evaluations. No record is saved by requesting a suggestion.'}</p>
              <button type="button" disabled={!selectedTeam || !form.sessionDate || !proposalDurationValid || saving || proposalPending} onClick={()=>void requestProposal()} className="w-full rounded-lg bg-brand-600 disabled:opacity-50 text-white font-bold px-3 py-2 text-sm">{proposalPending?(isAr?'جاري إعداد المقترح…':'Preparing proposal…'):(isAr?'اقترح لي حصة':'Suggest a session')}</button>
              {(!form.sessionDate || !proposalDurationValid) && <p className="text-xs text-slate-500">{isAr?'اختر تاريخًا ومدة من 30 إلى 120 دقيقة للاقتراح الذكي.':'Choose a date and duration from 30 to 120 minutes for an AI suggestion.'}</p>}
              {proposalError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{proposalError}</p>}
              {activeProposal && <div className="space-y-2 rounded-lg bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-sm font-bold">{activeProposal.local?(isAr?'مقترح عام بديل — خدمة الذكاء غير متاحة':'General fallback proposal — AI unavailable'):(isAr?'مقترح للمراجعة قبل الاعتماد':'Proposal for review before approval')}</p>
                {activeProposal.topicId && <p className="font-bold text-sm">{TRAINING_TOPICS.find(t=>t.id===activeProposal.topicId)?.[isAr?'ar':'en']}</p>}
                <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-sm">{activeProposal.body}</p>
                <button type="button" disabled={saving} onClick={useProposal} className="rounded-lg bg-brand-600 text-white px-3 py-2 text-sm font-bold">{isAr?'استخدام المقترح في النموذج (بدلاً من الأهداف الحالية)':'Use proposal in form (replace current objectives)'}</button>
              </div>}
            </div>
          )}
        </section>
        <Field label={t.objectives}>
          <textarea
            value={form.objectives}
            onChange={(e) => setForm({ ...form, objectives: e.target.value })}
            placeholder={isAr ? 'الأهداف الفنية والبدنية للجلسة التدريبية...' : 'Technical and physical objectives for the training session...'}
            rows={4}
            className={`${inputCls} resize-none`}
          />
        </Field>
        </>}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
          >
            {t.cancel}
          </button>
          {useSteps && step > 1 && <button type="button" disabled={saving || proposalPending}
            onClick={() => setStep(step === 3 ? 2 : 1)} className="min-h-[44px] rounded-lg border px-4 text-sm font-bold dark:border-slate-700">
            {isAr ? 'رجوع' : 'Back'}
          </button>}
          {!editPlan ? <button type="button" disabled={step === 1 ? !selectedTeam : !validSchedule}
            onClick={() => setStep(step === 1 ? 2 : 3)}
            className="min-h-[44px] rounded-lg bg-brand-600 px-4 text-sm font-bold text-white disabled:opacity-50">
            {isAr ? 'التالي' : 'Next'}
          </button> : <SaveButton loading={saving} disabled={duplicate || !selectedTeam || !validSchedule}>{t.save}</SaveButton>}
        </div>
      </form>
    </Modal>
  );
}

/* ===================================================================== */
/* shared helpers                                                        */
/* ===================================================================== */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-bold text-slate-500 dark:text-slate-400 mb-1.5">
        {label}
      </label>
      {children}
    </div>
  );
}

/** Convert an ISO date string to the value format expected by datetime-local input. */
function toLocalDatetime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
