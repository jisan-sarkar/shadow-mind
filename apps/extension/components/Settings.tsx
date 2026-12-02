import { SERVER_URL } from '../lib/api';
export function Settings({ enabled }: { enabled: boolean }) {
  return (
    <details>
      <summary>Connection details</summary>
      <p>Local server: {SERVER_URL}</p>
      <p>
        {enabled ? 'Authorized media integration enabled.' : 'Media is disabled for this build.'}
      </p>
      <p>Credentials are temporary. No microphone or continuous video recording.</p>
    </details>
  );
}
