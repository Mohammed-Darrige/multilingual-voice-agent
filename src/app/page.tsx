import VoiceConsole from "@/components/VoiceConsole";
import { getEnabledLangs } from "@/lib/voice-config";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const enabledLangs = getEnabledLangs();
  return <VoiceConsole enabledLangs={enabledLangs} />;
}
