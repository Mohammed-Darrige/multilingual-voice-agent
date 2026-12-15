import type { VoiceLocale } from "@/lib/voice-config";

export type VerifiedLinkTarget = "docs" | "github" | "support";

export type VerifiedLink = {
  target: VerifiedLinkTarget;
  label: string;
  url: string;
};

export const VERIFIED_LINKS: Record<VerifiedLinkTarget, VerifiedLink> = {
  docs: {
    target: "docs",
    label: "Documentation",
    url: "https://example.com/docs",
  },
  github: {
    target: "github",
    label: "GitHub Repository",
    url: "https://example.com/github",
  },
  support: {
    target: "support",
    label: "Support Portal",
    url: "https://example.com/support",
  },
};

export type KnowledgeSlice = {
  id: string;
  title: string;
  summary: string;
  highlights: string[];
  links?: Record<string, string>;
  localeLabels?: Record<VoiceLocale, string>;
};
