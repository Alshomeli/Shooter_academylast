import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { deletePlayerDocument, removeObjectIdempotently, type FileActor } from "./core.ts";

const ALLOWED_ORIGINS = new Set([
  "https://shooter.academy",
  "https://bolt.new",
  "https://www.shooter.academy",
  "https://shooter-academy-new-1vvk.bolt.host",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

const corsHeadersFor = (origin: string | null) => ({
  "Access-Control-Allow-Origin":
    origin && (ALLOWED_ORIGINS.has(origin) ||
      /^https:\/\/sb1-ocfcalnf[-a-z0-9]*\.(?:local-credentialless\.)?webcontainer-api\.io$/.test(origin))
      ? origin : "https://shooter.academy",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
  "Vary": "Origin",
});

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(origin), "Content-Type": "application/json" },
  });
}

async function getCallerId(req: Request): Promise<string | null> {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await client.auth.getUser(authHeader.slice(7));
  if (error || !data.user) return null;
  return data.user.id;
}

async function getFileActor(admin: SupabaseClient, userId: string): Promise<FileActor | null> {
  const { data, error } = await admin
    .from("staff")
    .select("id,role,status,coach_kind")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (data) return { id: data.id, role: data.role, status: data.status, coachKind: data.coach_kind };

  const { data: parent, error: parentError } = await admin.from("parents")
    .select("id,status").eq("user_id", userId).maybeSingle();
  if (parentError) throw parentError;
  return parent ? { id: parent.id, role: "parent", status: parent.status } : null;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeadersFor(origin) });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, origin);

  const userId = await getCallerId(req);
  if (!userId) return json({ error: "Authentication required" }, 401, origin);

  let payload: { documentId?: unknown };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let actor: FileActor | null;
  try {
    actor = await getFileActor(admin, userId);
  } catch (error) {
    console.error("[delete-player-file] account lookup failed", error instanceof Error ? error.message : "unknown error");
    return json({ error: "Authorization check failed" }, 500, origin);
  }

  // Respect the caller's row policies, then check direct assignment separately.
  // Read permission alone also includes assistants and goalkeeper coaches.
  const caller = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization")! } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const result = await deletePlayerDocument(payload?.documentId, actor, {
    ownsFamilyUpload: async (document) => {
      const { data, error } = await caller.rpc("my_family_uploads")
        .select("document_id").eq("document_id", document.id)
        .eq("player_id", document.player_id).eq("file_path", document.file_path).maybeSingle();
      if (error) throw error;
      return data?.document_id === document.id;
    },
    directCoachId: async (playerId) => {
      const { data: player, error } = await caller.from("players")
        .select("team_id").eq("id", playerId).is("archived_at", null).maybeSingle();
      if (error) throw error;
      if (!player?.team_id) return null;
      const { data: team, error: teamError } = await caller.from("teams")
        .select("coach_id").eq("id", player.team_id).eq("status", "active")
        .eq("category_kind", "team").maybeSingle();
      if (teamError) throw teamError;
      return team?.coach_id ?? null;
    },
    findDocument: async (documentId) => {
      const { data, error } = await caller
        .from("player_documents")
        .select("id,file_path,player_id")
        .eq("id", documentId)
        .maybeSingle();
      if (error) throw error;
      return data as { id: string; file_path: string; player_id: string | null } | null;
    },
    findPromotedRegistrationLink: async (filePath, playerId) => {
      const { data: source, error: sourceError } = await admin
        .from("registration_documents")
        .select("application_id,child_id,approved_player_id")
        .eq("storage_path", filePath)
        .eq("approved_player_id", playerId)
        .maybeSingle();
      if (sourceError) throw sourceError;
      if (!source?.child_id) return null;

      const { data: child, error: childError } = await admin
        .from("registration_children")
        .select("id,application_id,approved_player_id")
        .eq("id", source.child_id)
        .maybeSingle();
      if (childError) throw childError;
      if (!child) return null;

      return {
        applicationId: source.application_id as string,
        childId: source.child_id as string,
        approvedPlayerId: source.approved_player_id as string | null,
        linkedChildId: child.id as string,
        linkedChildApplicationId: child.application_id as string,
        linkedChildApprovedPlayerId: child.approved_player_id as string | null,
      };
    },
    isUnlinkedLegacyFile: async (path, applicationId, childId) => {
      // Old imports can outlive a registration. Any remaining reference blocks
      // this exception, including an inconsistent or partially linked source.
      const results = await Promise.all([
        admin.from("registration_documents").select("id").eq("storage_path", path).limit(1),
        admin.from("registration_applications").select("id").eq("id", applicationId).limit(1),
        admin.from("registration_children").select("id").eq("id", childId).limit(1),
        admin.from("payment_proofs").select("proof_path").eq("proof_path", path).limit(1),
        admin.from("family_payment_receipts").select("proof_path").eq("proof_path", path).limit(1),
      ]);
      return results.every(({ data, error }) => !error && data?.length === 0);
    },
    removeObject: async (path) => {
      const bucket = admin.storage.from("player-documents");
      await removeObjectIdempotently(async () => {
        const { error } = await bucket.remove([path]);
        if (error) throw error;
      }, async () => {
        const { data, error } = await bucket.download(path);
        if (error) {
          if (String((error as { statusCode?: unknown }).statusCode) === "404") return false;
          throw error;
        }
        return !!data;
      });
    },
    deleteMetadata: async (document) => {
      const { error } = await admin.from("player_documents").delete()
        .eq("id", document.id).eq("player_id", document.player_id)
        .eq("file_path", document.file_path).select("id").single();
      if (error) throw error;
    },
  });
  return json(result.body, result.status, origin);
});
