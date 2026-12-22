// ---------------------------------------------------------------------------
// Flutterfield — live friend duel transport (WebRTC via PeerJS cloud signaling)
// ---------------------------------------------------------------------------
// Optional live mode only: two browsers connect directly with WebRTC data
// channels. PeerJS's public broker is used solely to exchange connection info;
// battle moves travel peer-to-peer. The rest of the game stays offline-capable.
import { Peer } from 'peerjs';

export const LIVE_ROOM_PREFIX = 'fl-live-v1-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const LIVE_CODE_LENGTH = 6;

export function normalizeLiveCode(raw) {
  const text = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return text.length === LIVE_CODE_LENGTH ? text : '';
}

function randomCode() {
  const bytes = new Uint8Array(LIVE_CODE_LENGTH);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  let code = '';
  for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return code;
}

export class LiveTransport {
  constructor(callbacks = {}) {
    this.onCode = callbacks.onCode || null;
    this.onStatus = callbacks.onStatus || null;
    this.onOpen = callbacks.onOpen || null;
    this.onData = callbacks.onData || null;
    this.onClose = callbacks.onClose || null;
    this.onError = callbacks.onError || null;
    this.peer = null;
    this.conn = null;
    this.role = null;
    this.code = '';
    this.destroyed = false;
    this.connected = false;
  }

  _dropPeer() {
    const peer = this.peer;
    const conn = this.conn;
    this.peer = null;
    this.conn = null;
    this.connected = false;
    try { conn?.close(); } catch (err) { /* ignore */ }
    try { peer?.destroy(); } catch (err) { /* ignore */ }
  }

  /** Host: create a short room code and wait for one friend to connect. */
  host(attempt = 0) {
    if (this.destroyed) return;
    this.role = 'host';
    this._dropPeer();
    const code = randomCode();
    this.code = code;
    this.onCode?.(code);
    this.onStatus?.('Opening live room…');
    const peer = new Peer(`${LIVE_ROOM_PREFIX}${code}`, { debug: 0 });
    this.peer = peer;
    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.onStatus?.(`Room ${code} is open — waiting for your friend to join…`);
    });
    peer.on('connection', (conn) => {
      if (this.destroyed || this.peer !== peer) { try { conn.close(); } catch (err) { /* ignore */ } return; }
      if (this.conn) { try { conn.close(); } catch (err) { /* ignore */ } return; }
      this._bind(conn);
    });
    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      if (err?.type === 'unavailable-id' && attempt < 6) {
        this.host(attempt + 1);
        return;
      }
      this.onError?.(err);
    });
  }

  /** Guest: connect to a friend's room code. */
  join(rawCode) {
    if (this.destroyed) return false;
    const code = normalizeLiveCode(rawCode);
    if (!code) {
      this.onError?.({ type: 'invalid-code' });
      return false;
    }
    this.role = 'guest';
    this.code = code;
    this._dropPeer();
    this.onStatus?.(`Connecting to room ${code}…`);
    const peer = new Peer(undefined, { debug: 0 });
    this.peer = peer;
    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      const conn = peer.connect(`${LIVE_ROOM_PREFIX}${code}`, { reliable: true });
      this._bind(conn);
    });
    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      if (err?.type === 'peer-unavailable') this.onError?.({ type: 'not-found' });
      else this.onError?.(err);
    });
    return true;
  }

  _bind(conn) {
    this.conn = conn;
    conn.on('open', () => {
      if (this.destroyed || this.conn !== conn) return;
      this.connected = true;
      this.onStatus?.('Connected! Syncing your critters…');
      this.onOpen?.();
    });
    conn.on('data', (data) => {
      if (this.destroyed || this.conn !== conn) return;
      this.onData?.(data);
    });
    conn.on('close', () => {
      if (this.destroyed || this.conn !== conn) return;
      this.conn = null;
      this.connected = false;
      this.onClose?.();
    });
    conn.on('error', (err) => {
      if (this.destroyed || this.conn !== conn) return;
      this.onError?.(err);
    });
  }

  send(data) {
    if (this.destroyed || !this.conn?.open) return false;
    try {
      this.conn.send(data);
      return true;
    } catch (err) {
      return false;
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.onCode = null;
    this.onStatus = null;
    this.onOpen = null;
    this.onData = null;
    this.onClose = null;
    this.onError = null;
    this._dropPeer();
  }
}
