// Module-level singleton that coordinates voice preview audio playback across
// unrelated components/tabs (ElevenLabs page-level player, OpenAI per-card
// players, VoicePreviewButton, etc). Registering a new playing audio element
// pauses whatever was previously playing, so only one preview ever plays at a time.
let currentAudio: HTMLAudioElement | null = null;

export function registerPlayingAudio(audio: HTMLAudioElement) {
  if (currentAudio && currentAudio !== audio) {
    currentAudio.pause();
  }
  currentAudio = audio;
}

export function clearPlayingAudio(audio: HTMLAudioElement) {
  if (currentAudio === audio) {
    currentAudio = null;
  }
}
