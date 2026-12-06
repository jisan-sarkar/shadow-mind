import { LIMITS } from '@shadow-mind/shared';
import type { Role, ServerEvent } from '@shadow-mind/shared';
import type { WebSocket } from 'ws';
import type { AuthenticatedSession } from '../sessions/session.service.js';

export const CONNECTION_LIMITS = {
  maxConnections: 256,
  maxPerIp: 16,
  maxMessagesPerSecond: 30,
  maxBytesPerSecond: 2 * LIMITS.maxWireBytes,
  maxBufferedBytes: 2 * LIMITS.maxWireBytes,
  maxRememberedRequests: 256,
} as const;

export type Peer = {
  socket: WebSocket;
  ip: string;
  openedAt: number;
  lastPingAt: number;
  windowStartedAt: number;
  messages: number;
  bytes: number;
  identity: AuthenticatedSession | null;
  digest: string | null;
  closing: boolean;
  watchesPairing: boolean;
};

export class Connections {
  readonly peers = new Set<Peer>();

  canOpen(ip: string): boolean {
    if (this.peers.size >= CONNECTION_LIMITS.maxConnections) return false;
    let count = 0;
    for (const peer of this.peers) if (peer.ip === ip) count++;
    return count < CONNECTION_LIMITS.maxPerIp;
  }

  open(socket: WebSocket, ip: string, now: number): Peer {
    const peer: Peer = {
      socket,
      ip,
      openedAt: now,
      lastPingAt: now,
      windowStartedAt: now,
      messages: 0,
      bytes: 0,
      identity: null,
      digest: null,
      closing: false,
      watchesPairing: false,
    };
    this.peers.add(peer);
    return peer;
  }

  role(sessionId: string, role: Role): Peer | undefined {
    return [...this.peers].find(
      (peer) =>
        !peer.closing &&
        peer.identity?.sessionId === sessionId &&
        peer.identity.role === role &&
        !peer.identity.invited,
    );
  }

  forSession(sessionId: string): Peer[] {
    return [...this.peers].filter(
      (peer) => !peer.closing && peer.identity?.sessionId === sessionId,
    );
  }

  take(peer: Peer, bytes: number, now: number): boolean {
    if (now - peer.windowStartedAt >= 1000) {
      peer.windowStartedAt = now;
      peer.messages = 0;
      peer.bytes = 0;
    }
    peer.messages++;
    peer.bytes += bytes;
    return (
      peer.messages <= CONNECTION_LIMITS.maxMessagesPerSecond &&
      peer.bytes <= CONNECTION_LIMITS.maxBytesPerSecond
    );
  }
}

// No application send queue: disconnect slow consumers; recover via snapshot.
export function sendEvent(peer: Peer, event: ServerEvent): boolean {
  if (peer.closing || peer.socket.readyState !== peer.socket.OPEN) return false;
  const raw = JSON.stringify(event);
  const bytes = Buffer.byteLength(raw, 'utf8');
  if (
    bytes > LIMITS.maxWireBytes ||
    peer.socket.bufferedAmount + bytes > CONNECTION_LIMITS.maxBufferedBytes
  ) {
    return false;
  }
  try {
    peer.socket.send(raw, (error) => {
      if (error) peer.socket.terminate();
    });
    return true;
  } catch {
    return false;
  }
}
