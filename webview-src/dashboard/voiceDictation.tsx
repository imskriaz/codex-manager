import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { DropdownChevronIcon } from "./icons";

const MAX_DICTATION_LENGTH = 64_000;
const MIN_RESTART_DELAY_MS = 150;
const MAX_RESTART_DELAY_MS = 1_200;
type RecognitionResult = { isFinal: boolean; 0?: { transcript?: string } };
type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onstart: (() => void) | null; onresult: ((event: RecognitionEvent) => void) | null;
  onspeechstart: (() => void) | null; onspeechend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null;
  start: (track?: MediaStreamTrack) => void; stop: () => void; abort: () => void;
};
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
export type DictationNotice = { level: "info" | "warning"; message: string };

export function appendDictationText(current: string, transcript: string, maxLength = MAX_DICTATION_LENGTH): string {
  const text = transcript.trim();
  return text ? `${current}${current && !/\s$/.test(current) ? " " : ""}${text}`.slice(0, maxLength) : current;
}

export function extractDictationChunk(
  results: ArrayLike<RecognitionResult>,
  finalized: Set<number>
): { finalText: string; interimText: string } {
  let finalText = "";
  let interimText = "";
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    const transcript = result?.[0]?.transcript?.trim() ?? "";
    if (!result || !transcript) continue;
    if (result.isFinal) {
      if (!finalized.has(index)) {
        finalized.add(index);
        finalText += `${finalText ? " " : ""}${transcript}`;
      }
    } else {
      interimText += `${interimText ? " " : ""}${transcript}`;
    }
  }
  return { finalText, interimText };
}

export function applyDictationUpdate(
  current: string,
  previousInterim: string,
  finalChunk: string,
  nextInterim: string,
  maxLength = MAX_DICTATION_LENGTH
): { value: string; interim: string; fits: boolean } {
  const withoutInterim =
    previousInterim && current.endsWith(previousInterim)
      ? current.slice(0, current.length - previousInterim.length)
      : current;
  const trimmedFinal = finalChunk.trim();
  const trimmedInterim = nextInterim.trim();
  const combinedFinal = appendDictationText(withoutInterim, trimmedFinal, Infinity);
  const fits = !trimmedFinal || combinedFinal.length <= maxLength;
  const withFinal = trimmedFinal ? combinedFinal.slice(0, maxLength) : withoutInterim;
  const nextValue = trimmedInterim ? appendDictationText(withFinal, trimmedInterim, maxLength) : withFinal;
  const appliedInterim = nextValue.slice(withFinal.length);
  return { value: nextValue, interim: appliedInterim, fits };
}

export function dictationErrorMessage(error: string): string {
  return ({
    "not-allowed": "Microphone access was denied. Allow microphone access in your browser and try again.",
    "audio-capture": "No microphone is available.",
    "no-speech": "No speech was detected.",
    network: "The browser speech service is unavailable."
  } as Record<string, string>)[error] ?? "Dictation stopped unexpectedly.";
}

function defaultLanguage(language?: string): string { return language && language !== "auto" ? language : globalThis.navigator?.language || "en-US"; }

const WAVE_DOT_SPACING = 6;
const WAVE_SAMPLE_INTERVAL = 32;
const SPEECH_ACTIVITY_BARS = [8, 13, 9, 17, 12, 7, 15, 10, 18, 12, 7, 14, 9, 16, 11, 6, 14, 8, 12, 7, 16, 11, 7, 12];

function DictationWaveform({ stream }: { stream: MediaStream }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const drawing = canvas?.getContext("2d");
    if (!canvas || !drawing || !window.AudioContext) return;

    let disposed = false;
    let audio: AudioContext | undefined;
    let frame = 0;
    const release = () => {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frame);
      void audio?.close().catch(() => undefined);
    };

    const listen = async () => {
      audio = new AudioContext();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      audio.createMediaStreamSource(stream).connect(analyser);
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
  }, [stream]);

  return <canvas ref={canvasRef} class="voice-dictation-wave" aria-hidden="true" />;
}

function DictationActivityWaveform({ speaking }: { speaking: boolean }) {
  return <span class="voice-dictation-wave voice-dictation-activity" data-speaking={speaking} role="status">
    <span class="sr-only">Listening…</span>
    {SPEECH_ACTIVITY_BARS.map((height, index) =>
      <i key={index} aria-hidden="true" style={{ height, animationDelay: `${-(index % 7) * 100}ms` }} />
    )}
  </span>;
}

type VoiceDictationProps = {
  disabled?: boolean;
  language?: string;
  getDraft: () => string;
  setDraft: (value: string) => void;
  onFeedback?: (notice: DictationNotice) => void;
};

type DictationSession = {
  stream?: MediaStream;
  recognition?: Recognition;
  restartTimer?: number;
  stopping: boolean;
};

export function VoiceDictation(props: VoiceDictationProps) {
  const [capture, setCapture] = useState<MediaStream | "starting" | "listening" | "speaking" | null>(null);
  const [language, setLanguage] = useState(() => defaultLanguage(props.language));
  const session = useRef<DictationSession | null>(null);
  const latest = useRef(props);
  latest.current = props;

  const release = () => {
    const current = session.current;
    session.current = null;
    if (!current) return;
    window.clearTimeout(current.restartTimer);
    try { current.recognition?.abort(); } catch { /* Recognition may already be finished. */ }
    current.stream?.getTracks().forEach(track => track.stop());
  };

  useLayoutEffect(() => release, []);
  useEffect(() => setLanguage(defaultLanguage(props.language)), [props.language]);

  const finish = (message?: string) => {
    release();
    setCapture(null);
    if (message) latest.current.onFeedback?.({ level: "warning", message });
  };

  const stop = () => {
    const current = session.current;
    if (!current || current.stopping) return;
    if (!current.recognition || current.restartTimer !== undefined) {
      finish();
      return;
    }
    current.stopping = true;
    // Keep the stream open until the recognizer delivers its last result.
    try { current.recognition.stop(); } catch { finish(); }
  };

  const start = async (selectedLanguage: string) => {
    if (latest.current.disabled || session.current) return;
    const speechWindow = window as SpeechWindow;
    const Constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    const userAgent = navigator.userAgent;
    const android = /\bAndroid\b/i.test(userAgent);
    const chromiumVersion = Number(/\b(?:Headless)?Chrome\/(\d+)/.exec(userAgent)?.[1]);
    // Desktop Chromium 135+ accepts an audio track. Other browsers can capture through recognition itself.
    const useAudioTrack = !android && chromiumVersion >= 135 && !!navigator.mediaDevices?.getUserMedia;
    if (!window.isSecureContext) {
      finish("Voice dictation requires HTTPS or localhost.");
      return;
    }
    if (!Constructor) {
      finish("Voice dictation is unavailable in this browser.");
      return;
    }

    const current: DictationSession = { stopping: false };
    session.current = current;
    setCapture("starting");
    try {
      let track: MediaStreamTrack | undefined;
      if (useAudioTrack) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
        if (session.current !== current) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        current.stream = stream;
        track = stream.getAudioTracks()[0];
        if (!track || track.readyState !== "live") {
          finish(dictationErrorMessage("audio-capture"));
          return;
        }
      }

      const recognizer = new Constructor();
      current.recognition = recognizer;
      recognizer.lang = selectedLanguage;
      recognizer.continuous = !android;
      recognizer.interimResults = true;
      const startRecognition = () => {
        if (track) recognizer.start(track);
        else recognizer.start();
      };

      const finalized = new Set<number>();
      let interim = "";
      let receivedSpeech = false;
      let restartDelay = MIN_RESTART_DELAY_MS;
      recognizer.onstart = () => {
        if (session.current === current) setCapture(current.stream ?? "listening");
      };
      if (!useAudioTrack) {
        recognizer.onspeechstart = () => {
          if (session.current === current && !current.stopping) setCapture("speaking");
        };
        recognizer.onspeechend = () => {
          if (session.current === current) setCapture("listening");
        };
      }
      recognizer.onresult = event => {
        if (session.current !== current) return;
        const { finalText, interimText } = extractDictationChunk(event.results, finalized);
        if (!finalText && !interimText && (!interim || current.stopping)) return;
        if (finalText || interimText) {
          receivedSpeech = true;
          restartDelay = MIN_RESTART_DELAY_MS;
        }
        if (!useAudioTrack && interimText && !current.stopping) setCapture("speaking");
        const { getDraft, setDraft } = latest.current;
        const draft = getDraft();
        const update = applyDictationUpdate(draft, interim, finalText, interimText);
        if (!update.fits) {
          finish("The message is too long.");
          return;
        }
        interim = update.interim;
        if (update.value !== draft) setDraft(update.value);
      };
      recognizer.onerror = event => {
        if (session.current !== current || event.error === "no-speech" || (event.error === "aborted" && current.stopping)) return;
        finish(dictationErrorMessage(event.error));
      };
      recognizer.onend = () => {
        if (session.current !== current || current.restartTimer !== undefined) return;
        if (current.stopping) {
          finish(receivedSpeech ? undefined : dictationErrorMessage("no-speech"));
          return;
        }
        if (!useAudioTrack) setCapture("listening");
        // Browsers can end a run after a phrase or silence. Keep the mic control active and start a fresh run.
        current.restartTimer = window.setTimeout(() => {
          current.restartTimer = undefined;
          if (session.current !== current) return;
          if (track && track.readyState !== "live") {
            finish(dictationErrorMessage("audio-capture"));
            return;
          }
          interim = "";
          finalized.clear();
          try { startRecognition(); } catch { finish("Dictation stopped unexpectedly."); }
        }, restartDelay);
        restartDelay = Math.min(restartDelay * 2, MAX_RESTART_DELAY_MS);
      };
      startRecognition();
    } catch (error) {
      if (session.current !== current) return;
      const name = error instanceof DOMException ? error.name : "";
      const message = name === "NotAllowedError"
        ? dictationErrorMessage("not-allowed")
        : name === "NotFoundError" || name === "NotReadableError"
          ? dictationErrorMessage("audio-capture")
          : "Dictation could not start.";
      finish(message);
    }
  };
  return <>
    {capture ? <div class="voice-dictation-live-panel">
      {capture === "starting" ? <span class="voice-dictation-status" role="status">Starting mic…</span>
        : typeof capture === "string" ? <DictationActivityWaveform speaking={capture === "speaking"} />
        : <DictationWaveform stream={capture} />}
      <span class="cli-composer-options-toggle voice-dictation-language-control">
        <select class="cli-composer-model voice-dictation-language-select" aria-label="Dictation language" value={language} disabled={capture === "starting"} onChange={event => {
          const next = event.currentTarget.value;
          setLanguage(next);
          finish();
          void start(next);
        }}>
          {!['en-US', 'en-GB', 'bn-BD', 'hi-IN'].includes(language) ? <option value={language}>{language}</option> : null}
          <option value="en-US">English (US)</option><option value="en-GB">English (UK)</option><option value="bn-BD">Bangla</option><option value="hi-IN">Hindi</option>
        </select>
        <DropdownChevronIcon open={false} />
      </span>
      <button type="button" class="voice-dictation-panel-stop" aria-label="Stop dictation" title="Stop dictation" onClick={stop}><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" /></svg></button>
    </div> : <button type="button" class="cli-attach-button voice-dictation-trigger" disabled={props.disabled} aria-label="Start dictation" title="Start dictation" onClick={() => void start(language)}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.6" /><path d="M6 11v1a6 6 0 0 0 12 0v-1M12 18v3m-4 0h8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
    </button>}
  </>;
}
