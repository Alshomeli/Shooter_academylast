import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.4";

export const READ_ROLES = {
  search_players: ["manager", "accountant", "receptionist", "coach"],
  list_coaches: ["manager", "accountant", "receptionist"],
  list_teams: ["manager", "accountant", "receptionist", "coach"],
  list_unpaid_subscriptions: ["manager", "accountant"],
  list_attendance: ["manager", "accountant", "receptionist", "coach"],
  list_evaluations: ["manager", "coach"],
  list_registration_requests: ["manager"],
} as const;
export type ReadOperation = keyof typeof READ_ROLES;
export function canRead(operation: string, role: string): operation is ReadOperation {
  return Object.hasOwn(READ_ROLES, operation) &&
    (READ_ROLES[operation as ReadOperation] as readonly string[]).includes(role);
}
export function normalizeName(value: string): string {
  return value.normalize("NFKC").replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").toLowerCase().trim().replace(/\s+/g, " ");
}
export function pageInput(params: Record<string, unknown>) {
  const offset = params.offset === undefined ? 0 : params.offset, limit = params.limit === undefined ? 25 : params.limit;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000 ||
      typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw new ReadError(400, "invalid_pagination");
  }
  return { offset, limit };
}
export class ReadError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}
function optionalText(value: unknown, max = 100): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new ReadError(400, "invalid_filter");
  return value.trim();
}
function date(value: unknown): string | undefined {
  const s = optionalText(value, 10);
  if (s && (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0,10) !== s)) {
    throw new ReadError(400, "invalid_date");
  }
  return s;
}
// All business queries use the authenticated user's client, never service_role.
export async function readOperations(client: SupabaseClient, staff: {id:string;role:string}, operation: string, params: Record<string, unknown>) {
  if (!canRead(operation, staff.role)) throw new ReadError(403, "insufficient_role");
  const allowedFilters: Record<ReadOperation, readonly string[]> = {
    search_players: ["name","teamId","status"],
    list_coaches: [],
    list_teams: [],
    list_unpaid_subscriptions: ["playerId","teamId"],
    list_attendance: ["playerId","teamId","from","to","status"],
    list_evaluations: ["playerId","teamId","from","to","status"],
    list_registration_requests: ["status"],
  };
  if (Object.keys(params).some(key => !["offset","limit",...allowedFilters[operation]].includes(key))) {
    throw new ReadError(400,"unsupported_filter");
  }
  const {offset,limit} = pageInput(params);
  const teamId = optionalText(params.teamId);
  const playerId = optionalText(params.playerId);
  const name = optionalText(params.name);
  const from = date(params.from), to = date(params.to);
  if (from && to && from > to) throw new ReadError(400,"invalid_date_range");
  const playerStatus = optionalText(params.status,30);
  // Search Arabic spelling variants across bounded RLS-visible pages. Never silently truncate a search.
  if (operation === "search_players" && name) {
    const needle = normalizeName(name);
    if (!needle) throw new ReadError(400,"invalid_name");
    const matches: Record<string,unknown>[] = [];
    for (let start=0; start<10000; start+=200) {
      let q = client.from("players").select("id,name,team_id,status,position,teams(name,age_group)").is("archived_at",null);
      if (teamId) q=q.eq("team_id",teamId);
      if (playerStatus) q=q.eq("status",playerStatus);
      const {data,error} = await q.order("id").range(start,start+199);
      if (error) throw new ReadError(500,"read_failed");
      const rows = data ?? [];
      matches.push(...rows.filter(row=>typeof row.name === "string" && normalizeName(row.name).includes(needle)));
      if(rows.length<200) return {rows:matches.slice(offset,offset+limit),total:matches.length,offset,limit,hasMore:offset+limit<matches.length};
    }
    throw new ReadError(422,"search_scope_too_large");
  }
  let q;
  switch(operation) {
    case "search_players":
      q=client.from("players").select("id,name,team_id,status,position,teams(name,age_group)",{count:"exact"}).is("archived_at",null);
      if(teamId) q=q.eq("team_id",teamId);
      if(playerStatus) q=q.eq("status",playerStatus);
      break;
    case "list_coaches":
      q=client.from("staff").select("id,name,role,status,coach_kind",{count:"exact"}).eq("role","coach").eq("status","active");
      break;
    case "list_teams":
      q=client.from("teams").select("id,name,age_group,category_kind,status,training_days,training_time",{count:"exact"});
      if(staff.role==="coach") {
        // Team RLS is broad: restrict this directory to directly assigned teams.
        const {data:visiblePlayers,error:scopeError}=await client.from("players").select("team_id").is("archived_at",null);
        if(scopeError) throw new ReadError(500,"read_failed");
        const visibleIds = [...new Set((visiblePlayers??[]).map(row=>row.team_id).filter(Boolean))];
        // Include inherited assistant and goalkeeper scopes only where player RLS authorizes access.
        const {data,error}=await client.from("teams").select("id").eq("coach_id",staff.id);
        if(error) throw new ReadError(500,"read_failed");
        const ids=[...new Set([...(data??[]).map(row=>row.id),...visibleIds])];
        if(!ids.length) return {rows:[],total:0,offset,limit,hasMore:false};
        q=q.in("id",ids);
      }
      break;
    case "list_unpaid_subscriptions":
      q=client.from("subscriptions").select("id,player_id,amount,start_date,end_date,status,players(name,team_id,teams(name,age_group))",{count:"exact"}).eq("status","unpaid");
      if(playerId) q=q.eq("player_id",playerId);
      if(teamId) {
        // An inner embed is required when filtering the parent subscription rows by team.
        q=client.from("subscriptions").select("id,player_id,amount,start_date,end_date,status,players!inner(name,team_id,teams(name,age_group))",{count:"exact"}).eq("status","unpaid").eq("players.team_id",teamId);
        if(playerId) q=q.eq("player_id",playerId);
      }
      break;
    case "list_attendance":
      q=client.from("attendance").select("id,player_id,session_date,session_type,status,players!inner(name,team_id)",{count:"exact"});
      if(playerId) q=q.eq("player_id",playerId);
      if(teamId) q=q.eq("players.team_id",teamId);
      if(from) q=q.gte("session_date",from);
      if(to) q=q.lte("session_date",to);
      if(playerStatus) q=q.eq("status",playerStatus);
      break;
    case "list_evaluations":
      q=client.from("player_evaluations").select("id,player_id,team_id,evaluation_date,status,players!inner(name)",{count:"exact"});
      if(playerId) q=q.eq("player_id",playerId);
      if(teamId) q=q.eq("team_id",teamId);
      if(from) q=q.gte("evaluation_date",from);
      if(to) q=q.lte("evaluation_date",to);
      if(playerStatus) q=q.eq("status",playerStatus);
      break;
    case "list_registration_requests":
      q=client.from("registration_applications").select("id,status,registration_type,submitted_at",{count:"exact"});
      if(playerStatus) q=q.eq("status",playerStatus);
      else q=q.in("status",["pending","under_review","needs_info"]);
      break;
  }
  const {data,error,count}=await q.order("id").range(offset,offset+limit-1);
  if(error || count===null) throw new ReadError(500,"read_failed");
  return {rows:data??[],total:count,offset,limit,hasMore:offset+limit<count,
    ...(operation==="list_unpaid_subscriptions"?{currency:"BHD"}:{})};
}
