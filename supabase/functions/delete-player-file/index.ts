import { createClient } from "npm:@supabase/supabase-js@2";
import { deletePlayerDocument, removeObjectIdempotently, type ActiveStaff } from "./core.ts";

const ALLOWED_ORIGINS = new Set([
  "https://shooter.academy",
  "https://www.shooter.academy",
  "https://shooter-academy-new-1vvk.bolt.host",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

const corsHeadersFor = (origin: string | null) => ({
  "Access-Control-Allow-Origin":
    origin && ALLOWED_ORIGINS.has(origin) ? origin : "https://shooter.academy",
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

async function getActiveStaff(admin: ReturnType<typeof createClient>, userId: string): Promise<ActiveStaff | null> {
  const { data, error } = await admin
    .from("staff")
    .select("role,status")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { role: data.role as string, status: data.status as string };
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

  let staff: ActiveStaff | null;
  try {
    staff = await getActiveStaff(admin, userId);
  } catch (error) {
    console.error("[delete-player-file] staff lookup failed", error instanceof Error ? error.message : "unknown error");
    return json({ error: "Authorization check failed" }, 500, origin);
  }

  const result = await deletePlayerDocument(payload?.documentId, staff, {
    findDocument: async (documentId) => {
      const { data, error } = await admin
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
    deleteMetadata: async (documentId) => {
      const { error } = await admin.from("player_documents").delete().eq("id", documentId);
      if (error) throw error;
    },
  });
  return json(result.body, result.status, origin);
});
