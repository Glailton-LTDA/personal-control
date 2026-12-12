import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { createEmailHandler } from "./handler.ts";
import { createEmailDependencies } from "./delivery.ts";
Deno.serve(
  createEmailHandler(
    createEmailDependencies(createClient, (key) => Deno.env.get(key)),
  ),
);
