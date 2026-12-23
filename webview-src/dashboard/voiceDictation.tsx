import { useEffect, useRef, useState } from "preact/hooks";
import { DropdownChevronIcon } from "./icons";

const MAX_DICTATION_LENGTH = 64_000;
type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onstart: (() => void) | null; onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
export type DictationNotice = { level: "info" | "warning"; message: string };

export function appendDictationText(current: string, transcript: string, maxLength = MAX_DICTATION_LENGTH): string {
  return `${current}${current.trim() ? " " : ""}${transcript.trim()}`.slice(0, maxLength);
}

export function dictationErrorMessage(error: string): string {
  return ({
    "not-allowed": "Microphone access was denied.",
    "audio-capture": "No microphone is available.",
    "no-speech": "No speech was detected.",
    network: "The browser speech service is unavailable."
  } as Record<string, string>)[error] ?? "Dictation stopped unexpectedly.";
}

function defaultLanguage(language?: string): string { return language && language !== "auto" ? language : globalThis.navigator?.language || "en-US"; }

const WAVE_DOT_SPACING = 6;
const WAVE_SAMPLE_INTERVAL = 32;

function DictationWaveform() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const drawing = canvas?.getContext("2d");
    if (!canvas || !drawing || !navigator.mediaDevices?.getUserMedia || !window.AudioContext) return;

    let disposed = false;
    let stream: MediaStream | undefined;
    let audio: AudioContext | undefined;
    let frame = 0;
    const release = () => {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach(track => track.stop());
      void audio?.close().catch(() => undefined);
    };

    const listen = async () => {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (disposed) {
        input.getTracks().forEach(track => track.stop());
        return;
      }
      stream = input;
      audio = new AudioContext();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      audio.createMediaStreamSource(input).connect(analyser);
      await audio.resume();
      if (disposed) return;

      const samples = new Float32Array(analyser.fftSize);
      const levels: number[] = [];
      let lastSample = 0;
      const draw = (now: number) => {
        frame = requestAnimationFrame(draw);
        if (now - lastSample < WAVE_SAMPLE_INTERVAL) return;
        lastSample = now;

        const { width, height } = canvas.getBoundingClientRect();
        if (!width || !height) return;
        const scale = window.devicePixelRatio || 1;
        const pixelWidth = Math.round(width * scale);
        const pixelHeight = Math.round(height * scale);
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
          canvas.width = pixelWidth;
          canvas.height = pixelHeight;
          drawing.setTransform(scale, 0, 0, scale, 0, 0);
        }

        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        const rms = Math.sqrt(energy / samples.length);
        const level = Math.sqrt(Math.min(1, Math.max(0, (rms - 0.008) / 0.16)));
        levels.unshift(level);
        levels.length = Math.min(levels.length, Math.floor(width / WAVE_DOT_SPACING));
        drawing.clearRect(0, 0, width, height);
        drawing.fillStyle = getComputedStyle(canvas).color;
        drawing.beginPath();
        const baseline = height - 1;
        levels.forEach((amplitude, index) => {
          if (amplitude === 0) return;
          const barHeight = Math.max(2, amplitude * baseline);
          const x = width - (index + 0.5) * WAVE_DOT_SPACING;
          drawing.roundRect(x - 1, baseline - barHeight, 2, barHeight, 1);
        });
        drawing.fill();
      };
      frame = requestAnimationFrame(draw);
    };
    void listen().catch(release);
    return release;
  }, []);

  return <canvas ref={canvasRef} class="voice-dictation-wave" aria-hidden="true" />;
}

type VoiceDictationProps = { disabled?: boolean; language?: string; scope?: string; onText: (value: string) => boolean; onFeedback?: (notice: DictationNotice) => void };

export function VoiceDictation(props: VoiceDictationProps) {
  const [active, setActive] = useState(false);
  const [language, setLanguage] = useState(() => defaultLanguage(props.language));
  const languageRef = useRef(language);
  const recognition = useRef<Recognition | null>(null);
  const stopping = useRef(false);

  const release = () => {
    const current = recognition.current;
    recognition.current = null;
    stopping.current = false;
    if (!current) return;
    current.onstart = null; current.onresult = null; current.onerror = null; current.onend = null;
    try { current.abort(); } catch { /* Recognition may already be finished. */ }
  };

  useEffect(() => () => release(), []);
  useEffect(() => {
    const next = defaultLanguage(props.language);
    languageRef.current = next;
    setLanguage(next);
  }, [props.language]);
  useEffect(() => { release(); setActive(false); }, [props.scope]);

  const stop = () => {
    const current = recognition.current;
    if (!current || stopping.current) return;
    stopping.current = true;
    try { current.stop(); } catch { release(); setActive(false); }
  };

  const start = () => {
    if (props.disabled || recognition.current) return;
    const speechWindow = window as SpeechWindow;
    const Constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Constructor || !window.isSecureContext) {
      props.onFeedback?.({ level: "warning", message: "Voice dictation is unavailable here." });
      return;
    }
    try {
      const current = new Constructor();
      recognition.current = current;
      current.lang = languageRef.current;
      current.continuous = true;
      current.interimResults = true;
      current.onstart = () => { setActive(true); props.onFeedback?.({ level: "info", message: "Listening…" }); };
      current.onresult = event => {
        if (recognition.current !== current) return;
        let finalText = "";
        for (let index = 0; index < event.results.length; index += 1) {
          const result = event.results[index];
          const transcript = result?.[0]?.transcript ?? "";
          if (result?.isFinal) finalText += `${transcript} `;
        }
        const value = finalText.trim();
        if (value && !props.onText(value)) {
          props.onFeedback?.({ level: "warning", message: "The message is too long." });
          stop();
        }
      };
      current.onerror = event => { release(); setActive(false); props.onFeedback?.({ level: "warning", message: dictationErrorMessage(event.error) }); };
      current.onend = () => {
        if (recognition.current !== current || stopping.current) { recognition.current = null; stopping.current = false; setActive(false); return; }
        try { current.start(); } catch { recognition.current = null; setActive(false); props.onFeedback?.({ level: "warning", message: "Dictation stopped unexpectedly." }); }
      };
      current.start();
    } catch {
      release(); setActive(false); props.onFeedback?.({ level: "warning", message: "Dictation could not start." });
    }
  };

  return <>
    {active ? <div class="voice-dictation-live-panel">
      <DictationWaveform />
      <span class="cli-composer-options-toggle voice-dictation-language-control">
        <select class="cli-composer-model voice-dictation-language-select" aria-label="Dictation language" value={language} onChange={event => { const next = event.currentTarget.value; release(); setActive(false); languageRef.current = next; setLanguage(next); window.setTimeout(start, 50); }}>
          {!['en-US', 'en-GB', 'bn-BD', 'hi-IN'].includes(language) ? <option value={language}>{language}</option> : null}
          <option value="en-US">English (US)</option><option value="en-GB">English (UK)</option><option value="bn-BD">Bangla</option><option value="hi-IN">Hindi</option>
        </select>
        <DropdownChevronIcon open={false} />
      </span>
      <button type="button" class="voice-dictation-panel-stop" aria-label="Stop dictation" title="Stop dictation" onClick={stop}><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" /></svg></button>
    </div> : <button type="button" class="cli-attach-button voice-dictation-trigger" disabled={props.disabled} aria-label="Start dictation" title="Start dictation" onClick={start}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.6" /><path d="M6 11v1a6 6 0 0 0 12 0v-1M12 18v3m-4 0h8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
    </button>}
  </>;
}

export const BrowserVoiceDictation = VoiceDictation;
