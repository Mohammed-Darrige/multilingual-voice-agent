import type { KnowledgeSlice } from "./links";
import { SAMPLE_PROJECT_SLICE } from "./sample-project";

export const KNOWLEDGE_SLICES: Record<string, KnowledgeSlice> = {
  "voice-core": SAMPLE_PROJECT_SLICE,
};

export const ALLOWED_TOPICS = Object.keys(KNOWLEDGE_SLICES) as Array<keyof typeof KNOWLEDGE_SLICES>;

export function getKnowledgeSlice(topic: string): KnowledgeSlice | null {
  const key = topic.trim().toLowerCase();
  return KNOWLEDGE_SLICES[key] || null;
}
