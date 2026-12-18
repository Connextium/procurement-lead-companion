import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AppError } from "../../server/contracts.js";

const badEnvelope = () =>
  new AppError(
    503,
    "persistence_unavailable",
    "The encrypted context could not be opened.",
  );
function decode(value, length) {
  if (typeof value !== "string") throw badEnvelope();
  const bytes = Buffer.from(value, "base64");
  if (
    bytes.toString("base64") !== value ||
    (length !== undefined && bytes.length !== length)
  )
    throw badEnvelope();
  return bytes;
}
function encrypt(bytes, key, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}
function decrypt(envelope, key, aad) {
  const cipher = createDecipheriv("aes-256-gcm", key, decode(envelope.iv, 12), {
    authTagLength: 16,
  });
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(decode(envelope.tag, 16));
  return Buffer.concat([cipher.update(decode(envelope.data)), cipher.final()]);
}

// Separate keys from integration credentials. Real rollout should put these KEKs in KMS.
export function createContextVault({ keys, activeKey, namespace }) {
  if (
    !/^[a-z0-9_-]{1,40}$/.test(namespace ?? "") ||
    !Object.hasOwn(keys ?? {}, activeKey)
  )
    throw Error(
      "Configure a prototype namespace and active context encryption key.",
    );
  const ring = new Map(
    Object.entries(keys).map(([id, raw]) => {
      if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id))
        throw Error("Invalid context key identifier.");
      return [id, decode(raw, 32)];
    }),
  );
  const aad = (context, kid, domain) =>
    JSON.stringify([
      "work-companion-context",
      namespace,
      1,
      kid,
      domain,
      context,
    ]);
  return {
    seal(value, context) {
      const dek = randomBytes(32);
      try {
        return {
          v: 1,
          kid: activeKey,
          ...encrypt(
            Buffer.from(JSON.stringify(value)),
            dek,
            aad(context, activeKey, "payload"),
          ),
          wrapped_key: encrypt(
            dek,
            ring.get(activeKey),
            aad(context, activeKey, "key"),
          ),
        };
      } finally {
        dek.fill(0);
      }
    },
    open(envelope, context) {
      let dek;
      try {
        if (envelope?.v !== 1 || !ring.has(envelope.kid)) throw badEnvelope();
        dek = decrypt(
          envelope.wrapped_key,
          ring.get(envelope.kid),
          aad(context, envelope.kid, "key"),
        );
        if (dek.length !== 32) throw badEnvelope();
        return JSON.parse(
          decrypt(
            envelope,
            dek,
            aad(context, envelope.kid, "payload"),
          ).toString("utf8"),
        );
      } catch {
        throw badEnvelope();
      } finally {
        dek?.fill(0);
      }
    },
  };
}

export const encryptionContext = (
  scope,
  recordId,
  visibility,
  revision,
  compartment,
) => [
  scope.workspace_id,
  scope.organization_id,
  scope.scope,
  visibility === "private" ? scope.actor_id : null,
  recordId,
  visibility,
  revision,
  compartment,
];
