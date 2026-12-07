import { GLYPHS, TUNINGS } from './project.js';

const LOWEST_FREQUENCY = 55;
const HIGHEST_FREQUENCY = 2000;
const MINIMUM_RMS = 0.008;
const YIN_THRESHOLD = 0.15;

/** Identify one steady musical tone; return null for silence or unpitched input. */
export function detectPitch(samples, sampleRate) {
  if (!(samples instanceof Float32Array) || samples.length < 64 ||
      !Number.isFinite(sampleRate) || sampleRate < 4000) return null;

  // Averaging adjacent samples reduces the work at high device sample rates.
  const stride = Math.max(1, Math.floor(sampleRate / 22050));
  const rate = sampleRate / stride;
  const length = Math.floor(samples.length / stride);
  const signal = new Float64Array(length);
  let mean = 0;
  for (let i = 0; i < length; i += 1) {
    let value = 0;
    for (let j = 0; j < stride; j += 1) value += samples[i * stride + j];
    if (!Number.isFinite(value)) return null;
    signal[i] = value / stride;
    mean += signal[i];
  }
  mean /= length;
  let squareSum = 0;
  for (let i = 0; i < length; i += 1) {
    signal[i] -= mean;
    squareSum += signal[i] ** 2;
  }
  if (Math.sqrt(squareSum / length) < MINIMUM_RMS) return null;

  // YIN's cumulative mean normalized difference selects the first strong period,
  // rather than the strongest harmonic. The fixed comparison window avoids a
  // preference for large lags simply because fewer samples remain.
  const maxLag = Math.min(Math.ceil(rate / LOWEST_FREQUENCY) + 1, Math.floor(length / 2));
  const windowLength = length - maxLag;
  const normalized = new Float64Array(maxLag + 1);
  const differences = new Float64Array(maxLag + 1);
  normalized[0] = 1;
  let cumulative = 0;
  for (let lag = 1; lag <= maxLag; lag += 1) {
    let difference = 0;
    for (let i = 0; i < windowLength; i += 1) {
      const delta = signal[i] - signal[i + lag];
      difference += delta * delta;
    }
    differences[lag] = difference;
    cumulative += difference;
    normalized[lag] = cumulative > 0 ? difference * lag / cumulative : 1;
  }

  let period = 0;
  for (let lag = 2; lag < maxLag; lag += 1) {
    if (normalized[lag] < YIN_THRESHOLD) {
      while (lag + 1 <= maxLag && normalized[lag + 1] < normalized[lag]) lag += 1;
      period = lag;
      break;
    }
  }
  if (!period || period >= maxLag) return null;

  // Subsample interpolation keeps the cents display useful between grid pitches.
  const before = differences[period - 1];
  const center = differences[period];
  const after = differences[period + 1];
  const curvature = before - 2 * center + after;
  const correction = curvature === 0 ? 0 : 0.5 * (before - after) / curvature;
  const frequency = rate / (period + Math.max(-1, Math.min(1, correction)));
  if (frequency < LOWEST_FREQUENCY - 0.1 || frequency > HIGHEST_FREQUENCY + 1) return null;
  return { frequency, confidence: Math.max(0, Math.min(1, 1 - normalized[period])) };
}

/** Nearest logogram pitch, with octaves relative to the selected 一 reference. */
export function pitchForFrequency(frequency, tuning = 'qing') {
  if (!Number.isFinite(frequency) || frequency <= 0 || !Object.hasOwn(TUNINGS, tuning)) return null;
  const reference = TUNINGS[tuning].frequency;
  const semitones = GLYPHS.length * Math.log2(frequency / reference);
  const nearest = Math.round(semitones);
  const octave = Math.floor(nearest / GLYPHS.length);
  const pitch = ((nearest % GLYPHS.length) + GLYPHS.length) % GLYPHS.length;
  const targetFrequency = reference * 2 ** (nearest / GLYPHS.length);
  return { pitch, octave, cents: 100 * (semitones - nearest), frequency, targetFrequency };
}

function release(session) {
  if (!session || session.released) return;
  session.released = true;
  if (session.timer !== null) clearTimeout(session.timer);
  for (const [track, listener] of session.listeners) track.removeEventListener?.('ended', listener);
  session.source?.disconnect();
  session.analyser?.disconnect();
  for (const track of session.stream?.getTracks() ?? []) track.stop();
  try { Promise.resolve(session.context.close()).catch(() => {}); } catch { /* Already closed. */ }
}

function microphoneError(error) {
  const messages = {
    NotAllowedError: 'Microphone access was not allowed. Enable it in your browser’s site settings, then try again.',
    NotFoundError: 'No microphone was found. Connect one, then try again.',
    NotReadableError: 'The microphone could not be opened. Check whether another app is using it.',
    SecurityError: 'Microphone access is disabled in this browser.',
  };
  return new Error(messages[error?.name] || error?.message || 'The microphone could not be started.');
}

/** Local analysis only: no recording, uploading, or microphone-to-speaker output. */
export class MicrophoneTuner {
  #generation = 0;
  #session = null;
  #callbacks = null;

  async start({ onPitch = () => {}, onStatus = () => {}, onError = () => {} } = {}) {
    this.stop();
    const generation = this.#generation;
    this.#callbacks = { onPitch, onStatus, onError };
    onStatus('requesting');
    if (generation !== this.#generation) return false;
    let session;
    try {
      const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!globalThis.navigator?.mediaDevices?.getUserMedia || !AudioContextClass) {
        throw new Error('This browser cannot access the microphone here. Open the app using HTTPS in a supported browser.');
      }
      const context = new AudioContextClass();
      session = { context, stream: null, source: null, analyser: null, timer: null, listeners: [], released: false };
      this.#session = session;
      // Start resuming within the button's user gesture, before the permission prompt.
      const resumed = Promise.resolve(context.resume()).then(() => null, error => error);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false,
      });
      if (generation !== this.#generation) {
        for (const track of stream.getTracks()) track.stop();
        release(session);
        return false;
      }
      session.stream = stream;
      const resumeError = await resumed;
      if (generation !== this.#generation) { release(session); return false; }
      if (resumeError) throw resumeError;

      session.analyser = context.createAnalyser();
      session.analyser.fftSize = Math.min(16384, Math.max(2048, 2 ** Math.ceil(Math.log2(context.sampleRate * 4 / LOWEST_FREQUENCY))));
      session.analyser.smoothingTimeConstant = 0;
      session.source = context.createMediaStreamSource(stream);
      session.source.connect(session.analyser);
      // An analyser needs no connection to the audio destination to provide data.
      const samples = new Float32Array(session.analyser.fftSize);
      let recent = [];
      for (const track of stream.getTracks()) {
        const ended = () => { if (generation === this.#generation) this.stop(); };
        track.addEventListener?.('ended', ended);
        session.listeners.push([track, ended]);
      }
      onStatus('listening');
      const read = () => {
        if (generation !== this.#generation) return;
        try {
          session.analyser.getFloatTimeDomainData(samples);
          const detected = detectPitch(samples, context.sampleRate);
          if (detected) {
            if (recent.length && Math.abs(12 * Math.log2(detected.frequency / recent.at(-1))) > 0.5) recent = [];
            recent.push(detected.frequency);
            if (recent.length > 3) recent.shift();
            const sorted = [...recent].sort((a, b) => a - b);
            onPitch({ ...detected, frequency: sorted[Math.floor(sorted.length / 2)] });
          } else {
            recent = [];
            onPitch(null);
          }
          if (generation === this.#generation) session.timer = setTimeout(read, 80);
        } catch (error) {
          if (generation === this.#generation) {
            this.stop();
            onError(microphoneError(error));
          }
        }
      };
      read();
      return generation === this.#generation;
    } catch (error) {
      release(session);
      if (generation !== this.#generation) return false;
      this.#session = null;
      this.#callbacks = null;
      onStatus('stopped');
      onError(microphoneError(error));
      return false;
    }
  }

  stop() {
    this.#generation += 1;
    release(this.#session);
    this.#session = null;
    const callbacks = this.#callbacks;
    this.#callbacks = null;
    callbacks?.onStatus('stopped');
  }
}
