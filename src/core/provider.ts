export type Service =
  | "chat"
  | "stt"
  | "cerebras"
  | "gemini"
  | "nvidia"
  | "openrouter"
  | "sambanova";

function endpointFor(service: Service): string {
  switch (service) {
    case "chat":
      return "https://api.groq.com/openai/v1/chat/completions";
    case "stt":
      return "https://api.groq.com/openai/v1/audio/transcriptions";
    case "cerebras":
      return "https://api.cerebras.ai/v1/chat/completions";
    case "gemini":
      return `https://generativelanguage.googleapis.com/v1beta/models/${
        process.env.VOICE_GEMINI_MODEL || "gemini-3.5-flash-lite"
      }:generateContent`;
    case "nvidia":
      return "https://integrate.api.nvidia.com/v1/chat/completions";
    case "openrouter":
      return "https://openrouter.ai/api/v1/chat/completions";
    case "sambanova":
      return "https://api.sambanova.ai/v1/chat/completions";
  }
}

// Whisper and chat providers have independent quotas. Keep backoff local to this instance.
const cooldowns = new Map<string, number>();

function splitKeys(...values: Array<string | undefined>): Set<string> {
  const result = new Set<string>();
  for (const val of values) {
    if (!val) continue;
    for (const part of val.split(",")) {
      const trimmed = part.trim();
      if (trimmed) result.add(trimmed);
    }
  }
  return result;
}

function credentials(service: Service): Set<string> {
  const env = process.env;
  switch (service) {
    case "chat":
    case "stt":
      return env.VOICE_GROQ_KEYS?.trim()
        ? splitKeys(env.VOICE_GROQ_KEYS)
        : splitKeys(env.GROQ_API_KEY);
    case "cerebras":
      return env.VOICE_CEREBRAS_KEYS?.trim()
        ? splitKeys(env.VOICE_CEREBRAS_KEYS)
        : splitKeys(env.CEREBRAS_API_KEY);
    case "gemini":
      return env.VOICE_GEMINI_KEYS?.trim()
        ? splitKeys(env.VOICE_GEMINI_KEYS)
        : splitKeys(env.GEMINI_API_KEY);
    case "nvidia":
      return env.VOICE_NVIDIA_KEYS?.trim()
        ? splitKeys(env.VOICE_NVIDIA_KEYS)
        : splitKeys(env.NVIDIA_API_KEY);
    case "openrouter":
      return env.VOICE_OPENROUTER_KEYS?.trim()
        ? splitKeys(env.VOICE_OPENROUTER_KEYS)
        : splitKeys(env.OPENROUTER_API_KEY);
    case "sambanova":
      return env.VOICE_SAMBANOVA_KEYS?.trim()
        ? splitKeys(env.VOICE_SAMBANOVA_KEYS)
        : splitKeys(env.SAMBANOVA_API_KEY);
  }
}

export function hasCredentials(service: Service): boolean {
  return credentials(service).size > 0;
}

export function getConfiguredProviders(): string[] {
  const mapping: Array<[string, Service]> = [
    ["groq", "chat"],
    ["cerebras", "cerebras"],
    ["gemini", "gemini"],
    ["nvidia", "nvidia"],
    ["openrouter", "openrouter"],
    ["sambanova", "sambanova"],
  ];
  return mapping.filter(([, svc]) => hasCredentials(svc)).map(([name]) => name);
}

function retryDelay(response: Response) {
  const retry = response.headers.get("retry-after");
  if (!retry) return response.status === 429 ? 60_000 : 300_000;
  const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
  return Number.isFinite(delay) ? Math.max(1000, delay) : 60_000;
}

export async function voiceRequest(service: Service, body: string | FormData, signal: AbortSignal) {
  const url = endpointFor(service);
  for (const key of credentials(service)) {
    signal.throwIfAborted();
    const slot = `${service}:${key}`;
    if ((cooldowns.get(slot) ?? 0) > Date.now()) continue;
    const headers = new Headers();
    if (service === "gemini") headers.set("x-goog-api-key", key);
    else headers.set("Authorization", `Bearer ${key}`);
    if (service === "openrouter") {
      headers.set("HTTP-Referer", process.env.VOICE_APP_URL || "https://example.com");
      headers.set("X-Title", process.env.VOICE_APP_NAME || "Multilingual Voice Agent");
    }
    if (typeof body === "string") headers.set("Content-Type", "application/json");
    const response = await fetch(url, {
      method: "POST",
      body,
      headers,
      signal,
      cache: "no-store",
      redirect: "error",
    });
    if (response.ok) return response;
    let invalidKey = false;
    if (service === "gemini" && response.status === 400) {
      const data = await response.json();
      invalidKey = data?.error?.details?.some((d: { reason?: string }) => d.reason === "API_KEY_INVALID");
    } else {
      await response.body?.cancel();
    }
    if (!invalidKey && ![401, 403, 429].includes(response.status)) {
      throw new Error(`${service} HTTP ${response.status}`);
    }
    cooldowns.set(slot, Date.now() + retryDelay(response));
  }
  throw new Error(`${service} unavailable`);
}
