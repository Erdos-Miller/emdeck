import { useEffect, useRef, useState } from 'react';
import {
  generateNaturalVoice,
  naturalVoiceReady,
  prepareNaturalVoice,
} from '../../platform/audio/naturalVoice';

type Playback = { stop: () => void };

export const useAssistantVoice = (open: boolean) => {
  const [status, setStatus] = useState<'loading' | 'ready' | 'system'>('loading');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [level, setLevel] = useState(0);
  const context = useRef<AudioContext | null>(null);
  const playback = useRef<Playback | null>(null);
  const request = useRef(0);

  const unlock = () => {
    try {
      context.current ??= new AudioContext();
      void context.current.resume().catch(() => {});
    } catch {
      // System speech remains available when Web Audio is unavailable.
    }
  };

  const cancel = () => {
    request.current++;
    playback.current?.stop();
    playback.current = null;
    window.speechSynthesis?.cancel();
    setSpeaking(false);
    setLevel(0);
  };

  useEffect(() => {
    if (!open) return;
    let mounted = true;
    if (naturalVoiceReady()) {
      setStatus('ready');
      return;
    }
    setStatus('loading');
    setError('');
    void prepareNaturalVoice(percent => {
      if (mounted) setProgress(percent);
    }).then(
      () => {
        if (mounted) setStatus('ready');
      },
      cause => {
        if (mounted) {
          setStatus('system');
          setError(String(cause));
        }
      }
    );
    return () => {
      mounted = false;
    };
  }, [open]);

  useEffect(
    () => () => {
      request.current++;
      playback.current?.stop();
      window.speechSynthesis?.cancel();
      if (context.current) void context.current.close();
    },
    []
  );

  const speakSystem = (text: string, current: number) =>
    new Promise<void>(resolve => {
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
        resolve();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      let frame = 0;
      const pulse = window.setInterval(() => {
        if (request.current === current) setLevel(0.15 + Math.abs(Math.sin(frame++ * 0.72)) * 0.4);
      }, 55);
      const finish = () => {
        window.clearTimeout(timer);
        window.clearInterval(pulse);
        resolve();
      };
      const timer = window.setTimeout(finish, 12_000);
      utterance.onend = finish;
      utterance.onerror = finish;
      playback.current = { stop: finish };
      window.speechSynthesis.speak(utterance);
    });

  const speakNatural = async (text: string, current: number) => {
    const samples = await generateNaturalVoice(text);
    if (request.current !== current) return;
    const audioContext = context.current;
    if (!audioContext || audioContext.state === 'closed')
      throw new Error('Audio output unavailable');
    await audioContext.resume();
    if (request.current !== current) return;
    const buffer = audioContext.createBuffer(1, samples.audio.length, samples.sampling_rate);
    buffer.copyToChannel(new Float32Array(samples.audio), 0);
    const source = audioContext.createBufferSource();
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 1024;
    source.buffer = buffer;
    source.connect(analyser);
    analyser.connect(audioContext.destination);
    await new Promise<void>(resolve => {
      let animation = 0;
      let ended = false;
      const values = new Float32Array(analyser.fftSize);
      const finish = () => {
        if (ended) return;
        ended = true;
        window.cancelAnimationFrame(animation);
        source.disconnect();
        analyser.disconnect();
        resolve();
      };
      const draw = () => {
        if (ended) return;
        analyser.getFloatTimeDomainData(values);
        let energy = 0;
        for (const value of values) energy += value * value;
        if (request.current === current)
          setLevel(Math.min(1, Math.sqrt(energy / values.length) * 5));
        animation = window.requestAnimationFrame(draw);
      };
      source.onended = finish;
      playback.current = {
        stop: () => {
          try {
            source.stop();
          } catch {
            finish();
          }
          finish();
        },
      };
      source.start();
      draw();
    });
  };

  const speak = async (text: string) => {
    cancel();
    const current = request.current;
    setSpeaking(true);
    try {
      if (naturalVoiceReady()) {
        try {
          await speakNatural(text, current);
        } catch {
          if (request.current === current) await speakSystem(text, current);
        }
      } else await speakSystem(text, current);
    } finally {
      if (request.current === current) {
        playback.current = null;
        setSpeaking(false);
        setLevel(0);
      }
    }
  };

  return { status, progress, error, speaking, level, unlock, cancel, speak };
};
