// ---------------------------------------------------------------------------
// Flutterfield — shareable Friend Trade codes/links
// ---------------------------------------------------------------------------
// Trades are stateless two-step exchanges that work from GitHub Pages:
//   offer  : keeper A's name + critter A, sent to B
//   return : B's name, recipient A's name, critter B + a reference to critter A
// B accepts the offer (gives B, receives A) and gets a return code. A opens
// that return code (gives A, receives B) to complete the swap.
import { SPECIES } from './data.js';
import { cleanDuelName } from './duelLinks.js';

export const TRADE_LINK_VERSION = 1;

function clampInt(value, lo, hi, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

function sanitizeLevel(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function sanitizeXp(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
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

export function extractTradeCode(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const match = text.match(/[#?&]trade=([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  return /^[A-Za-z0-9_-]+$/.test(text) ? text : '';
}

function packCritter(critter) {
  if (!critter) return null;
  const speciesIndex = SPECIES.findIndex((sp) => sp.id === critter.speciesId);
  if (speciesIndex < 0) return null;
  const level = sanitizeLevel(critter.level);
  const variance = Number.isFinite(critter.variance)
    ? Math.max(0.5, Math.min(1.5, critter.variance))
    : 1;
  const seed = Math.max(1, Math.round(Math.abs(Number(critter.seed) || 1)) % 100000000);
  const xp = sanitizeXp(critter.xp);
  const bond = clampInt(critter.bond, 0, 100, 5);
  const energy = clampInt(critter.energy, 0, 100, 85);
  return [speciesIndex, level, Math.round(variance * 1000), seed, xp, bond, energy];
}

function unpackCritter(parts) {
  if (!Array.isArray(parts) || parts.length < 4) return null;
  const [speciesIndex, level, varianceMilli, seed, xp = 0, bond = 5, energy = 85] = parts.map(Number);
  if (!Number.isInteger(speciesIndex) || speciesIndex < 0 || speciesIndex >= SPECIES.length) return null;
  if (!Number.isFinite(level) || level < 1) return null;
  if (!Number.isFinite(varianceMilli) || !Number.isFinite(seed)) return null;
  const sp = SPECIES[speciesIndex];
  return {
    speciesId: sp.id,
    rarity: sp.rarity,
    level: Math.round(level),
    variance: Math.max(0.5, Math.min(1.5, Math.round(varianceMilli) / 1000)),
    seed: Math.max(1, Math.round(Math.abs(seed))),
    xp: sanitizeXp(xp),
    bond: clampInt(bond, 0, 100, 5),
    energy: clampInt(energy, 0,100, 85),
  };
}

/** Encode an offer from keeper `name` of one owned critter. */
export function encodeTradeOffer(name, critter) {
  const packed = packCritter(critter);
  if (!packed) return null;
  return toBase64Url(JSON.stringify({
    v: TRADE_LINK_VERSION, t: 'offer', n: cleanDuelName(name) || 'A keeper', c: packed,
  }));
}

/** Encode B's return critter back to A, referencing A's offered critter. */
export function encodeTradeReturn(name, critter, toName, offeredCritter) {
  const packed = packCritter(critter);
  const offered = packCritter(offeredCritter);
  if (!packed || !offered) return null;
  return toBase64Url(JSON.stringify({
    v: TRADE_LINK_VERSION, t: 'return', n: cleanDuelName(name) || 'A keeper',
    to: cleanDuelName(toName) || 'A keeper', c: packed, r: offered.slice(0, 4),
  }));
}

/** Decode a trade code/link. Returns { kind:'offer'|'return', ... } or null. */
export function decodeTradeCode(raw) {
  try {
    const code = extractTradeCode(raw);
    if (!code) return null;
    const data = JSON.parse(fromBase64Url(code));
    if (!data || data.v !== TRADE_LINK_VERSION) return null;
    if (data.t === 'offer') {
      const critter = unpackCritter(data.c);
      if (!critter) return null;
      return { kind: 'offer', name: cleanDuelName(data.n) || 'A keeper', critter };
    }
    if (data.t === 'return') {
      const critter = unpackCritter(data.c);
      if (!critter) return null;
      if (!Array.isArray(data.r) || data.r.length < 4) return null;
      const [speciesIndex, level, varianceMilli, seed] = data.r.map(Number);
      if (!Number.isInteger(speciesIndex) || speciesIndex < 0 || speciesIndex >= SPECIES.length) return null;
      if (!Number.isFinite(level) || level < 1) return null;
      if (!Number.isFinite(varianceMilli) || !Number.isFinite(seed)) return null;
      const sp = SPECIES[speciesIndex];
      return {
        kind: 'return',
        name: cleanDuelName(data.n) || 'A keeper',
        to: cleanDuelName(data.to) || 'A keeper',
        critter,
        ref: {
          speciesId: sp.id, rarity: sp.rarity, level: Math.round(level),
          variance: Math.max(0.5, Math.min(1.5, Math.round(varianceMilli) / 1000)),
          seed: Math.max(1, Math.round(Math.abs(seed))),
        },
      };
    }
    return null;
  } catch (err) {
    return null;
  }
}

export function buildTradeLink(code) {
  if (!code) return '';
  if (typeof location === 'undefined') return `#trade=${code}`;
  return `${location.origin}${location.pathname}#trade=${code}`;
}

/** Keeper names are case/whitespace insensitive, matching named saves. */
export function sameTradeKeeper(a, b) {
  const na = cleanDuelName(a).toLowerCase();
  const nb = cleanDuelName(b).toLowerCase();
  return Boolean(na) && na === nb;
}

/** Does an owned critter correspond to the critter referenced in a return code? */
export function tradeCritterMatches(owned, ref) {
  if (!owned || !ref) return false;
  if (owned.speciesId !== ref.speciesId) return false;
  if (Math.round(Number(owned.seed)) !== Math.round(Number(ref.seed))) return false;
  return Math.abs((Number(owned.variance) || 1) - (Number(ref.variance) || 1)) < 0.0015;
}
