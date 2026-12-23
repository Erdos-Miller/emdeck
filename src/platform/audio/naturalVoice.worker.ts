import { KokoroTTS, env } from 'kokoro-js';
import ortWasm from '../../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url';

type Request = { type: 'prepare' } | { type: 'generate'; id: number; text: string };
let model: KokoroTTS | null = null;

const prepare = async () => {
  if (model) return;
  env.wasmPaths = { wasm: ortWasm };
  model = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: update => {
      if ('progress' in update && typeof update.progress === 'number')
        postMessage({ type: 'progress', percent: Math.round(update.progress) });
    },
  });
};

onmessage = (event: MessageEvent<Request>) => {
  const request = event.data;
  if (request.type === 'prepare') {
    void prepare().then(
      () => postMessage({ type: 'ready' }),
      cause => postMessage({ type: 'error', message: String(cause) })
    );
    return;
  }
  void prepare()
    .then(async () => {
      if (!model) throw new Error('Natural voice model is unavailable.');
      const result = await model.generate(request.text, { voice: 'af_heart', speed: 1.08 });
      const audio = new Float32Array(result.audio);
      postMessage(
        { type: 'audio', id: request.id, audio, sampling_rate: result.sampling_rate },
        { transfer: [audio.buffer] }
      );
    })
    .catch(cause => postMessage({ type: 'error', id: request.id, message: String(cause) }));
};
