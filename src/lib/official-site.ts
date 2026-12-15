export const OFFICIAL_ORIGIN = 'https://shooter.academy';

// Only production aliases move. Keep preview and local auth sessions on their own origin.
export function officialRedirect({ hostname, pathname, search, hash }: Pick<Location, 'hostname' | 'pathname' | 'search' | 'hash'>) {
  if (hostname !== 'shooter-academy-new-1vvk.bolt.host' && hostname !== 'www.shooter.academy') return null;
  // The authority is fixed even for paths starting with //, and auth fragments stay intact.
  return OFFICIAL_ORIGIN + pathname + search + hash;
}
