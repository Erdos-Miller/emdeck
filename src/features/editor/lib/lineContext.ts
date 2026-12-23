import type { EditorView, KeyBinding } from '@codemirror/view';
import type { BlameContext } from '../../../shared/contracts/gitBlame';

export const lineContext = (
  view: EditorView,
  path: string,
  line: number,
  position: { x: number; y: number }
): BlameContext => ({
  path,
  line,
  content: view.state.sliceDoc(),
  ...position,
  restoreFocus: () => {
    if (view.dom.isConnected && view.dom.getClientRects().length) view.focus();
  },
});

export const lineContextKeys = (
  open: (view: EditorView, line: number, x: number, y: number) => boolean
): KeyBinding[] => {
  const run = (view: EditorView) => {
    const cursor = view.state.selection.main.head;
    const line = view.state.doc.lineAt(cursor);
    const bounds = view.coordsAtPos(cursor) ?? view.dom.getBoundingClientRect();
    return open(view, line.number, bounds.left, bounds.bottom);
  };
  return [
    { key: 'Shift-F10', run },
    { key: 'ContextMenu', run },
  ];
};
