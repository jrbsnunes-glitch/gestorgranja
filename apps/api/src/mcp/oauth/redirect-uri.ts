/** Comparação exata com a lista. O loopback do Claude Code só entra se estiver ligado. */
export function redirectAllowed(uri: string, allowed: string[], allowLoopback = false): boolean {
  if (allowed.includes(uri)) return true;
  if (!allowLoopback) return false;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:') return false;
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return false;
  if (url.pathname !== '/callback') return false;
  if (url.username || url.password || url.search || url.hash) return false;
  return true;
}

/** O state volta no redirect exatamente como chegou. */
/** RFC 9207: o parâmetro iss identifica o emissor na resposta de autorização. */
export function withAuthResult(redirectUri: string, code: string, state: string, issuer: string): string {
  const back = new URL(redirectUri);
  back.searchParams.set('code', code);
  back.searchParams.set('state', state);
  back.searchParams.set('iss', issuer);
  return back.toString();
}

export function redirectHost(uri: string): string {
  try {
    return new URL(uri).host;
  } catch {
    return '';
  }
}
