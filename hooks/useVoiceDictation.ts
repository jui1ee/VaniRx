"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Hold-to-dictate hook.
 *
 * Two engines, one interface:
 *
 *  1. Wispr Flow (preferred when `WISPR_API_KEY` is set on the server).
 *     The browser streams 16 kHz PCM audio over a WebSocket to the Wispr Flow
 *     endpoint. The API key NEVER reaches the client: the server mints a
 *     short-lived client token instead.
 *
 *  2. The browser Web Speech API (fallback, always available).
 *
 * Both produce the same live transcript + duration + waveform data, so the UI
 * does not care which engine is running.
 */

/** Public state of the dictation session. */
export interface DictationState {
  /** True while the button is held. */
  isRecording: boolean;
  /** Live transcript (interim + final concatenated). */
  transcript: string;
  /** Milliseconds of captured audio so far. */
  durationMs: number;
  /** True when the Web Speech API is unavailable in this browser. */
  unsupported: boolean;
  /** Set when the microphone permission was denied. */
  permissionDenied: boolean;
  /** True when a Wispr session is active. */
  wisprActive: boolean;
  /** Last error message, if any. */
  error: string | null;
}

/** Options for {@link useVoiceDictation}. */
export interface UseVoiceDictationOptions {
  /** Server capability flags (from /api/capabilities). */
  wisprEnabled: boolean;
  /** Language tag for the Web Speech API. */
  lang?: string;
  /** Fired when the mic is released, with the final transcript + duration. */
  onComplete?: (transcript: string, durationMs: number) => void;
  /** Fired when the mic is released with too little audio to be useful. */
  onTooShort?: () => void;
  /** Minimum acceptable audio duration. */
  minDurationMs?: number;
}

/** Wispr Flow WebSocket endpoint. */
const WISPR_WS_URL = "wss://platform-api.wisprflow.ai/api/v1/dash/client_ws";

/** Wispr Flow model used for Indian clinical dictation. */
const WISPR_MODEL = "canto-2";

/** The short-lived client token is fetched from this route. */
const TOKEN_ROUTE = "/api/wispr-token";

/** Minimum duration before a transcript is considered usable. */
const DEFAULT_MIN_MS = 1500;

/** Audio capture + speech recognition state machine. */
export function useVoiceDictation(options: UseVoiceDictationOptions) {
  const {
    wisprEnabled = false,
    lang = "en-IN",
    onComplete,
    onTooShort,
    minDurationMs = DEFAULT_MIN_MS,
  } = options;

  const [state, setState] = useState<DictationState>({
    isRecording: false,
    transcript: "",
    durationMs: 0,
    unsupported: false,
    permissionDenied: false,
    wisprActive: false,
    error: null,
  });

  // Refs hold the mutable engine handles so React state stays declarative.
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const startedAtRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wisprSocketRef = useRef<WebSocket | null>(null);
  const wisprStreamRef = useRef<MediaStream | null>(null);
  const cancelledRef = useRef(false);

  /** Feature detection for the Web Speech API. */
  const speechSupported =
    typeof window !== "undefined" &&
    ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setState((s) => ({ ...s, unsupported: !speechSupported }));
  }, [speechSupported]);

  /** Clears the duration timer and stops the waveform analyser. */
  const cleanupAudio = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (analyserRef.current) {
      analyserRef.current = null;
    }
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => undefined);
      audioContextRef.current = null;
    }
    if (mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state !== "inactive") mediaRecorderRef.current.stop();
      } catch {
        /* recorder already stopped */
      }
      mediaRecorderRef.current = null;
    }
  }, []);

  /** Stops any Wispr WebSocket. */
  const cleanupWispr = useCallback(() => {
    const socket = wisprSocketRef.current;
    if (socket) {
      try {
        socket.close();
      } catch {
        /* already closed */
      }
      wisprSocketRef.current = null;
    }
    const stream = wisprStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      wisprStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupAudio();
      cleanupWispr();
    };
  }, [cleanupAudio, cleanupWispr]);

  /**
   * Starts the Web Speech API recognition.
   * The recognition is restarted on every "end" event so continuous mode
   * survives the silence gaps of a dictated prescription.
   */
  const startWebSpeech = useCallback(async () => {
    const Ctor =
      (window as unknown as { SpeechRecognition?: SpeechRecognitionCtor })
        .SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: SpeechRecognitionCtor })
        .webkitSpeechRecognition;

    if (!Ctor) {
      setState((s) => ({ ...s, unsupported: true }));
      return;
    }

    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let finalText = "";

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const alternative = result[0];
        if (result.isFinal) {
          finalText += `${alternative.transcript} `;
        } else {
          interim += alternative.transcript;
        }
      }
      setState((s) => ({ ...s, transcript: `${finalText}${interim}`.trim() }));
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setState((s) => ({ ...s, permissionDenied: true, error: "Microphone permission denied." }));
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        setState((s) => ({ ...s, error: `Speech recognition error: ${event.error}` }));
      }
    };

    recognition.onend = () => {
      // Chrome stops the session after a pause; restart it while recording.
      if (!cancelledRef.current) {
        try {
          recognition.start();
        } catch {
          /* already running */
        }
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      /* already started */
    }
  }, [lang]);

  /**
   * Starts the Wispr Flow session.
   * The server issues a short-lived token; the browser never sees the API key.
   */
  const startWispr = useCallback(async () => {
    setState((s) => ({ ...s, error: null }));

    let token: string;
    let dictionary: string[] = [];
    try {
      const res = await fetch(TOKEN_ROUTE, { cache: "no-store" });
      if (!res.ok) throw new Error(`token route returned ${res.status}`);
      const data = (await res.json()) as { token?: string; dictionary?: string[] };
      if (!data.token) throw new Error("no token in response");
      token = data.token;
      dictionary = data.dictionary ?? [];
    } catch (err) {
      setState((s) => ({
        ...s,
        error: `Wispr unavailable (${(err as Error).message}); using local fallback.`,
      }));
      // Fall back to the Web Speech API rather than failing the capture.
      await startWebSpeech();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 16000,
        },
      });
      wisprStreamRef.current = stream;

      const context = new AudioContext({ sampleRate: 16000 });
      audioContextRef.current = context;
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyserRef.current = analyser;
      source.connect(analyser);

      const socket = new WebSocket(WISPR_WS_URL, ["canto-2"]);
      wisprSocketRef.current = socket;

      socket.onopen = () => {
        setState((s) => ({ ...s, wisprActive: true }));

        socket.send(
          JSON.stringify({
            type: "session.update",
            session: {
              model: WISPR_MODEL,
              token,
              language: "en-IN",
              // Seeded with the top formulary brands plus common clinical
              // phrases so the model does not mangle brand names.
              dictionary_context: dictionary,
            },
          }),
        );
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string) as {
            type?: string;
            text?: string;
            delta?: string;
          };
          if (data.type === "transcript.delta" && data.delta) {
            setState((s) => ({ ...s, transcript: s.transcript + data.delta }));
          } else if (data.type === "transcript.final" && data.text) {
            setState((s) => ({ ...s, transcript: data.text ?? s.transcript }));
          }
        } catch {
          /* ignore malformed frames */
        }
      };

      socket.onerror = () => {
        setState((s) => ({ ...s, error: "Wispr connection error; using local fallback." }));
      };

      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(new Float32Array(input));
        }
      };

      source.connect(processor);
      processor.connect(context.destination);
    } catch (err) {
      setState((s) => ({
        ...s,
        error: `Wispr failed to start (${(err as Error).message}); using local fallback.`,
      }));
      await startWebSpeech();
    }
  }, [startWebSpeech]);

  /** Starts capture: mic stream, waveform analyser, duration timer, engine. */
  const start = useCallback(async () => {
    if (state.isRecording) return;
    cancelledRef.current = false;
    startedAtRef.current = Date.now();

    setState((s) => ({
      ...s,
      isRecording: true,
      transcript: "",
      durationMs: 0,
      error: null,
    }));

    // Microphone stream for the waveform (and for Wispr when enabled).
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });

      const context = new AudioContext();
      audioContextRef.current = context;
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyserRef.current = analyser;
      source.connect(analyser);

      // Keep the stream alive for the duration of the hold.
      const keepAlive = setInterval(() => undefined, 1000);
      stream.getTracks()[0].addEventListener("ended", () => clearInterval(keepAlive));
    } catch {
      setState((s) => ({
        ...s,
        permissionDenied: true,
        error: "Microphone permission denied.",
      }));
    }

    // Duration timer.
    timerRef.current = setInterval(() => {
      setState((s) => ({ ...s, durationMs: Date.now() - startedAtRef.current }));
    }, 100);

    // Speech engine.
    if (wisprEnabled) {
      await startWispr();
    } else if (speechSupported) {
      await startWebSpeech();
    } else {
      setState((s) => ({ ...s, unsupported: true }));
    }
  }, [state.isRecording, wisprEnabled, speechSupported, startWispr, startWebSpeech]);

  /** Stops capture and reports the result. */
  const stop = useCallback(async () => {
    if (!state.isRecording) return;
    cancelledRef.current = true;

    const durationMs = Date.now() - startedAtRef.current;

    // Stop the Web Speech recogniser.
    const recognition = recognitionRef.current;
    if (recognition) {
      try {
        recognition.onend = null;
        recognition.stop();
      } catch {
        /* already stopped */
      }
      recognitionRef.current = null;
    }

    cleanupAudio();
    cleanupWispr();

    const transcript = state.transcript.trim();

    setState((s) => ({
      ...s,
      isRecording: false,
      durationMs,
      transcript,
      wisprActive: false,
    }));

    if (!transcript || durationMs < minDurationMs) {
      onTooShort?.();
      return;
    }

    onComplete?.(transcript, durationMs);
  }, [state.isRecording, state.transcript, minDurationMs, onComplete, onTooShort, cleanupAudio, cleanupWispr]);

  /** Reads the current waveform amplitude (0..1) for the canvas. */
  const readWaveform = useCallback((): number => {
    const analyser = analyserRef.current;
    if (!analyser) return 0;
    const buffer = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(buffer);
    let peak = 0;
    for (const v of buffer) {
      const amplitude = Math.abs(v - 128) / 128;
      if (amplitude > peak) peak = amplitude;
    }
    return peak;
  }, []);

  /** Clears the transcript (used by the editable fallback box). */
  const setTranscript = useCallback((text: string) => {
    setState((s) => ({ ...s, transcript: text }));
  }, []);

  /** Clears the error banner. */
  const clearError = useCallback(() => {
    setState((s) => ({ ...s, error: null }));
  }, []);

  return {
    ...state,
    start,
    stop,
    readWaveform,
    setTranscript,
    clearError,
    speechSupported,
  };
}

/* -------------------------------------------------------------------------- */
/* Minimal Web Speech API typings                                             */
/* -------------------------------------------------------------------------- */

interface SpeechRecognitionAlternative {
  transcript: string;
}

interface SpeechRecognitionResult {
  isFinal: boolean;
  0: SpeechRecognitionAlternative;
  length: number;
}

interface SpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResult;
  };
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface SpeechRecognitionCtor {
  new (): SpeechRecognitionLike;
}
