import { ALL_VOICE_LOCALES, type VoiceLocale } from "@/lib/voice-config";
import { ALLOWED_TOPICS } from "@/templates/knowledge";
import {
  VERIFIED_LINKS,
  type VerifiedLink,
  type VerifiedLinkTarget,
} from "@/templates/knowledge/links";

export type ClientAction =
  | { type: "switch_locale"; locale: VoiceLocale }
  | { type: "toggle_theme"; theme: "dark" | "light" }
  | { type: "share_link"; link: VerifiedLink };

export const OPENAI_TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "get_knowledge_slice",
      description:
        "Load verified technical details for a specific product or topic on demand. Only call when the user asks about products, demos, or documentation.",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            enum: [...ALLOWED_TOPICS],
          },
        },
        required: ["topic"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "switch_locale",
      description: "Switch the assistant interface language.",
      parameters: {
        type: "object",
        properties: {
          locale: {
            type: "string",
            enum: [...ALL_VOICE_LOCALES],
          },
        },
        required: ["locale"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "toggle_theme",
      description: "Switch the UI theme between dark and light.",
      parameters: {
        type: "object",
        properties: {
          theme: {
            type: "string",
            enum: ["dark", "light"],
          },
        },
        required: ["theme"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "share_link",
      description:
        "Attach a verified clickable link card (docs, GitHub, support) in the assistant drawer.",
      parameters: {
        type: "object",
        properties: {
          target: {
            type: "string",
            enum: Object.keys(VERIFIED_LINKS),
          },
        },
        required: ["target"],
      },
    },
  },
] as const;

const ALLOWED_LOCALES = new Set<VoiceLocale>(ALL_VOICE_LOCALES);

export function validateClientAction(
  name: string,
  rawArgs: Record<string, unknown>
): ClientAction | null {
  if (name === "switch_locale") {
    const locale = rawArgs.locale as VoiceLocale;
    if (ALLOWED_LOCALES.has(locale)) {
      return { type: "switch_locale", locale };
    }
    return null;
  }
  if (name === "toggle_theme") {
    const theme = rawArgs.theme;
    if (theme === "dark" || theme === "light") {
      return { type: "toggle_theme", theme };
    }
    return null;
  }
  if (name === "share_link") {
    const target = rawArgs.target as VerifiedLinkTarget;
    const link = VERIFIED_LINKS[target];
    if (link) {
      return { type: "share_link", link };
    }
    return null;
  }
  return null;
}
