import { z } from "zod";
import type { CreateInput, QuoteInput, Member } from "./types";
import { privateSpaceKey, type AppPage } from "./workspaces.ts";
import type { StoragePort } from "./demo-session";
import {
  snapshotSchema,
  procurementDraftSchema,
} from "../shared/private-space-schema.js";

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
  procurement?: z.infer<typeof procurementDraftSchema>;
};
export type ProcurementDraft = z.infer<typeof procurementDraftSchema>;
export const privateSpaceSchema = snapshotSchema;
const stateSchema = snapshotSchema;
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
    retain(members: Member[]) {
      const allowed = new Set(members.map(key));
      for (const id of cache.keys()) if (!allowed.has(id)) cache.delete(id);
    },
  };
}
