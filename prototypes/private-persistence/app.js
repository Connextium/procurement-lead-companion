import express from "express";
import { createServerClient } from "@supabase/ssr";
import { stringifySetCookie } from "cookie";
import { z } from "zod";
import { AppError } from "../../server/contracts.js";
import { createContextVault } from "./vault.js";
import {
  createPersistenceService,
  registerPersistenceRoutes,
} from "./service.js";

export function createPrototypeApp({
  env = process.env,
  authFactory,
  fetcher = fetch,
} = {}) {
  if (
    env.PERSISTENCE_PROTOTYPE_ENABLED !== "true" ||
    !["local", "staging"].includes(env.PERSISTENCE_ENVIRONMENT) ||
    env.NODE_ENV === "production" ||
    env.VERCEL_ENV === "production"
  )
    throw Error("Private persistence is an opt-in local/staging prototype.");
  const origin = new URL(env.PERSISTENCE_APP_ORIGIN ?? "http://127.0.0.1:3201");
  if (
    origin.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(origin.hostname) ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  )
    throw Error(
      "The standalone prototype accepts a loopback HTTP origin only.",
    );
  if (
    !authFactory &&
    !(env.PERSISTENCE_SUPABASE_URL && env.PERSISTENCE_SUPABASE_PUBLISHABLE_KEY)
  )
    throw Error("Configure an isolated Supabase project explicitly.");
  const vault = createContextVault({
    keys: JSON.parse(env.PERSISTENCE_KEYS_JSON ?? "{}"),
    activeKey: env.PERSISTENCE_ACTIVE_KEY,
    namespace: env.PERSISTENCE_ENVIRONMENT,
  });
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.use((req, res, next) => {
    res.set({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      Vary: "Cookie, X-Workspace",
    });
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      (req.get("Origin") !== origin.origin ||
        req.get("Sec-Fetch-Site") === "cross-site")
    )
      return next(
        new AppError(
          403,
          "origin_required",
          "Use the prototype application to save changes.",
        ),
      );
    next();
  });
  // Local process limit; deployment needs a shared rate limiter as well.
  const limits = new Map();
  app.use((req, res, next) => {
    const now = Date.now(),
      key = req.ip;
    for (const [address, entry] of limits)
      if (entry.until <= now) limits.delete(address);
    const entry = limits.get(key) ?? { count: 0, until: now + 60000 };
    limits.set(key, entry);
    if (++entry.count > 120)
      return next(new AppError(429, "rate_limit", "Try again in a moment."));
    next();
  });
  app.use(async (req, res, next) => {
    const client = authFactory
      ? authFactory(req, res)
      : createServerClient(
          env.PERSISTENCE_SUPABASE_URL,
          env.PERSISTENCE_SUPABASE_PUBLISHABLE_KEY,
          {
            global: { fetch: fetcher },
            cookieOptions: {
              path: "/",
              httpOnly: true,
              sameSite: "lax",
              secure: false,
            },
            cookies: {
              getAll() {
                return (req.get("Cookie") ?? "").split(";").flatMap((item) => {
                  const pos = item.indexOf("=");
                  if (pos < 0) return [];
                  try {
                    return [
                      {
                        name: item.slice(0, pos).trim(),
                        value: decodeURIComponent(item.slice(pos + 1)),
                      },
                    ];
                  } catch {
                    return [];
                  }
                });
              },
              setAll(values) {
                for (const { name, value, options } of values)
                  res.append(
                    "Set-Cookie",
                    stringifySetCookie({
                      ...options,
                      name,
                      value,
                      path: "/",
                      httpOnly: true,
                      secure: false,
                      sameSite: "lax",
                    }),
                  );
              },
            },
          },
        );
    const { data, error } = await client.auth.getUser();
    if (error || !data?.user)
      throw new AppError(
        401,
        "sign_in_required",
        "Sign in with a verified account.",
      );
    req.authClient = client;
    req.userId = data.user.id;
    next();
  });
  app.use(express.json({ limit: "768kb" }));
  registerPersistenceRoutes(app, createPersistenceService(vault));
  app.use((req, res) => res.status(404).json({ error: "not_found" }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status =
      error instanceof z.ZodError
        ? 400
        : error.type === "entity.too.large"
          ? 413
          : error.type === "entity.parse.failed"
            ? 400
            : error instanceof AppError
              ? error.status
              : 503;
    // No request bodies, cookie values, DB messages, keys or chat text in logs/errors.
    res.status(status).json({
      error:
        error instanceof AppError
          ? error.code
          : status === 400
            ? "invalid_input"
            : "persistence_unavailable",
      message:
        error instanceof AppError
          ? error.message
          : "The private persistence request could not be completed.",
    });
  });
  return app;
}
