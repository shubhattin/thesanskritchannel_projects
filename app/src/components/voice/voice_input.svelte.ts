import { toast } from 'svelte-sonner';
import { z } from 'zod';
import { encodeWav, frameLevel, SPEECH_SAMPLE_RATE } from '~/lib/voice/wav';

export type VoiceStatus = 'idle' | 'requesting' | 'recording' | 'transcribing';

/** Shorter takes are treated as a mis-click and dropped without a request. */
const MIN_SECONDS = 0.5;
/** Below this peak loudness the take is treated as silence. */
const SILENCE_PEAK = 0.012;

type Session = {
  stream: MediaStream;
  context: AudioContext;
  recorder: MediaRecorder;
  chunks: Blob[];
  startedAt: number;
  peak: number;
  timer: number;
  cancelled: boolean;
};

const RECORDER_TYPES = [
  'audio/webm;codecs=opus',
  'audio/ogg;codecs=opus',
  'audio/mp4',
  'audio/webm'
];

const pickRecorderType = () =>
  RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';

/** Decode whatever MediaRecorder produced and re-render it as 16 kHz mono WAV. */
async function toSpeechWav(recording: Blob): Promise<Blob> {
  const decoder = new AudioContext();
  try {
    const decoded = await decoder.decodeAudioData(await recording.arrayBuffer());
    const frames = Math.max(1, Math.ceil(decoded.duration * SPEECH_SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, frames, SPEECH_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    return new Blob([encodeWav(rendered.getChannelData(0), SPEECH_SAMPLE_RATE)], {
      type: 'audio/wav'
    });
  } finally {
    void decoder.close();
  }
}

const transcript_response_schema = z.object({
  text: z.string().optional(),
  error: z.string().optional(),
  message: z.string().optional()
});

async function requestTranscript(endpoint: string, wav: Blob, signal: AbortSignal) {
  const form = new FormData();
  form.append('audio', wav, 'speech.wav');
  const response = await fetch(endpoint, { method: 'POST', body: form, signal });
  const parsed = transcript_response_schema.safeParse(await response.json().catch(() => null));
  const body = parsed.success ? parsed.data : {};
  if (!response.ok) throw new Error(body.error ?? body.message ?? `HTTP ${response.status}`);
  return body.text?.trim() ?? '';
}

/** `name` of the DOMException getUserMedia rejected with. */
const micErrorMessage = (name: string) => {
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone access was blocked — allow it in the browser to use voice input.';
  }
  if (name === 'NotFoundError') return 'No microphone found.';
  return 'Could not start the microphone.';
};

/**
 * Record from the microphone, then transcribe on the server.
 * `analyser` feeds a live waveform while recording; `onTranscript` gets the text.
 */
export class VoiceInput {
  status = $state<VoiceStatus>('idle');
  elapsed = $state(0);
  analyser = $state.raw<AnalyserNode | null>(null);
  readonly active = $derived(this.status === 'recording' || this.status === 'transcribing');

  #session: Session | null = null;
  #abort: AbortController | null = null;
  readonly #onTranscript: (text: string) => void;
  readonly #endpoint: string;
  /** Recording stops on its own here (keeps the WAV under the upload limit). */
  readonly maxSeconds: number;

  constructor(
    onTranscript: (text: string) => void,
    endpoint = '/api/agents/transcribe',
    maxSeconds = 120
  ) {
    this.#onTranscript = onTranscript;
    this.#endpoint = endpoint;
    this.maxSeconds = maxSeconds;
  }

  #release(session: Session) {
    window.clearInterval(session.timer);
    for (const track of session.stream.getTracks()) track.stop();
    void session.context.close();
    if (this.#session === session) this.#session = null;
    this.analyser = null;
  }

  async #transcribe(session: Session) {
    const seconds = (performance.now() - session.startedAt) / 1000;
    if (seconds < MIN_SECONDS) {
      this.status = 'idle';
      return;
    }
    if (session.peak < SILENCE_PEAK) {
      toast.info('No speech detected — check your microphone.');
      this.status = 'idle';
      return;
    }
    this.status = 'transcribing';
    const controller = new AbortController();
    this.#abort = controller;
    try {
      const recording = new Blob(session.chunks, { type: session.recorder.mimeType });
      const text = await requestTranscript(
        this.#endpoint,
        await toSpeechWav(recording),
        controller.signal
      );
      if (controller.signal.aborted) return;
      if (text) this.#onTranscript(text);
      else toast.info('Nothing was transcribed — try speaking a little louder.');
    } catch (error) {
      if (controller.signal.aborted) return;
      toast.error(`Transcription failed: ${error instanceof Error ? error.message : 'error'}`);
    } finally {
      if (this.#abort === controller) {
        this.#abort = null;
        this.status = 'idle';
      }
    }
  }

  start = async () => {
    if (this.#session || this.#abort) return;
    if (!navigator.mediaDevices?.getUserMedia || !('MediaRecorder' in window)) {
      toast.error('Voice input is not supported in this browser.');
      return;
    }
    this.status = 'requesting';
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
    } catch (error) {
      toast.error(micErrorMessage(error instanceof DOMException ? error.name : ''));
      this.status = 'idle';
      return;
    }

    const context = new AudioContext();
    const node = context.createAnalyser();
    node.fftSize = 1024;
    node.smoothingTimeConstant = 0.6;
    context.createMediaStreamSource(stream).connect(node);
    const mimeType = pickRecorderType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const frame = new Uint8Array(node.fftSize);
    const session: Session = {
      stream,
      context,
      recorder,
      chunks: [],
      startedAt: performance.now(),
      peak: 0,
      cancelled: false,
      timer: window.setInterval(() => {
        node.getByteTimeDomainData(frame);
        session.peak = Math.max(session.peak, frameLevel(frame));
        const seconds = (performance.now() - session.startedAt) / 1000;
        this.elapsed = seconds;
        if (seconds >= this.maxSeconds) {
          toast.info(`Recording stopped at the ${Math.round(this.maxSeconds / 60)} minute limit.`);
          this.stop();
        }
      }, 100)
    };
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) session.chunks.push(event.data);
    });
    recorder.addEventListener('stop', () => {
      this.#release(session);
      if (session.cancelled) this.status = 'idle';
      else void this.#transcribe(session);
    });
    this.#session = session;
    recorder.start(250);
    this.elapsed = 0;
    this.analyser = node;
    this.status = 'recording';
  };

  /** Finish the take and transcribe it. */
  stop = () => {
    const session = this.#session;
    if (session?.recorder.state === 'recording') session.recorder.stop();
  };

  /** Drop the take (or the transcription in flight) without sending anything. */
  cancel = () => {
    const session = this.#session;
    if (session) {
      session.cancelled = true;
      if (session.recorder.state === 'recording') session.recorder.stop();
      else this.#release(session);
    }
    if (this.#abort) {
      this.#abort.abort();
      this.#abort = null;
    }
    this.status = 'idle';
  };
}

const AUTO_SEND_KEY = 'agents.voice.auto_send';

/** "Send as soon as it is transcribed" — on unless turned off (remembered per browser). */
export function readVoiceAutoSend() {
  try {
    return localStorage.getItem(AUTO_SEND_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function storeVoiceAutoSend(value: boolean) {
  try {
    localStorage.setItem(AUTO_SEND_KEY, String(value));
  } catch {
    // Storage blocked (private mode): the choice just isn't remembered.
  }
}
