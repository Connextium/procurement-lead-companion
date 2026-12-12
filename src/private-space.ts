import { z } from "zod";
import type { CreateInput, QuoteInput, Member } from "./types";
import { privateSpaceKey, type AppPage, appPages } from "./workspaces.ts";
import type { StoragePort } from "./demo-session";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  tools?: number;
  agentName?: string;
};
export type PrivateSpaceState = {
  version: 1;
  page: AppPage;
  selectedId?: string;
  chat: ChatMessage[];
  advisorThreads: Record<string, ChatMessage[]>;
  chatInput: string;
  advisorInput: string;
  create: CreateInput;
  quoteDrafts: Record<string, QuoteInput>;
  reviewNote: string;
  mandate: string;
  reviewCaseId?: string;
  reviewMode?: "approve" | "renegotiate";
  decisionKey?: string;
  agentId: string;
  search: string;
  statusFilter: string;
};
const message = z
  .object({
    id: z.string().max(80),
    role: z.enum(["user", "assistant"]),
    text: z.string().max(40000),
    tools: z.number().optional(),
    agentName: z.string().max(120).optional(),
  })
  .strict();
const stateSchema = z
  .object({
    version: z.literal(1),
    page: z.enum(appPages),
    selectedId: z.string().max(160).optional(),
    chat: z.array(message).max(100),
    advisorThreads: z.record(z.string(), z.array(message).max(100)),
    chatInput: z.string().max(4000),
    advisorInput: z.string().max(4000),
    create: z
      .object({
        supplier_org_id: z.string().max(100),
        buyer_mandate: z.string().max(30000),
        buyer_opening_ask: z.string().max(30000).optional(),
        max_rounds: z.number(),
        part_number: z.string().max(200).optional(),
        item_specification: z.string().max(10000).optional(),
      })
      .strict(),
    quoteDrafts: z.record(
      z.string(),
      z
        .object({
          supplier_mandate: z.string().max(30000),
          supplier_opening_quote: z.string().max(30000),
        })
        .strict(),
    ),
    reviewNote: z.string().max(4000),
    mandate: z.string().max(30000),
    reviewCaseId: z.string().max(160).optional(),
    reviewMode: z.enum(["approve", "renegotiate"]).optional(),
    decisionKey: z.uuid().optional(),
    agentId: z.string().max(40),
    search: z.string().max(300),
    statusFilter: z.string().max(80),
  })
  .strict();
export function emptyPrivateSpace(): PrivateSpaceState {
  return {
    version: 1,
    page: "home",
    chat: [],
    advisorThreads: {},
    chatInput: "",
    advisorInput: "",
    create: {
      supplier_org_id: "",
      buyer_mandate: "",
      buyer_opening_ask: "",
      max_rounds: 6,
      part_number: "",
      item_specification: "",
    },
    quoteDrafts: {},
    reviewNote: "",
    mandate: "",
    agentId: "negotiation-advisor",
    search: "",
    statusFilter: "all",
  };
}

// Browser persistence is for the synthetic demo only. Connected records stay in memory until the durable private-space service is enabled.
export function createPrivateSpaceStore(
  userId: string,
  storage: StoragePort | null = null,
) {
  const cache = new Map<string, PrivateSpaceState>();
  const key = (member: Member) =>
    `work-companion.demo-space.v1:${privateSpaceKey(userId, member)}`;
  return {
    read(member: Member): PrivateSpaceState {
      const id = key(member);
      const existing = cache.get(id);
      if (existing) return structuredClone(existing);
      try {
        const raw = storage?.getItem(id);
        if (raw) {
          const data = stateSchema.parse(JSON.parse(raw));
          cache.set(id, data);
          return structuredClone(data);
        }
      } catch {}
      return emptyPrivateSpace();
    },
    write(member: Member, snapshot: PrivateSpaceState) {
      // Bounds keep long-running browser demos within storage limits.
      const bounded = {
        ...snapshot,
        chat: snapshot.chat.slice(-100),
        quoteDrafts: Object.fromEntries(
          Object.entries(snapshot.quoteDrafts).slice(-50),
        ),
        advisorThreads: Object.fromEntries(
          Object.entries(snapshot.advisorThreads)
            .slice(-30)
            .map(([id, thread]) => [id, thread.slice(-100)]),
        ),
      };
      const parsed = stateSchema.safeParse(bounded);
      if (!parsed.success) return;
      const data = parsed.data;
      cache.set(key(member), structuredClone(data));
      try {
        storage?.setItem(key(member), JSON.stringify(data));
      } catch {}
    },
    clearMemory() {
      cache.clear();
    },
  };
}
