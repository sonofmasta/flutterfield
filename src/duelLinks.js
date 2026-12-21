// ---------------------------------------------------------------------------
// Flutterfield — shareable Friend Duel challenge links
// ---------------------------------------------------------------------------
// A challenge is a keeper's name plus one critter (species, level, variance,
// seed), encoded as compact base64url JSON in a URL hash (#duel=...). It needs
// no server: anyone around the world can open the link and battle an AI copy.
import { SPECIES } from './data.js';

export const DUEL_LINK_VERSION = 1;
export const DUEL_NAME_MAX = 24;
const DUEL_LEVEL_MAX = 9999;

export function cleanDuelName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, DUEL_NAME_MAX);
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(code) {
  const cleaned = String(code).replace(/-/g, '+').replace(/_/g, '/');
  const padded = cleaned + '='.repeat((4 - (cleaned.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Extract a raw challenge code from a pasted link, hash or code. */
export function extractDuelCode(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const match = text.match(/[#?&]duel=([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  return /^[A-Za-z0-9_-]+$/.test(text) ? text : '';
}

/** Encode one owned critter (from the player's dock) into a challenge code. */
export function encodeDuelChallenge(name, critter) {
  if (!critter) return null;
  const speciesIndex = SPECIES.findIndex((sp) => sp.id === critter.speciesId);
  if (speciesIndex < 0) return null;
  const level = Math.max(1, Math.min(DUEL_LEVEL_MAX, Math.round(Number(critter.level) || 1)));
  const varianceRaw = Number.isFinite(critter.variance) ? critter.variance : 1;
  const variance = Math.max(0.5, Math.min(1.5, varianceRaw));
  const seed = Math.max(1, Math.round(Math.abs(Number(critter.seed) || 1)) % 100000000);
  const payload = {
    v: DUEL_LINK_VERSION,
    n: cleanDuelName(name) || 'A keeper',
    c: [speciesIndex, level, Math.round(variance * 1000), seed],
  };
  return toBase64Url(JSON.stringify(payload));
}

/** Decode a challenge code/link into { name, critter } or null if invalid. */
export function decodeDuelChallenge(raw) {
  try {
    const code = extractDuelCode(raw);
    if (!code) return null;
    const data = JSON.parse(fromBase64Url(code));
    if (!data || data.v !== DUEL_LINK_VERSION || !Array.isArray(data.c) || data.c.length !== 4) return null;
    const [speciesIndex, level, varianceMilli, seed] = data.c.map(Number);
    if (!Number.isInteger(speciesIndex) || speciesIndex < 0 || speciesIndex >= SPECIES.length) return null;
    if (!Number.isFinite(level) || level < 1 || level > DUEL_LEVEL_MAX) return null;
    if (!Number.isFinite(varianceMilli)) return null;
    const sp = SPECIES[speciesIndex];
    return {
      name: cleanDuelName(data.n) || 'A keeper',
      critter: {
        speciesId: sp.id,
        rarity: sp.rarity,
        level: Math.round(level),
        variance: Math.max(0.5, Math.min(1.5, Math.round(varianceMilli) / 1000)),
        seed: Number.isFinite(seed) ? Math.max(1, Math.round(Math.abs(seed))) : 12345,
      },
    };
  } catch (err) {
    return null;
  }
}

/** Full shareable URL for a challenge code (uses the current page path). */
export function buildDuelLink(code) {
  if (!code) return '';
  if (typeof location === 'undefined') return `#duel=${code}`;
  return `${location.origin}${location.pathname}#duel=${code}`;
}
