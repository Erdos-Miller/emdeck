import { useEffect, useState } from 'react';
import type { ComponentProps } from 'react';
import DocumentView from '../../features/editor/components/DocumentView';
import LineBlame from '../../features/git/components/LineBlame';
import { api } from '../../platform/desktop/api';
import type { BlameContext, BlamePort } from '../../shared/contracts/gitBlame';

export default function BlameDocument({
  active,
  ...props
}: ComponentProps<typeof DocumentView> & { active: boolean }) {
  const [target, setTarget] = useState<{ id: number; context: BlameContext } | null>(null);
  const context = target?.context;
  const valid =
    active && context?.path === props.file.path && context.content === props.file.content;
  // A result belongs to one buffer snapshot, even if an old tab or draft is restored later.
  useEffect(() => {
    if (context && !valid) setTarget(null);
  }, [context, valid]);
  const read: BlamePort['read'] = request => api.blame(props.root, request);
  const handleBlame = (context: BlameContext) =>
    setTarget(previous => ({ id: (previous?.id ?? 0) + 1, context }));
  const handleClose = (restoreFocus: boolean) => {
    if (restoreFocus) context?.restoreFocus();
    setTarget(null);
  };
  return (
    <>
      <DocumentView {...props} onBlame={handleBlame} />
      {target && valid && (
        <LineBlame key={target.id} context={target.context} read={read} onClose={handleClose} />
      )}
    </>
  );
}
