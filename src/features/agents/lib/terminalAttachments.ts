import { getCurrentWebview } from '@tauri-apps/api/webview';
import type { Terminal } from '@xterm/xterm';
import { call, native } from '../../../platform/desktop/api';
import { validateAttachments } from '../services/attachments';

interface Options {
  id: () => string | null;
  unavailable?: string;
  save?: (id: string, file: File, signal: AbortSignal) => Promise<string>;
  nativePaths?: boolean;
  onError: (error: unknown) => void;
}

/** Other webviews expose images in the event, and macOS may prompt for an async read. */
const linuxWebview = () => navigator.userAgent.includes('Linux');

/** WebKitGTK omits images from paste events but serves them, as PNG, from the async API. */
const readClipboardImages = async () => {
  const images: File[] = [];
  for (const item of await navigator.clipboard.read()) {
    if (!item.types.includes('image/png')) continue;
    const blob = await item.getType('image/png');
    images.push(new File([blob], 'clipboard.png', { type: blob.type }));
  }
  return images;
};

/** Own listeners with the xterm instance, never with appearance or title updates. */
export const bindTerminalAttachments = (host: HTMLElement, term: Terminal, options: Options) => {
  const target = host.closest<HTMLElement>('.terminal-pane') ?? host;
  let disposed = false;
  const controller = new AbortController();
  let queue = Promise.resolve();
  const id = () => {
    if (options.unavailable) throw new Error(options.unavailable);
    if (!native) throw new Error('File attachments require the Emdeck desktop app.');
    const id = options.id();
    if (!id) throw new Error('Wait for the terminal to connect before attaching files.');
    return id;
  };
  const enqueue = (prepare: (id: string) => Promise<string>) => {
    term.focus();
    queue = queue
      .then(async () => {
        if (disposed) return;
        const session = id();
        target.dataset.attachmentBusy = 'true';
        try {
          const input = await prepare(session);
          if (input && !disposed && options.id() === session) term.paste(input);
        } finally {
          delete target.dataset.attachmentBusy;
        }
      })
      .catch(error => {
        if (!disposed) options.onError(error);
      });
  };
  const files = (source: File[] | Promise<File[]>) =>
    enqueue(async id => {
      const files = await source;
      // An asynchronous clipboard read can find nothing to attach.
      if (!files.length && source instanceof Promise) return '';
      validateAttachments(files);
      const paths: string[] = [];
      for (const file of files) {
        if (disposed) return '';
        if (options.save) paths.push(await options.save(id, file, controller.signal));
        else {
          const data = Array.from(new Uint8Array(await file.arrayBuffer()));
          paths.push(
            await call('terminal_attachment', { id, name: file.name || 'clipboard.png', data })
          );
        }
      }
      return paths.join('');
    });
  const paste = (event: ClipboardEvent) => {
    const attachments = Array.from(event.clipboardData?.files ?? []);
    if (!attachments.length)
      for (const item of Array.from(event.clipboardData?.items ?? [])) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) attachments.push(file);
        }
      }
    if (!attachments.length) {
      if (!linuxWebview() || !navigator.clipboard?.read) return;
      if (!event.clipboardData || event.clipboardData.getData('text/plain')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // Start reading inside the paste gesture, before earlier uploads finish.
      const images = readClipboardImages();
      // The queue reports failures; this only covers a pane closed before its turn.
      images.catch(() => {});
      files(images);
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    files(attachments);
  };
  const dragOver = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    target.dataset.attachmentDrop = 'true';
  };
  const leave = (event: DragEvent) => {
    if (!(event.relatedTarget instanceof Node) || !target.contains(event.relatedTarget))
      delete target.dataset.attachmentDrop;
  };
  const drop = (event: DragEvent) => {
    const attachments = Array.from(event.dataTransfer?.files ?? []);
    if (!attachments.length) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    delete target.dataset.attachmentDrop;
    files(attachments);
  };
  target.addEventListener('paste', paste, true);
  target.addEventListener('dragover', dragOver);
  target.addEventListener('dragleave', leave);
  target.addEventListener('drop', drop, true);
  const unlisten =
    native && options.nativePaths !== false
      ? getCurrentWebview().onDragDropEvent(event => {
          if (disposed) return;
          delete target.dataset.attachmentDrop;
          const data = event.payload;
          if (data.type === 'leave') return;
          const hit = document.elementFromPoint(
            data.position.x / window.devicePixelRatio,
            data.position.y / window.devicePixelRatio
          );
          if (!hit || !target.contains(hit)) return;
          if (data.type === 'drop') {
            enqueue(id => call('terminal_path_input', { id, paths: data.paths }));
          } else target.dataset.attachmentDrop = 'true';
        })
      : Promise.resolve(() => {});
  void unlisten.catch(error => {
    if (!disposed) options.onError(error);
  });
  return () => {
    disposed = true;
    controller.abort();
    delete target.dataset.attachmentDrop;
    delete target.dataset.attachmentBusy;
    target.removeEventListener('paste', paste, true);
    target.removeEventListener('dragover', dragOver);
    target.removeEventListener('dragleave', leave);
    target.removeEventListener('drop', drop, true);
    void unlisten.then(dispose => dispose()).catch(() => {});
  };
};
