// ---------------------------------------------------------------------------
// Flutterfield — live friend duel + meadow visit transport (WebRTC via PeerJS)
// ---------------------------------------------------------------------------
// Optional live modes only: two browsers connect directly with WebRTC data
// channels. PeerJS's public broker is used solely to exchange connection info;
// battle moves and meadow presence travel peer-to-peer. The rest of the game
// stays offline-capable.
import { Peer } from 'peerjs';

export const LIVE_ROOM_PREFIX = 'fl-live-v1-';
export const COOP_ROOM_PREFIX = 'fl-coop-v1-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const LIVE_CODE_LENGTH = 6;
const PEER_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    // PeerJS's own public TURN relays are the most reliable cross-network
    // fallback for restrictive/symmetric NATs where STUN alone fails.
    {
      urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'],
      username: 'peerjs',
      credential: 'peerjsp',
    },
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
    { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
    { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
  ],
  sdpSemantics: 'unified-plan',
};
const HOST_OPEN_TIMEOUT_MS = 16000;
const JOIN_TIMEOUT_MS = 22000;
const MAX_SIGNAL_RETRIES = 3;
const RETRY_DELAY_MS = 700;
const RETRYABLE_TYPES = new Set(['network', 'server-error', 'socket-error', 'socket-closed', 'webrtc']);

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
    this.prefix = callbacks.prefix || LIVE_ROOM_PREFIX;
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
    this.timer = null;
    this.retryTimer = null;
  }

  _clearTimer() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }

  _clearRetry() {
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
  }

  _armTimeout(ms, onTimeout) {
    this._clearTimer();
    this.timer = setTimeout(() => {
      if (this.destroyed || this.connected) return;
      onTimeout?.();
    }, ms);
  }

  _dropPeer() {
    this._clearTimer();
    const peer = this.peer;
    const conn = this.conn;
    this.peer = null;
    this.conn = null;
    this.connected = false;
    try { conn?.close(); } catch (err) { /* ignore */ }
    try { peer?.destroy(); } catch (err) { /* ignore */ }
  }

  _scheduleSignalRetry(opts, err) {
    if (this.destroyed || this.connected) return;
    const next = (opts.retry || 0) + 1;
    if (next > MAX_SIGNAL_RETRIES) {
      this._clearTimer();
      this.onError?.(err);
      return;
    }
    const keepCode = opts.role === 'host' ? (opts.preserveCode || this.code || '') : '';
    this._dropPeer();
    this.onStatus?.(
      opts.role === 'host'
        ? `Room service hiccup — retrying your meadow (${next}/${MAX_SIGNAL_RETRIES})…`
        : `Connection hiccup — retrying (${next}/${MAX_SIGNAL_RETRIES})…`,
    );
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.destroyed || this.connected) return;
      if (opts.role === 'host') this.host(opts.idAttempt || 0, next, keepCode);
      else this._joinAttempt(opts.rawCode, next);
    }, RETRY_DELAY_MS * next);
  }

  /** Host: create a short room code and wait for one friend to connect. */
  host(attempt = 0, retry = 0, preserveCode = '') {
    if (this.destroyed) return;
    this.role = 'host';
    this._clearRetry();
    this._dropPeer();
    const code = preserveCode || randomCode();
    this.code = preserveCode || '';
    this.onStatus?.(retry > 0 ? 'Reconnecting your room…' : 'Opening live room…');
    const peer = new Peer(`${this.prefix}${code}`, { debug: 0, config: PEER_CONFIG });
    this.peer = peer;
    const fail = (err) => {
      if (this.destroyed || this.peer !== peer || this.connected) return;
      if (err?.type === 'unavailable-id' && attempt < 6) {
        this.code = '';
        this.host(attempt + 1, retry);
        return;
      }
      const canRetry = err?.type === 'timeout'
        ? retry < 1
        : RETRYABLE_TYPES.has(err?.type || '');
      if (canRetry && retry < MAX_SIGNAL_RETRIES) {
        this._scheduleSignalRetry({ role: 'host', idAttempt: attempt, retry, preserveCode: code }, err);
        return;
      }
      this._clearTimer();
      this.onError?.(err || { type: 'timeout' });
    };
    this._armTimeout(HOST_OPEN_TIMEOUT_MS, () => fail({ type: 'timeout' }));
    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      this._clearTimer();
      this.code = code;
      this.onCode?.(code);
      this.onStatus?.(`Room ${code} is ready — waiting for your friend to join…`);
    });
    peer.on('connection', (conn) => {
      if (this.destroyed || this.peer !== peer) { try { conn.close(); } catch (err) { /* ignore */ } return; }
      if (this.conn) { try { conn.close(); } catch (err) { /* ignore */ } return; }
      this._bind(conn);
    });
    peer.on('error', fail);
    peer.on('disconnected', () => {
      if (this.destroyed || this.peer !== peer || this.connected) return;
      fail({ type: 'network' });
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
    return this._joinAttempt(code, 0);
  }

  _joinAttempt(code, retry) {
    if (this.destroyed) return false;
    this.role = 'guest';
    this.code = code;
    this._clearRetry();
    this._dropPeer();
    this.onStatus?.(retry > 0 ? `Reconnecting to room ${code} (${retry}/${MAX_SIGNAL_RETRIES})…` : `Connecting to room ${code}…`);
    const peer = new Peer(undefined, { debug: 0, config: PEER_CONFIG });
    this.peer = peer;
    const fail = (err) => {
      if (this.destroyed || this.peer !== peer || this.connected) return;
      if (err?.type === 'peer-unavailable') {
        this._clearTimer();
        this.onError?.({ type: 'not-found' });
        return;
      }
      const canRetry = err?.type === 'timeout'
        ? retry < 1
        : RETRYABLE_TYPES.has(err?.type || '');
      if (canRetry && retry < MAX_SIGNAL_RETRIES) {
        this._scheduleSignalRetry({ role: 'guest', rawCode: code, retry }, err);
        return;
      }
      this._clearTimer();
      this.onError?.(err || { type: 'timeout' });
    };
    this._armTimeout(JOIN_TIMEOUT_MS, () => fail({ type: 'timeout' }));
    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      const conn = peer.connect(`${this.prefix}${code}`, { reliable: true });
      this._bind(conn);
    });
    peer.on('error', fail);
    peer.on('disconnected', () => {
      if (this.destroyed || this.peer !== peer || this.connected) return;
      fail({ type: 'network' });
    });
    return true;
  }

  _bind(conn) {
    this.conn = conn;
    conn.on('open', () => {
      if (this.destroyed || this.conn !== conn) return;
      this._clearTimer();
      this._clearRetry();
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
      this._clearTimer();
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
    this._clearTimer();
    this._clearRetry();
    this.onCode = null;
    this.onStatus = null;
    this.onOpen = null;
    this.onData = null;
    this.onClose = null;
    this.onError = null;
    this._dropPeer();
  }
}
