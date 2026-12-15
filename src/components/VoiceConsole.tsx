"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientAction } from "@/core/tools";
import type { VoiceLocale } from "@/lib/voice-config";
import type { VerifiedLink } from "@/templates/knowledge/links";
import { getInitialGreeting, PERSONA_CONFIG } from "@/templates/persona";
import VoiceOrb from "./VoiceOrb";

type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  provider?: string;
  links?: VerifiedLink[];
};

const UI_COPY: Record<
  VoiceLocale,
  {
    title: string;
    subtitle: string;
    placeholder: string;
    send: string;
    micStart: string;
    micStop: string;
    mute: string;
    unmute: string;
    listening: string;
    thinking: string;
    speaking: string;
    idle: string;
  }
> = {
  tr: {
    title: PERSONA_CONFIG.assistantName.tr,
    subtitle: PERSONA_CONFIG.roleSummary.tr,
    placeholder: "Bir soru yazın veya mikrofonu açın...",
    send: "Gönder",
    micStart: "Mikrofonu Aç",
    micStop: "Mikrofonu Kapat",
    mute: "Sesi Kapat",
    unmute: "Sesi Aç",
    listening: "Dinleniyor...",
    thinking: "Düşünüyor...",
    speaking: "Konuşuyor...",
    idle: "Hazır",
  },
  en: {
    title: PERSONA_CONFIG.assistantName.en,
    subtitle: PERSONA_CONFIG.roleSummary.en,
    placeholder: "Type a message or turn on the mic...",
    send: "Send",
    micStart: "Start Mic",
    micStop: "Stop Mic",
    mute: "Mute Audio",
    unmute: "Unmute Audio",
    listening: "Listening...",
    thinking: "Thinking...",
    speaking: "Speaking...",
    idle: "Ready",
  },
  ar: {
    title: PERSONA_CONFIG.assistantName.ar,
    subtitle: PERSONA_CONFIG.roleSummary.ar,
    placeholder: "اكتب رسالة أو شغّل الميكروفون...",
    send: "إرسال",
    micStart: "تشغيل الميكروفون",
    micStop: "إيقاف الميكروفون",
    mute: "كتم الصوت",
    unmute: "تفعيل الصوت",
    listening: "يستمع...",
    thinking: "يفكر...",
    speaking: "يتحدث...",
    idle: "جاهز",
  },
};

export default function VoiceConsole({ enabledLangs }: { enabledLangs: VoiceLocale[] }) {
  const initialLang: VoiceLocale = enabledLangs.includes("en") ? "en" : enabledLangs[0] || "en";
  const [lang, setLang] = useState<VoiceLocale>(initialLang);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [muted, setMuted] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [status, setStatus] = useState<"idle" | "listening" | "thinking" | "speaking">("idle");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([
    { id: "init", role: "assistant", text: getInitialGreeting(initialLang) },
  ]);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const historyRef = useRef<Array<{ role: "user" | "assistant"; content: string }>>([]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (sessionStorage.getItem("voice-tts-warmed")) return;
    sessionStorage.setItem("voice-tts-warmed", "1");
    fetch("/api/v1/voice-agent/tts", { method: "GET" }).catch(() => {});
  }, []);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    setStatus((prev) => (prev === "speaking" ? "idle" : prev));
  }, []);

  const playTts = useCallback(
    async (spokenText: string, targetLang: VoiceLocale, audioPath?: string) => {
      if (muted || !spokenText.trim()) return;
      stopAudio();
      setStatus("speaking");
      try {
        let srcUrl = audioPath || "";
        let revokeAfter = false;
        if (!srcUrl) {
          const res = await fetch("/api/v1/voice-agent/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: spokenText, lang: targetLang }),
          });
          if (res.status === 204 || !res.ok) {
            setStatus("idle");
            return;
          }
          const blob = await res.blob();
          srcUrl = URL.createObjectURL(blob);
          revokeAfter = true;
        }
        const audio = new Audio(srcUrl);
        audioRef.current = audio;
        audio.onended = () => {
          if (revokeAfter) URL.revokeObjectURL(srcUrl);
          setStatus("idle");
        };
        audio.onerror = () => {
          if (revokeAfter) URL.revokeObjectURL(srcUrl);
          setStatus("idle");
        };
        await audio.play();
      } catch {
        setStatus("idle");
      }
    },
    [muted, stopAudio]
  );

  const applyActions = useCallback(
    (actions: ClientAction[]) => {
      for (const action of actions) {
        if (action.type === "switch_locale" && enabledLangs.includes(action.locale)) {
          setLang(action.locale);
        } else if (action.type === "toggle_theme") {
          setTheme(action.theme);
        }
      }
    },
    [enabledLangs]
  );

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      setMessages((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, role: "user", text: trimmed },
      ]);
      setStatus("thinking");

      try {
        const res = await fetch("/api/v1/voice-agent/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: trimmed,
            locale: lang,
            lockedLang: lang,
            history: historyRef.current.slice(-6),
          }),
        });
        const data = (await res.json()) as {
          lang: VoiceLocale;
          displayText: string;
          spokenText: string;
          provider: string;
          audioPath?: string;
          actions?: ClientAction[];
          links?: VerifiedLink[];
        };
        if (!res.ok) throw new Error("Chat request failed");

        historyRef.current = [
          ...historyRef.current.slice(-4),
          { role: "user", content: trimmed },
          { role: "assistant", content: data.displayText },
        ];

        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            text: data.displayText,
            provider: data.provider,
            links: data.links,
          },
        ]);

        if (data.actions?.length) applyActions(data.actions);
        await playTts(data.spokenText, data.lang || lang, data.audioPath);
      } catch {
        setStatus("idle");
      }
    },
    [applyActions, lang, playTts]
  );

  const toggleMic = useCallback(async () => {
    if (micActive) {
      recorderRef.current?.stop();
      setMicActive(false);
      return;
    }

    stopAudio();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (blob.size < 1024) {
          setStatus("idle");
          return;
        }
        setStatus("thinking");
        const form = new FormData();
        form.append("audio", blob, "speech.webm");
        form.append("language", lang);
        try {
          const sttRes = await fetch("/api/v1/voice-agent/stt", { method: "POST", body: form });
          const sttData = (await sttRes.json()) as { text?: string; filtered?: boolean };
          if (sttData.text && !sttData.filtered) {
            await sendMessage(sttData.text);
          } else {
            setStatus("idle");
          }
        } catch {
          setStatus("idle");
        }
      };

      recorder.start();
      setMicActive(true);
      setStatus("listening");
    } catch {
      setMicActive(false);
      setStatus("idle");
    }
  }, [lang, micActive, sendMessage, stopAudio]);

  const handleLangChange = (nextLang: VoiceLocale) => {
    stopAudio();
    setLang(nextLang);
    historyRef.current = [];
    setMessages([{ id: `init-${nextLang}`, role: "assistant", text: getInitialGreeting(nextLang) }]);
  };

  const copy = UI_COPY[lang];
  const isDark = theme === "dark";

  return (
    <main
      dir={lang === "ar" ? "rtl" : "ltr"}
      className={`min-h-screen transition-colors ${
        isDark ? "bg-neutral-950 text-neutral-100" : "bg-neutral-50 text-neutral-900"
      }`}
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 shrink-0">
              <VoiceOrb />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">{copy.title}</h1>
              <p className={`text-sm ${isDark ? "text-neutral-400" : "text-neutral-600"}`}>
                {copy.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {enabledLangs.length > 1 && (
              <div className="flex rounded-lg border border-neutral-700/50 p-0.5">
                {enabledLangs.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => handleLangChange(code)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium uppercase transition ${
                      lang === code
                        ? "bg-rose-600 text-white"
                        : isDark
                          ? "text-neutral-300 hover:bg-neutral-800"
                          : "text-neutral-700 hover:bg-neutral-200"
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              className="rounded-lg border border-neutral-700/50 px-3 py-1.5 text-xs font-medium"
            >
              {isDark ? "Light" : "Dark"}
            </button>
          </div>
        </header>

        <section
          className={`flex flex-col gap-3 rounded-2xl border p-4 ${
            isDark ? "border-neutral-800 bg-neutral-900/60" : "border-neutral-200 bg-white"
          }`}
        >
          <div className="flex items-center justify-between border-b border-neutral-800/40 pb-2 text-xs">
            <span className="font-mono uppercase tracking-wider text-rose-500">
              {copy[status]}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={toggleMic}
                className={`rounded-lg px-3 py-1 font-medium text-white transition ${
                  micActive ? "bg-amber-600 hover:bg-amber-500" : "bg-rose-600 hover:bg-rose-500"
                }`}
              >
                {micActive ? copy.micStop : copy.micStart}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!muted) stopAudio();
                  setMuted((m) => !m);
                }}
                className="rounded-lg border border-neutral-700/50 px-3 py-1 font-medium"
              >
                {muted ? copy.unmute : copy.mute}
              </button>
            </div>
          </div>

          <div className="flex max-h-96 flex-col gap-3 overflow-y-auto py-2">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col gap-1.5 rounded-xl px-3.5 py-2.5 text-sm ${
                  m.role === "user"
                    ? "self-end bg-rose-600 text-white"
                    : isDark
                      ? "self-start bg-neutral-800 text-neutral-100"
                      : "self-start bg-neutral-100 text-neutral-900"
                }`}
              >
                <p>{m.text}</p>
                {m.links && m.links.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {m.links.map((lk) => (
                      <a
                        key={lk.target}
                        href={lk.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-md bg-rose-500/20 px-2.5 py-1 text-xs font-medium underline"
                      >
                        {lk.label}
                      </a>
                    ))}
                  </div>
                )}
                {m.provider && (
                  <span className="text-[10px] opacity-60">via {m.provider}</span>
                )}
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const msg = input;
              setInput("");
              void sendMessage(msg);
            }}
            className="flex gap-2 pt-1"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={copy.placeholder}
              className={`flex-1 rounded-xl border px-3 py-2 text-sm outline-none ${
                isDark
                  ? "border-neutral-700 bg-neutral-950 text-white focus:border-rose-500"
                  : "border-neutral-300 bg-neutral-50 text-black focus:border-rose-500"
              }`}
            />
            <button
              type="submit"
              className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500"
            >
              {copy.send}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
