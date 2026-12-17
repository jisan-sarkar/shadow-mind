import { useContext } from 'react';
import { SessionContext } from './SessionProvider';

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('Missing SessionProvider');
  return session;
}
