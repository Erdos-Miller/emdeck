import { Channel } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { call } from '../../platform/desktop/api';

type Capture = {
  stream: MediaStream;
  context: AudioContext;
  source: MediaStreamAudioSourceNode;
  processor: ScriptProcessorNode;
};

const requestMicrophone = () =>
  new Promise<MediaStream>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      settled = true;
      reject(
        new Error(
          'Microphone access did not respond. Check Windows microphone access for desktop apps, then retry.'
        )
      );
    }, 30_000);
    void navigator.mediaDevices.getUserMedia({ audio: true }).then(
      stream => {
        if (settled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        settled = true;
        window.clearTimeout(timer);
        resolve(stream);
      },
      cause => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(cause);
      }
    );
  });

const waitForAudio = (resume: Promise<void>) =>
  Promise.race([
    resume,
    new Promise<never>((_, reject) =>
      window.setTimeout(
        () => reject(new Error('Audio capture did not start. Click Listen again to retry.')),
        10_000
      )
    ),
  ]);

const encodeAudio = (samples: number[]) => {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((sample, index) => view.setInt16(index * 2, sample, true));
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
};

const release = (capture: Capture | null) => {
  if (!capture) return;
  capture.processor.onaudioprocess = null;
  capture.processor.disconnect();
  capture.source.disconnect();
  capture.stream.getTracks().forEach(track => track.stop());
  void capture.context.close();
};

export const useAssistantListening = (onSpeech: (text: string) => Promise<void>) => {
  const [listening, setListening] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');
  const capture = useRef<Capture | null>(null);
  const pendingContext = useRef<AudioContext | null>(null);
  const desired = useRef(false);
  const generation = useRef(0);
  const callback = useRef(onSpeech);
  useEffect(() => {
    callback.current = onSpeech;
  }, [onSpeech]);

  const stop = () => {
    generation.current++;
    desired.current = false;
    setPreparing(false);
    setStage('');
    setLevel(0);
    release(capture.current);
    capture.current = null;
    if (pendingContext.current) void pendingContext.current.close();
    pendingContext.current = null;
    setListening(false);
    window.speechSynthesis?.cancel();
  };

  const start = async () => {
    const request = ++generation.current;
    desired.current = true;
    setError('');
    setPreparing(true);
    setProgress(0);
    setStage('Checking local speech model…');
    try {
      // Start Web Audio inside the click gesture, before the model download awaits.
      const context = new AudioContext();
      pendingContext.current = context;
      const resumed = context.resume();
      void resumed.catch(() => {});
      if (!(await call('speech_model_ready', {}))) {
        setStage('Downloading speech model…');
        const progressChannel = new Channel<number>();
        progressChannel.onmessage = value => {
          if (generation.current === request) setProgress(value);
        };
        await call('speech_prepare_model', { onProgress: progressChannel });
      }
      if (!desired.current || generation.current !== request) return;
      setStage('Waiting for microphone access…');
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error('Microphone capture is unavailable in this webview.');
      const stream = await requestMicrophone();
      if (!desired.current || generation.current !== request) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      setStage('Starting audio capture…');
      if (context.sampleRate < 16000) {
        stream.getTracks().forEach(track => track.stop());
        throw new Error('Microphone sample rate is too low.');
      }
      let source: MediaStreamAudioSourceNode;
      let processor: ScriptProcessorNode;
      try {
        source = context.createMediaStreamSource(stream);
        processor = context.createScriptProcessor(4096, 1, 1);
      } catch (cause) {
        stream.getTracks().forEach(track => track.stop());
        throw cause;
      }
      capture.current = { stream, context, source, processor };
      pendingContext.current = null;
      let phase = 0,
        sum = 0,
        count = 0,
        voicedFrames = 0,
        quietSamples = 0;
      let speaking = false,
        processing = false;
      let preRoll: number[] = [],
        samples: number[] = [];
      let lastLevelAt = 0;
      processor.onaudioprocess = event => {
        if (!desired.current || processing) return;
        const input = event.inputBuffer.getChannelData(0);
        const frame: number[] = [];
        let energy = 0;
        for (const sample of input) {
          energy += sample * sample;
          sum += sample;
          count++;
          phase += 16000;
          if (phase >= context.sampleRate) {
            frame.push(Math.max(-32768, Math.min(32767, Math.round((sum / count) * 32767))));
            phase -= context.sampleRate;
            sum = 0;
            count = 0;
          }
        }
        const rms = Math.sqrt(energy / input.length);
        if (performance.now() - lastLevelAt > 45) {
          setLevel(Math.min(1, rms * 6));
          lastLevelAt = performance.now();
        }
        const voiced = rms > 0.012;
        if (!speaking) {
          preRoll.push(...frame);
          if (preRoll.length > 6400) preRoll = preRoll.slice(-6400);
          voicedFrames = voiced ? voicedFrames + 1 : 0;
          if (voicedFrames >= 2) {
            speaking = true;
            samples = preRoll;
            preRoll = [];
            quietSamples = 0;
          }
          return;
        }
        samples.push(...frame);
        quietSamples = voiced ? 0 : quietSamples + frame.length;
        if (quietSamples < 8000 && samples.length < 16_000 * 18) return;
        const clip = samples;
        speaking = false;
        samples = [];
        preRoll = [];
        voicedFrames = 0;
        quietSamples = 0;
        if (clip.length < 8000) return;
        processing = true;
        setLevel(0);
        setTranscribing(true);
        void call('speech_transcribe', { audio: encodeAudio(clip) })
          .then(async transcript => {
            if (desired.current && generation.current === request && transcript.trim())
              await callback.current(transcript.trim());
          })
          .catch(cause => {
            if (generation.current === request) setError(`Local transcription: ${String(cause)}`);
          })
          .finally(() => {
            processing = false;
            if (generation.current === request) setTranscribing(false);
          });
      };
      source.connect(processor);
      processor.connect(context.destination);
      await waitForAudio(resumed);
      if (desired.current && generation.current === request) {
        setListening(true);
        setStage('');
      }
    } catch (cause) {
      if (generation.current !== request) return;
      desired.current = false;
      release(capture.current);
      capture.current = null;
      if (pendingContext.current) void pendingContext.current.close();
      pendingContext.current = null;
      setListening(false);
      setLevel(0);
      setError(String(cause));
    } finally {
      if (generation.current === request) setPreparing(false);
    }
  };
  const toggle = () => {
    if (desired.current) stop();
    else void start();
  };
  useEffect(
    () => () => {
      generation.current++;
      desired.current = false;
      release(capture.current);
      capture.current = null;
      if (pendingContext.current) void pendingContext.current.close();
      pendingContext.current = null;
    },
    []
  );
  return { listening, preparing, transcribing, progress, stage, level, error, toggle };
};
