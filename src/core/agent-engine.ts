import { normalizeLocale, type VoiceLocale } from "@/lib/voice-config";
import { faqAudioPath, matchFaq, PROVIDER_FALLBACKS } from "@/templates/faq";
import { getKnowledgeSlice } from "@/templates/knowledge";
import { VERIFIED_LINKS, type VerifiedLink, type VerifiedLinkTarget } from "@/templates/knowledge/links";
import { buildSystemPrompt } from "@/templates/prompts";
import {
  detectLanguageFast,
  hasSufficientArabicDiacritics,
  lockArabicDomainHarakat,
  normalizeForTts,
  stripArabicDiacritics,
} from "./lang-router";
import { encodeModelRequest, redactText } from "./pii-guard";
import { hasCredentials, voiceRequest, type Service } from "./provider";
import { detectSecurityAttack, sanitizeAgentOutput } from "./security";
import { OPENAI_TOOL_DEFINITIONS, validateClientAction, type ClientAction } from "./tools";

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export type VoiceAgentInput = {
  message: string;
  locale?: string;
  prevLang?: string;
  sttHint?: string;
  lockedLang?: VoiceLocale;
  history?: ChatTurn[];
  signal?: AbortSignal;
};

export type VoiceAgentResult = {
  lang: VoiceLocale;
  displayText: string;
  spokenText: string;
  actions: ClientAction[];
  links: VerifiedLink[];
  needsArabicDiacritizer: boolean;
  provider: "groq" | "cerebras" | "gemini" | "nvidia" | "openrouter" | "sambanova" | "fallback" | "faq";
  audioPath?: string;
  latencyMs: number;
};

const RATE_BUCKET = new Map<string, number[]>();

export function checkRateLimit(ip: string, limit = 20, windowMs = 60_000): boolean {
  const now = Date.now();
  const prev = (RATE_BUCKET.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (prev.length >= limit) {
    RATE_BUCKET.set(ip, prev);
    return false;
  }
  prev.push(now);
  RATE_BUCKET.set(ip, prev);
  if (RATE_BUCKET.size > 2048) {
    const oldest = RATE_BUCKET.keys().next().value;
    if (oldest !== undefined) RATE_BUCKET.delete(oldest);
  }
  return true;
}

const EXPLICIT_LINK_INTENT_RE =
  /(github|docs|documentation|support|link|bağlantı|doküman|kaynak|e-?posta|email|contact|رابط|روابط|وثائق|دعم|مصدر)/i;

export function hasExplicitLinkIntent(message: string): boolean {
  return EXPLICIT_LINK_INTENT_RE.test(String(message || ""));
}

export function isDegenerateOutput(text: string): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed) return true;
  if (/\.{5,}/.test(trimmed)) return true;
  if (/\b(\p{L}{3,})\b(?:\s+\1\b){2,}/iu.test(trimmed)) return true;
  return false;
}

type OpenAIMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
};

type OpenAICompatibleService = "chat" | "cerebras" | "nvidia" | "openrouter" | "sambanova";

async function callOpenAICompatibleWithTools(
  service: OpenAICompatibleService,
  modelId: string,
  extraBody: Record<string, unknown>,
  systemPrompt: string,
  history: ChatTurn[],
  userMessage: string,
  signal: AbortSignal
): Promise<{ text: string; actions: ClientAction[]; links: VerifiedLink[]; loadedTopics: string[] }> {
  const messages: OpenAIMessage[] = [
    { role: "system", content: systemPrompt },
    ...history,
    { role: "user", content: userMessage },
  ];

  const actions: ClientAction[] = [];
  const links: VerifiedLink[] = [];
  const loadedTopics: string[] = [];

  for (let hop = 0; hop < 3; hop++) {
    const res = await voiceRequest(
      service,
      encodeModelRequest({
        model: modelId,
        messages,
        tools: OPENAI_TOOL_DEFINITIONS,
        tool_choice: hop < 2 ? "auto" : "none",
        temperature: 0.4,
        max_tokens: 750,
        ...extraBody,
      }),
      signal
    );

    const data = (await res.json()) as {
      choices?: Array<{ message?: OpenAIMessage }>;
    };
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error(`Empty ${service} response`);

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      const content = (msg.content || "").trim();
      if (!content) throw new Error(`Empty ${service} text`);
      if (isDegenerateOutput(content)) throw new Error("Degenerate LLM output");
      return { text: content, actions, links, loadedTopics };
    }

    messages.push({
      role: "assistant",
      content: msg.content ?? null,
      tool_calls: msg.tool_calls,
    });

    for (const tc of msg.tool_calls) {
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
      } catch {
        parsedArgs = {};
      }

      if (tc.function.name === "get_knowledge_slice") {
        const topic = String(parsedArgs.topic || "");
        if (topic) loadedTopics.push(topic);
        const slice = getKnowledgeSlice(topic);
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(slice ?? { error: "Unknown topic" }),
        });
      } else {
        if (tc.function.name === "share_link" && !hasExplicitLinkIntent(userMessage)) {
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: JSON.stringify({
              ok: false,
              error:
                "The user did not ask for a link in their latest message. Do NOT share any link or mention a card below.",
            }),
          });
          continue;
        }
        const act = validateClientAction(tc.function.name, parsedArgs);
        if (act) {
          actions.push(act);
          if (act.type === "share_link" && !links.some((l) => l.target === act.link.target)) {
            links.push(act.link);
          }
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: JSON.stringify(
              act.type === "share_link"
                ? {
                    ok: true,
                    executed: act.type,
                    uiHint: `A clickable card for ${act.link.label} is now shown below your message. Tell the user to click the card below.`,
                  }
                : { ok: true, executed: act.type }
            ),
          });
        } else {
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: JSON.stringify({ ok: false, error: "Invalid or disallowed action" }),
          });
        }
      }
    }
  }

  throw new Error(`${service} tool-loop produced no final text`);
}

const GEMINI_TOOL_DECLARATIONS = OPENAI_TOOL_DEFINITIONS.map((t) => ({
  name: t.function.name,
  description: t.function.description,
  parameters: t.function.parameters,
}));

async function callGeminiFallback(
  systemPrompt: string,
  history: ChatTurn[],
  userMessage: string,
  signal: AbortSignal
): Promise<{ text: string; actions: ClientAction[]; links: VerifiedLink[]; loadedTopics: string[] }> {
  const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [
    ...history.slice(-4).map((h) => ({
      role: h.role === "assistant" ? "model" : "user",
      parts: [{ text: h.content }],
    })),
    { role: "user", parts: [{ text: userMessage }] },
  ];

  const actions: ClientAction[] = [];
  const links: VerifiedLink[] = [];
  const loadedTopics: string[] = [];

  for (let hop = 0; hop < 3; hop++) {
    const res = await voiceRequest(
      "gemini",
      encodeModelRequest({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        tools: hop < 2 ? [{ functionDeclarations: GEMINI_TOOL_DECLARATIONS }] : undefined,
        generationConfig: { temperature: 0.4, maxOutputTokens: 600 },
      }),
      signal
    );
    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name: string; args?: Record<string, unknown> };
          }>;
        };
      }>;
    };

    const parts = data.candidates?.[0]?.content?.parts || [];
    const fnCalls = parts.filter((p) => p.functionCall);
    if (fnCalls.length === 0) {
      const text = parts.map((p) => p.text || "").join("").trim();
      if (!text) throw new Error("Empty Gemini text");
      if (isDegenerateOutput(text)) throw new Error("Degenerate LLM output");
      return { text, actions, links, loadedTopics };
    }

    contents.push({ role: "model", parts });
    const responseParts: Array<Record<string, unknown>> = [];

    for (const part of fnCalls) {
      const fc = part.functionCall!;
      const args = fc.args || {};
      if (fc.name === "get_knowledge_slice") {
        const topic = String(args.topic || "");
        if (topic) loadedTopics.push(topic);
        const slice = getKnowledgeSlice(topic);
        responseParts.push({
          functionResponse: {
            name: fc.name,
            response: slice ?? { error: "Unknown topic" },
          },
        });
      } else {
        if (fc.name === "share_link" && !hasExplicitLinkIntent(userMessage)) {
          responseParts.push({
            functionResponse: {
              name: fc.name,
              response: {
                ok: false,
                error: "The user did not ask for a link in their latest message.",
              },
            },
          });
          continue;
        }
        const act = validateClientAction(fc.name, args);
        if (act) {
          actions.push(act);
          if (act.type === "share_link" && !links.some((l) => l.target === act.link.target)) {
            links.push(act.link);
          }
          responseParts.push({
            functionResponse: {
              name: fc.name,
              response:
                act.type === "share_link"
                  ? {
                      ok: true,
                      executed: act.type,
                      uiHint: `A clickable card for ${act.link.label} is now shown below your message.`,
                    }
                  : { ok: true, executed: act.type },
            },
          });
        } else {
          responseParts.push({
            functionResponse: { name: fc.name, response: { ok: false, error: "Disallowed" } },
          });
        }
      }
    }
    contents.push({ role: "user", parts: responseParts });
  }

  throw new Error("Gemini tool-loop produced no final text");
}

export async function runVoiceAgentTurn(input: VoiceAgentInput): Promise<VoiceAgentResult> {
  const t0 = Date.now();
  const original = String(input.message || "").trim().slice(0, 600);
  const explicitLock =
    input.lockedLang === "tr" || input.lockedLang === "en" || input.lockedLang === "ar"
      ? input.lockedLang
      : null;
  const activeLang =
    explicitLock ??
    detectLanguageFast(original, {
      sttHint: input.sttHint,
      prevLang: input.prevLang || input.locale,
    }).lang;
  const message = redactText(original, activeLang);

  const secCheck = detectSecurityAttack(original, activeLang);
  const reply = secCheck.blocked ? secCheck.reply : matchFaq(message, activeLang);
  if (reply) {
    const spoken = normalizeForTts(reply, activeLang);
    const spokenText = activeLang === "ar" ? lockArabicDomainHarakat(spoken) : spoken;
    return {
      lang: activeLang,
      displayText: stripArabicDiacritics(reply),
      spokenText,
      audioPath: faqAudioPath(spokenText, activeLang),
      actions: [],
      links: [],
      needsArabicDiacritizer: false,
      provider: secCheck.blocked ? "fallback" : "faq",
      latencyMs: Date.now() - t0,
    };
  }

  const history: ChatTurn[] = [];
  for (const turn of input.history?.slice(-6) ?? []) {
    const content = redactText(turn.content, activeLang);
    if (content) history.push({ role: turn.role, content });
  }
  const systemPrompt = buildSystemPrompt(activeLang);

  let rawReply = "";
  let actions: ClientAction[] = [];
  let links: VerifiedLink[] = [];
  let provider: VoiceAgentResult["provider"] = "groq";

  const providerSignal = () => {
    const timeout = AbortSignal.timeout(12_000);
    return input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  };

  type ProviderCandidate = {
    name: Exclude<VoiceAgentResult["provider"], "fallback" | "faq">;
    service: Service;
    run: () => Promise<{ text: string; actions: ClientAction[]; links: VerifiedLink[]; loadedTopics: string[] }>;
  };

  const candidates: ProviderCandidate[] = [
    {
      name: "groq",
      service: "chat",
      run: () =>
        callOpenAICompatibleWithTools(
          "chat",
          process.env.VOICE_AGENT_GROQ_MODEL || "openai/gpt-oss-120b",
          { reasoning_effort: "low" },
          systemPrompt,
          history,
          message,
          providerSignal()
        ),
    },
    {
      name: "cerebras",
      service: "cerebras",
      run: () =>
        callOpenAICompatibleWithTools(
          "cerebras",
          process.env.VOICE_CEREBRAS_MODEL || "gpt-oss-120b",
          {},
          systemPrompt,
          history,
          message,
          providerSignal()
        ),
    },
    {
      name: "gemini",
      service: "gemini",
      run: () => callGeminiFallback(systemPrompt, history, message, providerSignal()),
    },
    {
      name: "nvidia",
      service: "nvidia",
      run: () =>
        callOpenAICompatibleWithTools(
          "nvidia",
          process.env.VOICE_NVIDIA_MODEL || "meta/llama-3.3-70b-instruct",
          {},
          systemPrompt,
          history,
          message,
          providerSignal()
        ),
    },
    {
      name: "openrouter",
      service: "openrouter",
      run: () =>
        callOpenAICompatibleWithTools(
          "openrouter",
          process.env.VOICE_OPENROUTER_MODEL || "openrouter/free",
          {},
          systemPrompt,
          history,
          message,
          providerSignal()
        ),
    },
    {
      name: "sambanova",
      service: "sambanova",
      run: () =>
        callOpenAICompatibleWithTools(
          "sambanova",
          process.env.VOICE_SAMBANOVA_MODEL || "Meta-Llama-3.3-70B-Instruct",
          {},
          systemPrompt,
          history,
          message,
          providerSignal()
        ),
    },
  ];

  let succeeded = false;
  for (const candidate of candidates) {
    input.signal?.throwIfAborted();
    if (!hasCredentials(candidate.service)) continue;
    try {
      const out = await candidate.run();
      provider = candidate.name;
      rawReply = out.text;
      actions = out.actions;
      links = out.links;
      succeeded = true;
      break;
    } catch {
      input.signal?.throwIfAborted();
      console.warn(`[voice-agent] ${candidate.name} unavailable, trying next provider`);
    }
  }

  if (!succeeded) {
    console.error("[voice-agent] All chat providers unavailable");
    provider = "fallback";
    rawReply = PROVIDER_FALLBACKS[activeLang];
  }

  if (links.length === 0) {
    const linkIntent: Array<[RegExp, VerifiedLinkTarget]> = [
      [/\b(docs|documentation|doküman)\b/i, "docs"],
      [/\bgithub\b/i, "github"],
      [/\b(support|destek|contact|iletişim)\b/i, "support"],
    ];
    for (const [re, target] of linkIntent) {
      if (re.test(message) && VERIFIED_LINKS[target]) {
        const lk = VERIFIED_LINKS[target];
        links.push(lk);
        actions.push({ type: "share_link", link: lk });
        break;
      }
    }
  }

  const localeSwitch = actions.find((a) => a.type === "switch_locale");
  const replyLang: VoiceLocale = localeSwitch
    ? localeSwitch.locale
    : explicitLock
      ? explicitLock
      : normalizeLocale(detectLanguageFast(rawReply, { prevLang: activeLang }).lang);

  const safeRawReply = sanitizeAgentOutput(rawReply, replyLang);
  const cleanDisplay = replyLang === "ar" ? stripArabicDiacritics(safeRawReply) : safeRawReply;

  let spokenText = normalizeForTts(safeRawReply, replyLang);
  if (replyLang === "ar") {
    spokenText = lockArabicDomainHarakat(spokenText);
  }

  const needsArabicDiacritizer =
    replyLang === "ar" && !hasSufficientArabicDiacritics(spokenText);

  return {
    lang: replyLang,
    displayText: cleanDisplay,
    spokenText,
    audioPath: faqAudioPath(spokenText, replyLang),
    actions,
    links,
    needsArabicDiacritizer,
    provider,
    latencyMs: Date.now() - t0,
  };
}
