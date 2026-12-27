import { listAntigravitySessions } from './antigravitySessions';
import { listClaudeSessions } from './claudeSessions';
import type { NativeProvider } from './nativeLogins';

/** True while any Manager process runs a turn with this provider's login. */
export function isProviderBusy(provider: NativeProvider): boolean {
  return (provider === 'claude' ? listClaudeSessions() : listAntigravitySessions()).some(session => session.status === 'running');
}
