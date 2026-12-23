import { sessionCall } from '../../../platform/desktop/sessions';

const CHUNK_BYTES = 32 * 1024;

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

export const uploadSessionAttachment = async (
  connection: string,
  id: string,
  client: string,
  file: File,
  signal: AbortSignal
): Promise<string> => {
  if (signal.aborted) throw new Error('Attachment upload was canceled.');
  const upload = await sessionCall(connection, 'pane.attachment.begin', {
    id,
    client,
    name: file.name || 'clipboard.png',
    size: file.size,
  });
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let path: string | null = null;
    for (
      let offset = 0;
      offset < bytes.length || (offset === 0 && !bytes.length);
      offset += CHUNK_BYTES
    ) {
      if (signal.aborted) throw new Error('Attachment upload was canceled.');
      const end = Math.min(offset + CHUNK_BYTES, bytes.length);
      path = await sessionCall(connection, 'pane.attachment.chunk', {
        id,
        client,
        upload,
        data: base64(bytes.subarray(offset, end)),
        done: end === bytes.length,
      });
    }
    if (!path) throw new Error('Attachment upload did not return a file path.');
    return path;
  } catch (error) {
    await sessionCall(connection, 'pane.attachment.cancel', { id, client, upload }).catch(() => {});
    throw error;
  }
};
