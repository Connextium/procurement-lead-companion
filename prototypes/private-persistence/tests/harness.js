import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

export const ids = {
  owner: "10000000-0000-4000-8000-000000000001",
  member: "10000000-0000-4000-8000-000000000002",
  outsider: "10000000-0000-4000-8000-000000000003",
  teammate: "10000000-0000-4000-8000-000000000004",
  org: "20000000-0000-4000-8000-000000000001",
  otherOrg: "20000000-0000-4000-8000-000000000002",
  buyer: "30000000-0000-4000-8000-000000000001",
  supplier: "30000000-0000-4000-8000-000000000002",
  other: "30000000-0000-4000-8000-000000000003",
  personal: "30000000-0000-4000-8000-000000000004",
};
let counter = 0;
export const recordId = () =>
  `40000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
export const keys = {
  v1: Buffer.alloc(32, 1).toString("base64"),
  v2: Buffer.alloc(32, 2).toString("base64"),
};
export async function database(dataDir) {
  const db = new PGlite(dataDir);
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
    "prototypes/private-persistence/migrations/20261217000100_private_persistence.sql",
  ])
    await db.exec(
      await readFile(new URL(`../../../${path}`, import.meta.url), "utf8"),
    );
  for (const [name, id] of Object.entries(ids).filter(([name]) =>
    ["owner", "member", "outsider", "teammate"].includes(name),
  ))
    await db.query("insert into auth.users values ($1,$2,now())", [
      id,
      `${name}@prototype.test`,
    ]);
  await db.query(
    "insert into worktime.organizations(id,owner_id,name,code) values ($1,$2,'First','FIRST'),($3,$4,'Other','OTHER')",
    [ids.org, ids.owner, ids.otherOrg, ids.outsider],
  );
  for (const [workspace, organization, owner, scope] of [
    [ids.buyer, ids.org, ids.owner, "buyer"],
    [ids.supplier, ids.org, ids.owner, "supplier"],
    [ids.other, ids.otherOrg, ids.outsider, "buyer"],
    [ids.personal, null, ids.owner, "buyer"],
  ])
    await db.query(
      "insert into worktime.workspaces(id,organization_id,owner_id,name,scope) values($1,$2,$3,'Prototype',$4)",
      [workspace, organization, owner, scope],
    );
  for (const actor of [ids.member, ids.teammate]) {
    await db.query(
      "insert into worktime.organization_members(organization_id,user_id) values($1,$2)",
      [ids.org, actor],
    );
    await db.query(
      "insert into worktime.workspace_grants(workspace_id,user_id,granted_by) values($1,$2,$3)",
      [ids.buyer, actor, ids.owner],
    );
  }
  return { db, client: (userId, role) => rpcClient(db, userId, role) };
}

export function rpcClient(db, userId, role = "authenticated") {
  return {
    rpc: async (name, args = {}) => {
      if (
        !/^(wc_persistence_|worktime_)[a-z_]+$/.test(name) ||
        !["anon", "authenticated", "service_role"].includes(role)
      )
        throw Error("Invalid test RPC.");
      const entries = Object.entries(args);
      if (entries.some(([key]) => !/^[a-z_]+$/.test(key)))
        throw Error("Invalid test parameter.");
      try {
        const data = await db.transaction(async (tx) => {
          await tx.exec(`set local role ${role}`);
          await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [
            userId ?? "",
          ]);
          const result = await tx.query(
            `select public.${name}(${entries.map(([key], index) => `${key} => $${index + 1}`).join(",")}) as data`,
            entries.map(([, value]) =>
              typeof value === "object" && value !== null
                ? JSON.stringify(value)
                : value,
            ),
          );
          return result.rows[0].data;
        });
        return { data, error: null };
      } catch (error) {
        return {
          data: null,
          error: { code: error.code, message: error.message },
        };
      }
    },
  };
}
