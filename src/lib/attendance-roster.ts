// Roster inputs must already be filtered by database RLS. This is a display
// selector, not authorization. Keepers remain registered to their age teams.
type Category = { id: string; categoryKind?: 'team' | 'goalkeeper' };
type RosterPlayer = { teamId: string; position: string };
type Session = { id: string; teamId: string };
type RecordLink = { sessionType: 'training' | 'match'; trainingId?: string; matchId?: string };

export function isGoalkeeperPosition(position: string): boolean {
  return ['حارس مرمى', 'حارس', 'goalkeeper', 'gk'].includes(position.trim().toLowerCase());
}

export function canSelectAttendanceCategory(category: Category, visibleTrainings: Session[]): boolean {
  return category.categoryKind !== 'goalkeeper' || visibleTrainings.some(session => session.teamId === category.id);
}

export function attendanceRoster<T extends RosterPlayer>(category: Category | undefined, scopedPlayers: T[], visibleTrainings: Session[]): T[] {
  if (!category || !canSelectAttendanceCategory(category, visibleTrainings)) return [];
  return category.categoryKind === 'goalkeeper'
    ? scopedPlayers.filter(player => isGoalkeeperPosition(player.position))
    : scopedPlayers.filter(player => player.teamId === category.id);
}

export function attendanceCategoryId(record: RecordLink, player: RosterPlayer, trainings: Session[], matches: Session[]): string {
  const session = record.sessionType === 'training'
    ? trainings.find(item => item.id === record.trainingId)
    : matches.find(item => item.id === record.matchId);
  return session?.teamId || player.teamId;
}
