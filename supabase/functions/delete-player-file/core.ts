export interface FileActor {
  id: string;
  coachKind?: string;
  role: string;
  status: string;
}

export interface PlayerDocument {
  id: string;
  file_path: string;
  player_id: string | null;
}

/** Registration-side rows that prove a promoted file belongs to this player. */
export interface PromotedRegistrationLink {
  applicationId: string;
  childId: string | null;
  approvedPlayerId: string | null;
  linkedChildId: string;
  linkedChildApplicationId: string;
  linkedChildApprovedPlayerId: string | null;
}

export interface DeleteDependencies {
  ownsFamilyUpload: (document: PlayerDocument) => Promise<boolean>;
  directCoachId: (playerId: string) => Promise<string | null>;
  findDocument: (documentId: string) => Promise<PlayerDocument | null>;
  findPromotedRegistrationLink: (
    filePath: string,
    playerId: string,
  ) => Promise<PromotedRegistrationLink | null>;
  isUnlinkedLegacyFile: (path: string, applicationId: string, childId: string) => Promise<boolean>;
  removeObject: (path: string) => Promise<void>;
  deleteMetadata: (document: PlayerDocument) => Promise<void>;
}

export interface DeleteResult {
  status: number;
  body: { success: true } | { error: string };
}

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const fields = error as { statusCode?: unknown; status?: unknown; code?: unknown };
  return [fields.statusCode, fields.status, fields.code].some((value) => String(value) === '404');
}

/** Treat a 404 from remove as success only after an exact-path probe confirms absence. */
export async function removeObjectIdempotently(
  remove: () => Promise<void>,
  objectExists: () => Promise<boolean>,
): Promise<void> {
  try {
    await remove();
  } catch (removeError) {
    if (!isNotFoundError(removeError)) throw removeError;
    let stillExists: boolean;
    try {
      stillExists = await objectExists();
    } catch {
      throw removeError;
    }
    if (stillExists) throw removeError;
  }
}

function pathBelongsToPlayer(path: string, playerId: string | null): boolean {
  if (!playerId || !path.startsWith(`${playerId}/`)) return false;
  const parts = path.split('/');
  return parts.length >= 2 && parts[0] === playerId &&
    parts.slice(1).every((part) => part !== '' && part !== '.' && part !== '..');
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const REGISTRATION_FILENAME = new RegExp(`^${UUID}\\.(?:jpg|png|webp|pdf)$`, 'i');

function registrationPathIds(path: string): { applicationId: string; childId: string } | null {
  const parts = path.split('/');
  if (
    parts.length !== 4 ||
    parts[0] !== 'applications' ||
    !new RegExp(`^${UUID}$`, 'i').test(parts[1]) ||
    !new RegExp(`^${UUID}$`, 'i').test(parts[2]) ||
    !REGISTRATION_FILENAME.test(parts[3])
  ) return null;
  return { applicationId: parts[1], childId: parts[2] };
}

function registrationLinkMatches(
  path: string,
  playerId: string | null,
  link: PromotedRegistrationLink | null,
): boolean {
  if (!playerId || !link) return false;
  const pathIds = registrationPathIds(path);
  if (!pathIds) return false;
  const sameId = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
  return sameId(link.applicationId, pathIds.applicationId) &&
    link.childId !== null && sameId(link.childId, pathIds.childId) &&
    link.approvedPlayerId === playerId &&
    sameId(link.linkedChildId, pathIds.childId) &&
    sameId(link.linkedChildApplicationId, pathIds.applicationId) &&
    link.linkedChildApprovedPlayerId === playerId;
}

/**
 * Delete one exact document object, then its metadata row. Ordinary player paths
 * retain their existing behavior. Registration paths are accepted only when the
 * database proves the exact source document, application, child, and player link.
 * Only a manager can remove an orphaned legacy file with no remaining source.
 * Storage must succeed first so retries remain safe.
 */
export async function deletePlayerDocument(
  documentId: unknown,
  actor: FileActor | null,
  deps: DeleteDependencies,
): Promise<DeleteResult> {
  if (typeof documentId !== 'string' || !documentId.trim()) {
    return { status: 400, body: { error: 'documentId is required' } };
  }
  const denied = { status: 403, body: { error: 'Access denied' } };
  if (!actor?.id || actor.status !== 'active' ||
      !(actor.role === 'manager' || actor.role === 'parent' || (actor.role === 'coach' && actor.coachKind === 'team'))) {
    return denied;
  }

  let row: PlayerDocument | null;
  try {
    row = await deps.findDocument(documentId);
  } catch {
    return { status: 500, body: { error: 'Database lookup failed' } };
  }
  if (!row) return actor.role !== 'manager' ? denied : { status: 404, body: { error: 'Document not found' } };
  if (!row.player_id) return denied;
  if (actor.role === 'coach') {
    try {
      if (await deps.directCoachId(row.player_id) !== actor.id) return denied;
    } catch {
      return { status: 500, body: { error: 'Authorization check failed' } };
    }
  }
  if (row.id !== documentId) {
    return { status: 403, body: { error: 'Path does not match player' } };
  }

  if (row.file_path.startsWith('applications/') || !pathBelongsToPlayer(row.file_path, row.player_id)) {
    const pathIds = registrationPathIds(row.file_path);
    if (!pathIds || !row.player_id) {
      return { status: 403, body: { error: 'Path does not match player' } };
    }
    let link: PromotedRegistrationLink | null;
    try {
      link = await deps.findPromotedRegistrationLink(row.file_path, row.player_id);
      const legacy = !link && actor.role === 'manager' &&
        await deps.isUnlinkedLegacyFile(row.file_path, pathIds.applicationId, pathIds.childId);
      if (!legacy && !registrationLinkMatches(row.file_path, row.player_id, link)) return denied;
    } catch {
      return { status: 500, body: { error: 'Database lookup failed' } };
    }
  }

  // Recheck ownership immediately before removal. Seeing a child's files
  // does not give the family permission to delete a staff upload.
  if (actor.role === 'parent') {
    try {
      if (!await deps.ownsFamilyUpload(row)) return denied;
    } catch {
      return { status: 500, body: { error: 'Authorization check failed' } };
    }
  }

  try {
    await deps.removeObject(row.file_path);
  } catch {
    // Do not discard the only database pointer while the private object remains.
    return { status: 502, body: { error: 'Storage deletion failed; retry the request' } };
  }

  try {
    await deps.deleteMetadata(row);
  } catch {
    // The object may already be gone; the retained row lets a retry repeat the
    // exact storage removal before attempting the metadata deletion again.
    return { status: 500, body: { error: 'Failed to delete document record' } };
  }
  return { status: 200, body: { success: true } };
}
