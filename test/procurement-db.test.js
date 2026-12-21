import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("workspace and procurement database policies run against PostgreSQL", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`);
    for (const path of [
      "supabase/migrations/20261212000100_worktime_workspaces.sql",
      "supabase/migrations/20261213000100_procurement_modules.sql",
      "supabase/migrations/20261213000200_organization_codes.sql",
      "supabase/migrations/20261214000100_organization_integrations.sql",
      "supabase/migrations/20261214000200_organization_connection_units.sql",
      "supabase/migrations/20261214000300_connection_unit_crud.sql",
      "supabase/migrations/20261214000400_oauth_client_names.sql",
      "supabase/migrations/20261215000200_supplier_sourcing_events.sql",
      "supabase/migrations/20261215000300_organization_supplier_sourcing.sql",
      "supabase/migrations/20261219000100_private_persistence.sql",
      "supabase/migrations/20261219000200_private_workspace_heads.sql",
      "supabase/tests/workspaces.sql",
      "supabase/tests/procurement.sql",
      "supabase/tests/organization-integrations.sql",
    ])
      await db.exec(
        await readFile(new URL(`../${path}`, import.meta.url), "utf8"),
      );
  } finally {
    await db.close();
  }
});
