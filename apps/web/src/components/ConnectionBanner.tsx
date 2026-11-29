export function ConnectionBanner({
  phase,
  syncing,
  notice,
}: {
  phase: string;
  syncing: boolean;
  notice: string;
}) {
  const text =
    notice ||
    (syncing ? 'Synchronizing session…' : phase === 'connecting' ? 'Authenticating…' : '');
  return (
    <div className={text ? 'banner' : 'sr-only'} role="status" aria-live="polite">
      {text}
    </div>
  );
}
