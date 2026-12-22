import type { Agent } from "@budget-buddy/api-client";

export const sampleAgents: Agent[] = [
  {
    id: "one",
    name: "Claude on my laptop",
    scope: "write",
    createdAt: "2026-02-02T09:00:00Z",
    lastUsedAt: "2026-03-09T18:20:00Z",
  },
  {
    id: "two",
    name: "The helper in the kitchen that only answers",
    scope: "read",
    createdAt: "2026-03-01T09:00:00Z",
    lastUsedAt: null,
  },
];
