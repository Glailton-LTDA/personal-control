import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { createManualExtractHandler } from "./handler.js";
const env = (key: string) => Deno.env.get(key);
Deno.serve(createManualExtractHandler({
  env,
  createUserClient: (token: string) => createClient(env("SUPABASE_URL")!, env("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: token } }, auth: { persistSession: false, autoRefreshToken: false } }),
  createAdminClient: () => createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } }),
}));
