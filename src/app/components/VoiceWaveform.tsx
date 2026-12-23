import { useEffect, useRef } from 'react';

type Mode = 'idle' | 'listening' | 'speaking';

export default function VoiceWaveform({ mode, level }: { mode: Mode; level: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const signal = useRef({ mode, level });
  useEffect(() => {
    signal.current = { mode, level };
  }, [mode, level]);
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const context = surface.getContext('2d');
    if (!context) return;
    let frame = 0;
    const draw = (time: number) => {
      const width = Math.max(1, surface.clientWidth);
      const height = Math.max(1, surface.clientHeight);
      const ratio = window.devicePixelRatio || 1;
      if (
        surface.width !== Math.round(width * ratio) ||
        surface.height !== Math.round(height * ratio)
      ) {
        surface.width = Math.round(width * ratio);
        surface.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const { mode: currentMode, level: currentLevel } = signal.current;
      const amplitude = currentMode === 'idle' ? 1 : 3 + Math.min(1, currentLevel) * 29;
      const travel = time * (currentMode === 'speaking' ? 0.011 : 0.008);
      context.strokeStyle = getComputedStyle(surface).color;
      context.lineWidth = 2.5;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.beginPath();
      for (let x = 0; x <= width; x += 3) {
        const position = x / width;
        const envelope = Math.pow(Math.sin(Math.PI * position), 1.4);
        const ripple =
          Math.sin(position * 49 - travel) * 0.6 +
          Math.sin(position * 83 + travel * 0.8) * 0.25 +
          Math.sin(position * 21 - travel * 0.4) * 0.15;
        const y = height / 2 + amplitude * envelope * ripple;
        if (x === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.stroke();
      frame = window.requestAnimationFrame(draw);
    };
    frame = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(frame);
  }, []);
  return (
    <canvas
      ref={canvas}
      className='voice-waveform'
      data-mode={mode}
      role='img'
      aria-label={
        mode === 'listening'
          ? 'Live microphone waveform'
          : mode === 'speaking'
            ? 'Live assistant voice waveform'
            : 'Voice waveform at rest'
      }
    />
  );
}
