type AudioSamples = { audio: Float32Array; sampling_rate: number };
type Reply =
  | { type: 'progress'; percent: number }
  | { type: 'ready' }
  | { type: 'audio'; id: number; audio: Float32Array; sampling_rate: number }
  | { type: 'error'; id?: number; message: string };

let worker: Worker | null = null;
let ready = false;
let preparing: Promise<void> | null = null;
let nextId = 0;
const requests = new Map<
  number,
  { resolve: (audio: AudioSamples) => void; reject: (cause: Error) => void }
>();

export const naturalVoiceReady = () => ready;

const getWorker = () => {
  if (worker) return worker;
  const instance = new Worker(new URL('./naturalVoice.worker.ts', import.meta.url), {
    type: 'module',
    name: 'Emdeck local voice',
  });
  worker = instance;
  return instance;
};

export const prepareNaturalVoice = (onProgress: (percent: number) => void): Promise<void> => {
  if (ready) return Promise.resolve();
  if (preparing) return preparing;
  preparing = new Promise<void>((resolve, reject) => {
    const instance = getWorker();
    const fail = (message: string) => {
      preparing = null;
      reject(new Error(message));
    };
    instance.onmessage = (event: MessageEvent<Reply>) => {
      const reply = event.data;
      if (reply.type === 'progress') onProgress(reply.percent);
      if (reply.type === 'ready') {
        ready = true;
        resolve();
      }
      if (reply.type === 'audio') {
        requests.get(reply.id)?.resolve({ audio: reply.audio, sampling_rate: reply.sampling_rate });
        requests.delete(reply.id);
      }
      if (reply.type === 'error') {
        if (reply.id === undefined) fail(reply.message);
        else {
          requests.get(reply.id)?.reject(new Error(reply.message));
          requests.delete(reply.id);
        }
      }
    };
    instance.onerror = event => fail(event.message || 'The local voice worker could not start.');
    instance.postMessage({ type: 'prepare' });
  });
  return preparing;
};

export const generateNaturalVoice = (answer: string): Promise<AudioSamples> => {
  if (!ready || !worker) return Promise.reject(new Error('Natural voice has not loaded yet.'));
  const id = ++nextId;
  return new Promise<AudioSamples>((resolve, reject) => {
    requests.set(id, { resolve, reject });
    worker?.postMessage({ type: 'generate', id, text: answer.slice(0, 600) });
  });
};
