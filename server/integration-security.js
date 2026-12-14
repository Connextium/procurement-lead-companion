import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { AppError } from "./contracts.js";

export function secretVault(env) {
  const parse = (raw) => {
    const key = Buffer.from(raw ?? "", "base64");
    if (key.length !== 32 || key.toString("base64") !== raw)
      throw new Error(
        "Integration encryption keys must be 32 bytes encoded as base64.",
      );
    return key;
  };
  if (!env.INTEGRATION_ENCRYPTION_KEY) return null;
  const current = parse(env.INTEGRATION_ENCRYPTION_KEY);
  const keys = [
    current,
    ...JSON.parse(env.INTEGRATION_PREVIOUS_ENCRYPTION_KEYS_JSON ?? "[]").map(
      parse,
    ),
  ];
  const id = (key) =>
    createHash("sha256").update(key).digest("hex").slice(0, 16);
  return {
    seal(secret, context) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", current, iv);
      c.setAAD(Buffer.from(context));
      const encrypted = Buffer.concat([c.update(secret, "utf8"), c.final()]);
      return [
        "v1",
        id(current),
        iv.toString("base64"),
        c.getAuthTag().toString("base64"),
        encrypted.toString("base64"),
      ].join(".");
    },
    open(sealed, context) {
      try {
        const [version, keyId, iv, tag, data] = sealed.split(".");
        const key = keys.find((k) => id(k) === keyId);
        if (version !== "v1" || !key) throw Error();
        const c = createDecipheriv(
          "aes-256-gcm",
          key,
          Buffer.from(iv, "base64"),
        );
        c.setAAD(Buffer.from(context));
        c.setAuthTag(Buffer.from(tag, "base64"));
        return Buffer.concat([
          c.update(Buffer.from(data, "base64")),
          c.final(),
        ]).toString("utf8");
      } catch {
        throw new AppError(
          503,
          "credential_storage_unavailable",
          "This connection's credential could not be opened. Check the server encryption key or replace the credential.",
        );
      }
    },
  };
}
export const connectionContext = (c) =>
  JSON.stringify(["negotiator", c.organization_id, c.environment, c.scope]);
export function isPublicAddress(address) {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split(".").map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 192 &&
        ((b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  const value = address.toLowerCase();
  const [prefix, range] = value.split(":").map((part) => parseInt(part, 16));
  if (prefix === 0x2002 || (prefix === 0x2001 && range <= 0x1ff)) return false;
  return (
    isIP(value) === 6 &&
    /^(2|3)[0-9a-f]{3}:/.test(value) &&
    !value.startsWith("2001:db8:")
  );
}
export function endpointPolicy(
  env,
  { lookup = dnsLookup, fetcher = fetch } = {},
) {
  const origins = JSON.parse(
    env.NEGOTIATOR_ALLOWED_ORIGINS_JSON ??
      JSON.stringify([
        env.NEGOTIATOR_API_ORIGIN ??
          "https://negotiator-api-support.vercel.app",
      ]),
  );
  if (!Array.isArray(origins) || !origins.length)
    throw Error("Configure approved Negotiator origins.");
  function origin(raw) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new AppError(
        400,
        "endpoint_not_allowed",
        "Enter an approved HTTPS API origin.",
      );
    }
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      u.pathname !== "/" ||
      u.port ||
      isIP(u.hostname) ||
      u.hostname === "localhost" ||
      u.hostname.endsWith(".local") ||
      u.hostname.endsWith(".internal")
    )
      throw new AppError(
        400,
        "endpoint_not_allowed",
        "Use an approved public HTTPS API origin without a path or credentials.",
      );
    return u.origin;
  }
  const allowed = origins.map(origin);
  function validate(api, mcp) {
    const apiOrigin = origin(api);
    const endpoint = new URL(mcp ?? `${apiOrigin}/mcp`);
    if (
      !allowed.includes(apiOrigin) ||
      endpoint.origin !== apiOrigin ||
      endpoint.pathname !== "/mcp" ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.username ||
      endpoint.password
    )
      throw new AppError(
        400,
        "endpoint_not_allowed",
        "Choose an approved API origin and its /mcp endpoint.",
      );
    return { api_origin: apiOrigin, mcp_endpoint: endpoint.href };
  }
  return {
    origins: allowed,
    validate,
    fetch: async (url, options) => {
      const u = new URL(url);
      if (!allowed.includes(u.origin) || u.username || u.password)
        throw new AppError(
          400,
          "endpoint_not_allowed",
          "The connection destination is not approved.",
        );
      const addresses = await lookup(u.hostname, { all: true, verbatim: true });
      if (
        !addresses.length ||
        addresses.some((a) => !isPublicAddress(a.address))
      )
        throw new AppError(
          400,
          "endpoint_not_allowed",
          "The connection must resolve to public network addresses.",
        );
      return fetcher(url, { ...options, redirect: "error" });
    },
  };
}
