import type { Request } from 'express';

function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/** IP do cliente. O cabeçalho do proxy só vale quando a conexão veio do próprio servidor. */
export function clientIp(req: Request): string {
  const peer = req.socket?.remoteAddress;
  if (isLoopback(peer)) {
    const real = req.header('x-real-ip')?.trim();
    if (real) return real;
  }
  return (req.ip || peer || 'desconhecido').replace(/^::ffff:/, '');
}
