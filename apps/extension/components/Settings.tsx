import { SERVER_URL } from '../lib/api';
export function Settings({ enabled }: { enabled: boolean }) {
  return <section><h2>Settings</h2><p>Local server: {SERVER_URL}</p><p>{enabled ? 'Authorized media integration enabled.' : 'Media integration disabled until backend processing is ready.'}</p><p>Credentials are temporary. No microphone or continuous video recording.</p></section>;
}
