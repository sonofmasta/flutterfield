// ---------------------------------------------------------------------------
// Flutterfield — persistent game state
// ---------------------------------------------------------------------------
import {
  SPECIES_BY_ID, RARITIES, STARTER_SPECIES_IDS, STARTER_LEVEL, getStats, createCaught, xpNeeded, clamp, uid, rand, randInt,
  wildLevelRange,
} from './data.js';
import {
  MAX_CRITTER_LEVEL, clampDimension, dimensionForLevel,
} from './dimensions.js';

const SAVE_KEY = 'flutterfield-save-v1';
const PROFILE_PREFIX = 'flutterfield-save-v2:';
const LAST_NAME_KEY = 'flutterfield-last-name-v1';
export const PLAYER_NAME_MAX = 24;
export const COLLECTION_MAX = 100;
export const DOCK_MAX = 5;
export const FEED_COST = 5;
export const FEED_ENERGY = 30;
export const FEED_XP = 16;
export const FEED_BOND = 5;
export const GOLDEN_NECTAR_XP = 60;
export const GOLDEN_NECTAR_DIMENSION_RATE = 1.012;
export const GOLDEN_NECTAR_BOND = 2;
export const GOLDEN_NECTAR_START = 1;
export const BAIT_START = 3;
export const BAIT_MAX = 99;
export const BAIT_SNAIL_GIFT = 1;
export const BATTLE_ENERGY = 15;

// Caterpillar nursery
export const FEEDS_TO_PUPATE = 3;
export const CHRYSALIS_MS = 45000;
export const FEED_LEAVES_COST = 2;
export const LEAVES_START = 24;
export const LEAVES_CAP = 36;
export const LEAVES_REGEN_MS = 8000;
export const FOUND_CHRYSALIS_MIN_MS = 15000;
export const FOUND_CHRYSALIS_MAX_MS = 25000;
export const GRAPHICS_MODES = ['auto', 'high', 'balanced', 'low'];

export const bus = new EventTarget();
export function emit(type, detail = {}) {
  bus.dispatchEvent(new CustomEvent(type, { detail }));
}

function defaults() {
  return {
    nectar: 30,
    goldenNectar: GOLDEN_NECTAR_START,
    bait: BAIT_START,
    collection: [],
    dock: [],
    companionId: null,
    dex: {},
    sound: true,
    nursery: [],
    leaves: LEAVES_START,
    lastLeafAt: Date.now(),
    graphicsMode: 'auto',
    starterClaimed: false,
    starterSpeciesId: null,
    dimension: 1,
    unlockedDimension: 1,
    tradeReturns: [],
    stats: {
      caught: 0, battlesWon: 0, battlesLost: 0, fed: 0, steps: 0,
      raised: 0, caterpillars: 0, nurseryFeeds: 0,
      released: 0, foundChrysalises: 0, friendsGreeted: 0,
      goldenNectarFed: 0, goldenNectarGifted: 0, baitUsed: 0, baitGifted: 0,
      traded: 0,
    },
  };
}

export let state = defaults();
export let playerName = '';
let pendingLegacy = null;

/** Trim and tidy a keeper name for display and storage. */
export function cleanPlayerName(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, PLAYER_NAME_MAX);
}
/** Case-insensitive key used to recognise a returning keeper's save. */
export function normalizePlayerName(raw) {
  return cleanPlayerName(raw).normalize('NFKC').toLowerCase();
}
function profileKey(name) {
  const norm = normalizePlayerName(name);
  return norm ? `${PROFILE_PREFIX}${encodeURIComponent(norm)}` : null;
}

/** Levels have no cap; keep only finite whole numbers from saves/trades. */
function sanitizeCritterLevel(value, fallback = 1) {
  const level = Math.round(Number(value));
  return Number.isFinite(level) && level >= 1 ? level : fallback;
}

function sanitize(raw) {
  const base = defaults();
  if (!raw || typeof raw !== 'object') return base;
  base.nectar = clamp(Number.isFinite(raw.nectar) ? Math.round(raw.nectar) : 30, 0, 99999);
  base.goldenNectar = clamp(
    Number.isFinite(raw.goldenNectar) ? Math.round(raw.goldenNectar) : GOLDEN_NECTAR_START,
    0, 9999,
  );
  base.bait = clamp(Number.isFinite(raw.bait) ? Math.round(raw.bait) : BAIT_START, 0, BAIT_MAX);
  base.sound = raw.sound !== false;
  base.stats = { ...base.stats, ...(raw.stats || {}) };
  base.leaves = clamp(Number.isFinite(raw.leaves) ? Math.round(raw.leaves) : LEAVES_START, 0, LEAVES_CAP);
  base.lastLeafAt = Number.isFinite(raw.lastLeafAt) ? raw.lastLeafAt : Date.now();
  base.graphicsMode = GRAPHICS_MODES.includes(raw.graphicsMode) ? raw.graphicsMode : 'auto';
  const nurseryIds = new Set();
  for (const n of Array.isArray(raw.nursery) ? raw.nursery : []) {
    if (!n || !SPECIES_BY_ID[n.speciesId] || nurseryIds.has(n.id)) continue;
    const id = String(n.id);
    nurseryIds.add(id);
    const feeds = clamp(Math.round(n.feeds) || 0, 0, FEEDS_TO_PUPATE);
    const stage = n.stage === 'chrysalis' ? 'chrysalis' : 'caterpillar';
    base.nursery.push({
      id,
      speciesId: n.speciesId,
      seed: Number.isFinite(n.seed) ? n.seed : randInt(1, 9999999),
      feeds,
      stage,
      readyAt: stage === 'chrysalis' ? (Number.isFinite(n.readyAt) ? n.readyAt : Date.now() + CHRYSALIS_MS) : 0,
      addedAt: n.addedAt || Date.now(),
      found: Boolean(n.found),
      dimension: clampDimension(n.dimension ?? 1),
    });
  }
  // Unclaimed return codes from trades this keeper accepted: these hold the
  // critter they gave until the friend opens the return link, so never lose them.
  base.tradeReturns = [];
  const seenReturnCodes = new Set();
  for (const r of Array.isArray(raw.tradeReturns) ? raw.tradeReturns : []) {
    if (!r || typeof r.code !== 'string' || !/^[A-Za-z0-9_-]+$/.test(r.code) || seenReturnCodes.has(r.code)) continue;
    if (!SPECIES_BY_ID[r.gaveSpeciesId] || !SPECIES_BY_ID[r.receivedSpeciesId]) continue;
    if (base.tradeReturns.length >= 30) break;
    seenReturnCodes.add(r.code);
    base.tradeReturns.push({
      code: r.code,
      to: String(r.to ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24) || 'A friend',
      gaveSpeciesId: r.gaveSpeciesId,
      gaveLevel: sanitizeCritterLevel(r.gaveLevel),
      receivedSpeciesId: r.receivedSpeciesId,
      receivedLevel: sanitizeCritterLevel(r.receivedLevel),
      at: Number.isFinite(r.at) ? r.at : Date.now(),
    });
  }
  const seenIds = new Set();
  for (const b of Array.isArray(raw.collection) ? raw.collection : []) {
    if (!b || !SPECIES_BY_ID[b.speciesId] || seenIds.has(b.id)) continue;
    seenIds.add(b.id);
    const species = SPECIES_BY_ID[b.speciesId];
    base.collection.push({
      id: String(b.id),
      speciesId: b.speciesId,
      rarity: species.rarity,
      level: sanitizeCritterLevel(b.level),
      xp: Math.max(0, Math.round(b.xp) || 0),
      energy: clamp(Number.isFinite(b.energy) ? Math.round(b.energy) : 85, 0, 100),
      bond: clamp(Number.isFinite(b.bond) ? Math.round(b.bond) : 5, 0, 100),
      variance: Number.isFinite(b.variance) ? b.variance : 1,
      seed: Number.isFinite(b.seed) ? b.seed : Math.floor(Math.random() * 9999999),
      fed: Math.max(0, Math.round(b.fed) || 0),
      caughtAt: b.caughtAt || Date.now(),
    });
  }
  if (base.collection.length > COLLECTION_MAX) base.collection.length = COLLECTION_MAX;
  const ids = new Set(base.collection.map((b) => b.id));
  base.dock = (Array.isArray(raw.dock) ? raw.dock : []).filter((id) => ids.has(id)).slice(0, DOCK_MAX);
  base.dock = [...new Set(base.dock)];
  base.companionId = base.dock.includes(raw.companionId) ? raw.companionId : null;
  if (raw.dex && typeof raw.dex === 'object') {
    for (const [sid, entry] of Object.entries(raw.dex)) {
      if (!SPECIES_BY_ID[sid]) continue;
      base.dex[sid] = {
        caught: Math.max(0, Math.round(entry?.caught) || 0),
        seen: Math.max(0, Math.round(entry?.seen) || 0),
      };
    }
  }
  base.starterClaimed = Boolean(raw.starterClaimed || base.collection.length > 0 || base.nursery.length > 0);
  base.starterSpeciesId = STARTER_SPECIES_IDS.includes(raw.starterSpeciesId) ? raw.starterSpeciesId : null;
  // Dimensions: high-water mark is preserved, and old saves that already own
  // high-level critters unlock the matching dimensions automatically.
  let highestLevel = 0;
  for (const b of base.collection) if (b.level > highestLevel) highestLevel = b.level;
  const derivedUnlocked = dimensionForLevel(highestLevel);
  base.unlockedDimension = Math.max(clampDimension(raw.unlockedDimension ?? 1), derivedUnlocked);
  base.dimension = Math.min(clampDimension(raw.dimension ?? 1), base.unlockedDimension);
  return base;
}

/**
 * Inspect a name without changing the active save: recognises returning
 * keepers (case-insensitive) and tells the title screen whether they still
 * need to pick a starter butterfly.
 */
export function lookupPlayer(rawName) {
  const name = cleanPlayerName(rawName);
  const key = profileKey(name);
  if (!key) return { ok: false, name: '', exists: false, migrated: false, needsStarter: true };
  let raw = null;
  try { raw = localStorage.getItem(key); } catch (err) { /* ignore */ }
  if (raw) {
    let parsed = null;
    try { parsed = sanitize(JSON.parse(raw)); } catch (err) { parsed = defaults(); }
    const needsStarter = !parsed.starterClaimed && parsed.collection.length === 0 && parsed.nursery.length === 0;
    return { ok: true, name, exists: true, migrated: false, needsStarter };
  }
  if (pendingLegacy) {
    let parsed;
    try { parsed = sanitize(pendingLegacy); } catch (err) { parsed = defaults(); }
    const needsStarter = !parsed.starterClaimed && parsed.collection.length === 0 && parsed.nursery.length === 0;
    return { ok: true, name, exists: true, migrated: true, needsStarter };
  }
  return { ok: true, name, exists: false, migrated: false, needsStarter: true };
}

/**
 * Boot: remember the last keeper's name for the title screen, and keep any
 * older single-save game ready to be adopted by the first named keeper.
 */
export function loadLastPlayer() {
  let last = '';
  try { last = cleanPlayerName(localStorage.getItem(LAST_NAME_KEY) || ''); } catch (err) { /* ignore */ }
  try {
    const legacyRaw = localStorage.getItem(SAVE_KEY);
    pendingLegacy = legacyRaw ? JSON.parse(legacyRaw) : null;
  } catch (err) { pendingLegacy = null; }
  state = defaults();
  playerName = '';
  return { name: last };
}

export function saveState() {
  const key = profileKey(playerName);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(state));
    localStorage.setItem(LAST_NAME_KEY, playerName);
  } catch (err) { /* private mode etc. */ }
}

/**
 * Look up a name: returning keepers get their saved meadow back; unfamiliar
 * names begin a fresh meadow without touching anyone else's save.
 */
export function selectPlayer(rawName) {
  const name = cleanPlayerName(rawName);
  const key = profileKey(name);
  if (!key) return { ok: false, reason: 'name' };
  let raw = null;
  try { raw = localStorage.getItem(key); } catch (err) { /* ignore */ }
  if (!raw && pendingLegacy) {
    // First named keeper inherits a pre-names single save.
    const legacy = pendingLegacy;
    pendingLegacy = null;
    state = sanitize(legacy);
    playerName = name;
    try {
      localStorage.setItem(key, JSON.stringify(state));
      localStorage.removeItem(SAVE_KEY);
      localStorage.setItem(LAST_NAME_KEY, name);
    } catch (err) { /* ignore */ }
    emit('companion:changed', { butterfly: getCompanion() });
    emit('state:changed', { reason: 'player', state });
    return { ok: true, exists: true, migrated: true, name, state };
  }
  if (raw) {
    let loaded;
    try { loaded = sanitize(JSON.parse(raw)); } catch (err) { loaded = defaults(); }
    state = loaded;
    playerName = name;
    try { localStorage.setItem(LAST_NAME_KEY, name); } catch (err) { /* ignore */ }
    emit('companion:changed', { butterfly: getCompanion() });
    emit('state:changed', { reason: 'player', state });
    return { ok: true, exists: true, name, state };
  }
  state = defaults();
  playerName = name;
  emit('companion:changed', { butterfly: null });
  emit('state:changed', { reason: 'player-new', state });
  return { ok: true, exists: false, name, state };
}

/** Clear the active name (used when the name field is emptied). */
export function clearPlayer() {
  if (!playerName && state.collection.length === 0 && state.nursery.length === 0 && !state.starterClaimed) return;
  playerName = '';
  state = defaults();
  emit('companion:changed', { butterfly: null });
  emit('state:changed', { reason: 'player-cleared', state });
}

export function notify(reason = 'change') {
  saveState();
  emit('state:changed', { reason, state });
  emit('companion:check');
}

export function resetGame() {
  const key = profileKey(playerName);
  try {
    if (key) localStorage.removeItem(key);
    localStorage.removeItem(SAVE_KEY);
  } catch (err) { /* ignore */ }
  pendingLegacy = null;
  playerName = '';
  const sound = state.sound;
  const graphicsMode = state.graphicsMode;
  state = defaults();
  state.sound = sound;
  state.graphicsMode = graphicsMode;
  emit('companion:changed', { butterfly: null });
  notify('reset');
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------
export function getButterfly(id) {
  return state.collection.find((b) => b.id === id) || null;
}
export function getDock() {
  return state.dock.map((id) => getButterfly(id)).filter(Boolean);
}
export function getReserve() {
  return state.collection.filter((b) => !state.dock.includes(b.id));
}
export function getCompanion() {
  return state.companionId ? getButterfly(state.companionId) : null;
}
export function xpInfo(bf) {
  const need = xpNeeded(bf.level);
  return { xp: bf.xp, need, pct: clamp(Math.round((bf.xp / need) * 100), 0, 100) };
}
export function discoveredCount() {
  return Object.values(state.dex).filter((d) => d.caught > 0).length;
}
export function seenCount() {
  return Object.values(state.dex).filter((d) => d.seen > 0).length;
}

export function markSeen(speciesId) {
  if (!SPECIES_BY_ID[speciesId]) return;
  if (!state.dex[speciesId]) state.dex[speciesId] = { caught: 0, seen: 0 };
  state.dex[speciesId].seen += 1;
  saveState();
  emit('state:changed', { reason: 'seen', state });
}

export function getNurseryItem(id) {
  return state.nursery.find((n) => n.id === id) || null;
}
export function nurseryCounts() {
  const counts = { total: state.nursery.length, caterpillars: 0, chrysalises: 0, ready: 0 };
  const now = Date.now();
  for (const n of state.nursery) {
    if (n.stage === 'chrysalis') { counts.chrysalises += 1; if (n.readyAt <= now) counts.ready += 1; }
    else counts.caterpillars += 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Collection / dock actions
// ---------------------------------------------------------------------------
export function addCaught(wild, opts = {}) {
  // Hard storage cap: adults fill the Aviary / dock only while there's room.
  if (state.collection.length >= COLLECTION_MAX) {
    return { full: true, butterfly: null, inDock: false, isNewSpecies: false };
  }
  const bf = createCaught(wild);
  state.collection.push(bf);
  state.stats.caught += 1;
  if (!state.dex[bf.speciesId]) state.dex[bf.speciesId] = { caught: 0, seen: 0 };
  const isNewSpecies = state.dex[bf.speciesId].caught === 0;
  state.dex[bf.speciesId].caught += 1;
  let inDock = false;
  if (state.dock.length < DOCK_MAX) {
    state.dock.push(bf.id);
    inDock = true;
  }
  if (!opts.silent) notify(opts.reason || 'caught');
  return { butterfly: bf, inDock, isNewSpecies };
}

/** True for a brand-new meadow that has not chosen a starter butterfly yet. */
export function canChooseStarter() {
  return !state.starterClaimed && state.collection.length === 0 && state.nursery.length === 0;
}

/** Grant the chosen rare starter butterfly, ready to feed, set out or duel. */
export function grantStarterButterfly(speciesId) {
  if (!STARTER_SPECIES_IDS.includes(speciesId)) return { ok: false, reason: 'invalid' };
  if (!canChooseStarter()) return { ok: false, reason: 'already' };
  const bf = createCaught({
    speciesId,
    level: STARTER_LEVEL,
    variance: 1.03,
    seed: randInt(1, 9999999),
  });
  bf.energy = 100;
  bf.bond = 10;
  state.collection.push(bf);
  state.dock.push(bf.id);
  state.starterClaimed = true;
  state.starterSpeciesId = speciesId;
  state.stats.caught += 1;
  if (!state.dex[speciesId]) state.dex[speciesId] = { caught: 0, seen: 0 };
  state.dex[speciesId].caught += 1;
  state.dex[speciesId].seen = Math.max(1, state.dex[speciesId].seen);
  notify('starter');
  return { ok: true, butterfly: bf };
}

/** Pick up a wild caterpillar and store it in the nursery. */
export function addWildCaterpillar(critter) {
  const sp = SPECIES_BY_ID[critter.speciesId];
  if (!sp) return null;
  const item = {
    id: uid('n'),
    speciesId: sp.id,
    seed: Number.isFinite(critter.seed) ? critter.seed : randInt(1, 9999999),
    feeds: 0,
    stage: 'caterpillar',
    readyAt: 0,
    addedAt: Date.now(),
    found: false,
    dimension: clampDimension(critter.dimension ?? state.dimension),
  };
  state.nursery.push(item);
  if (!state.dex[sp.id]) state.dex[sp.id] = { caught: 0, seen: 0 };
  state.dex[sp.id].seen += 1;
  state.stats.caterpillars = (state.stats.caterpillars || 0) + 1;
  notify('caterpillar');
  return item;
}

/** Take a wild chrysalis/cocoon found hiding in the meadow into the Nursery. */
export function addFoundChrysalis(pupa) {
  const sp = SPECIES_BY_ID[pupa.speciesId];
  if (!sp) return null;
  const now = Date.now();
  const item = {
    id: uid('n'),
    speciesId: sp.id,
    seed: Number.isFinite(pupa.seed) ? pupa.seed : randInt(1, 9999999),
    feeds: FEEDS_TO_PUPATE,
    stage: 'chrysalis',
    readyAt: now + randInt(FOUND_CHRYSALIS_MIN_MS, FOUND_CHRYSALIS_MAX_MS),
    addedAt: now,
    found: true,
    dimension: clampDimension(pupa.dimension ?? state.dimension),
  };
  state.nursery.push(item);
  if (!state.dex[sp.id]) state.dex[sp.id] = { seen: 0, caught: 0 };
  state.dex[sp.id].seen += 1;
  state.stats.foundChrysalises = (state.stats.foundChrysalises || 0) + 1;
  notify('found-chrysalis');
  return item;
}

/** Let an adult go free, freeing a slot in the 100-critter collection. */
export function releaseButterfly(id) {
  const bf = getButterfly(id);
  if (!bf) return { ok: false, reason: 'missing' };
  state.collection = state.collection.filter((b) => b.id !== id);
  const di = state.dock.indexOf(id);
  if (di >= 0) state.dock.splice(di, 1);
  if (state.companionId === id) {
    state.companionId = null;
    emit('companion:changed', { butterfly: null });
  }
  state.stats.released = (state.stats.released || 0) + 1;
  notify('release');
  return { ok: true, butterfly: bf };
}

/**
 * Exchange one owned critter for an incoming critter from a trade code.
 * Removing before adding keeps the collection at net-zero, so trades work
 * even when the keeper is at the 100-critter cap.
 */
export function tradeCritters(giveId, incoming) {
  const give = getButterfly(giveId);
  if (!give) return { ok: false, reason: 'missing' };
  const sp = SPECIES_BY_ID[incoming?.speciesId];
  if (!sp) return { ok: false, reason: 'species' };
  state.collection = state.collection.filter((b) => b.id !== giveId);
  const di = state.dock.indexOf(giveId);
  if (di >= 0) state.dock.splice(di, 1);
  let companionCleared = false;
  if (state.companionId === giveId) {
    state.companionId = null;
    companionCleared = true;
    emit('companion:changed', { butterfly: null });
  }
  const bf = {
    id: uid('b'),
    speciesId: sp.id,
    rarity: sp.rarity,
    level: sanitizeCritterLevel(incoming.level),
    xp: Math.max(0, Math.round(Number(incoming.xp) || 0)),
    energy: clamp(Number.isFinite(incoming.energy) ? Math.round(incoming.energy) : 85, 0, 100),
    bond: clamp(Number.isFinite(incoming.bond) ? Math.round(incoming.bond) : 5, 0, 100),
    variance: Number.isFinite(incoming.variance) ? incoming.variance : 1,
    seed: Number.isFinite(incoming.seed) ? Math.round(incoming.seed) : randInt(1, 9999999),
    fed: 0,
    caughtAt: Date.now(),
  };
  state.collection.push(bf);
  const inDock = state.dock.length < DOCK_MAX;
  if (inDock) state.dock.push(bf.id);
  if (!state.dex[sp.id]) state.dex[sp.id] = { caught: 0, seen: 0 };
  const isNewSpecies = state.dex[sp.id].caught === 0;
  state.dex[sp.id].caught += 1;
  state.dex[sp.id].seen = Math.max(1, state.dex[sp.id].seen);
  state.stats.traded = (state.stats.traded || 0) + 1;
  // A newly received high-level critter can unlock dimensions right away,
  // just as if it had levelled up in this meadow.
  const unlockedBefore = state.unlockedDimension;
  checkDimensionUnlocks();
  const unlockedAfter = state.unlockedDimension;
  notify('trade');
  return {
    ok: true, gave: give, received: bf, inDock, isNewSpecies, companionCleared,
    unlockedBefore, unlockedAfter,
  };
}

/** Remember a return code this keeper must send back to finish a trade. */
export function addTradeReturn(record) {
  if (!record || typeof record.code !== 'string' || !record.code) return null;
  if (!state.tradeReturns) state.tradeReturns = [];
  const entry = {
    code: record.code,
    to: String(record.to ?? 'A friend').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24) || 'A friend',
    gaveSpeciesId: record.gaveSpeciesId,
    gaveLevel: sanitizeCritterLevel(record.gaveLevel),
    receivedSpeciesId: record.receivedSpeciesId,
    receivedLevel: sanitizeCritterLevel(record.receivedLevel),
    at: Date.now(),
  };
  state.tradeReturns = [entry, ...state.tradeReturns.filter((r) => r.code !== entry.code)].slice(0, 30);
  notify('trade-return');
  return entry;
}

/** Forget a pending return code once the keeper dismisses it. */
export function dismissTradeReturn(code) {
  if (!state.tradeReturns) return false;
  const before = state.tradeReturns.length;
  state.tradeReturns = state.tradeReturns.filter((r) => r.code !== code);
  if (state.tradeReturns.length === before) return false;
  notify('trade-return');
  return true;
}

/** Friendly meadow locals (snails, bees, dragonflies) share a tiny gift. */
export function giftFromFriend(kind) {
  const recipes = {
    snail: { leaves: 1, bait: BAIT_SNAIL_GIFT },
    bee: { goldenNectar: 1 },
    dragonfly: { nectar: 1, leaves: 1, goldenNectar: 1 },
  };
  const recipe = recipes[kind];
  if (!recipe) return { ok: false };
  const given = { nectar: 0, leaves: 0, goldenNectar: 0, bait: 0 };
  if (recipe.nectar) { state.nectar += recipe.nectar; given.nectar = recipe.nectar; }
  if (recipe.leaves) {
    const before = state.leaves;
    state.leaves = Math.min(LEAVES_CAP, state.leaves + recipe.leaves);
    given.leaves = state.leaves - before;
  }
  if (recipe.goldenNectar) {
    const before = state.goldenNectar;
    state.goldenNectar = Math.min(9999, before + recipe.goldenNectar);
    given.goldenNectar = state.goldenNectar - before;
    if (given.goldenNectar) state.stats.goldenNectarGifted = (state.stats.goldenNectarGifted || 0) + given.goldenNectar;
  }
  if (recipe.bait) {
    const before = state.bait;
    state.bait = Math.min(BAIT_MAX, before + recipe.bait);
    given.bait = state.bait - before;
    if (given.bait) state.stats.baitGifted = (state.stats.baitGifted || 0) + given.bait;
  }
  state.stats.friendsGreeted = (state.stats.friendsGreeted || 0) + 1;
  notify('friend');
  return { ok: true, given };
}

/** Offline-friendly leaf regeneration. Returns the number of new leaves. */
export function regenLeaves(now = Date.now()) {
  if (state.leaves >= LEAVES_CAP) { state.lastLeafAt = now; return 0; }
  const last = Number.isFinite(state.lastLeafAt) ? state.lastLeafAt : now;
  const elapsed = Math.max(0, now - last);
  const steps = Math.floor(elapsed / LEAVES_REGEN_MS);
  if (steps <= 0) return 0;
  const gain = Math.min(LEAVES_CAP - state.leaves, steps);
  state.leaves += gain;
  state.lastLeafAt = state.leaves >= LEAVES_CAP ? now : last + steps * LEAVES_REGEN_MS;
  saveState();
  emit('state:changed', { reason: 'leaves', state });
  return gain;
}

export function feedCaterpillar(id) {
  const item = getNurseryItem(id);
  if (!item) return { ok: false, reason: 'missing' };
  if (item.stage !== 'caterpillar') return { ok: false, reason: 'chrysalis' };
  if (state.leaves < FEED_LEAVES_COST) return { ok: false, reason: 'leaves' };
  state.leaves -= FEED_LEAVES_COST;
  item.feeds = Math.min(FEEDS_TO_PUPATE, item.feeds + 1);
  let pupated = false;
  if (item.feeds >= FEEDS_TO_PUPATE) {
    item.stage = 'chrysalis';
    item.readyAt = Date.now() + CHRYSALIS_MS;
    pupated = true;
  }
  state.stats.nurseryFeeds = (state.stats.nurseryFeeds || 0) + 1;
  notify('nursery-feed');
  return { ok: true, item, pupated, leavesSpent: FEED_LEAVES_COST };
}

/**
 * Any chrysalis/cocoon whose timer has elapsed emerges as an adult of its
 * species at a random level for its rarity. Returns one result per emergence.
 */
export function processEmergence(now = Date.now()) {
  const due = state.nursery.filter((n) => n.stage === 'chrysalis' && n.readyAt <= now);
  if (!due.length) return [];
  const results = [];
  for (const item of due) {
    // At 100/100 the chrysalis waits safely in the Nursery until a slot frees up.
    if (state.collection.length >= COLLECTION_MAX) break;
    const idx = state.nursery.findIndex((n) => n.id === item.id);
    if (idx < 0) continue;
    state.nursery.splice(idx, 1);
    const sp = SPECIES_BY_ID[item.speciesId];
    const r = RARITIES[sp.rarity];
    const itemDimension = clampDimension(item.dimension ?? 1);
    const [lo, hi] = wildLevelRange(sp.rarity, itemDimension);
    const level = randInt(lo, hi);
    const wildLike = {
      speciesId: sp.id, rarity: sp.rarity, level, dimension: itemDimension,
      variance: Number(rand(0.97, 1.03).toFixed(3)),
      seed: randInt(1, 9999999),
    };
    const res = addCaught(wildLike, { silent: true, reason: 'emergence' });
    state.stats.raised = (state.stats.raised || 0) + 1;
    results.push({
      nurseryItem: { ...item, feeds: FEEDS_TO_PUPATE },
      butterfly: res.butterfly, inDock: res.inDock, isNewSpecies: res.isNewSpecies, species: sp, level,
    });
  }
  if (results.length) notify('emergence');
  return results;
}

export function setGraphicsMode(mode) {
  if (!GRAPHICS_MODES.includes(mode)) return;
  state.graphicsMode = mode;
  saveState();
}

// ---------------------------------------------------------------------------
// Endless dimensions
// ---------------------------------------------------------------------------
export function highestOwnedLevel() {
  let max = 0;
  for (const b of state.collection) if (b.level > max) max = b.level;
  return max;
}

/** Raise the unlock high-water mark if any owned critter has levelled far enough. */
export function checkDimensionUnlocks() {
  const derived = dimensionForLevel(highestOwnedLevel());
  if (derived <= state.unlockedDimension) return 0;
  const previous = state.unlockedDimension;
  state.unlockedDimension = derived;
  emit('dimension:unlocked', { unlocked: derived, previous, firstNew: previous + 1 });
  return derived;
}

/** Travel to an unlocked dimension. The meadow wildlife is respawned by the caller. */
export function travelToDimension(dimension) {
  const target = clampDimension(dimension);
  if (target > state.unlockedDimension) {
    return { ok: false, reason: 'locked', dimension: state.dimension, unlocked: state.unlockedDimension };
  }
  if (target === state.dimension) {
    return { ok: false, reason: 'same', dimension: state.dimension, unlocked: state.unlockedDimension };
  }
  state.dimension = target;
  notify('dimension');
  return { ok: true, dimension: target, unlocked: state.unlockedDimension };
}

export function toggleDock(id) {
  const bf = getButterfly(id);
  if (!bf) return { ok: false, reason: 'missing' };
  const idx = state.dock.indexOf(id);
  if (idx >= 0) {
    state.dock.splice(idx, 1);
    if (state.companionId === id) {
      state.companionId = null;
      emit('companion:changed', { butterfly: null });
    }
    notify('dock');
    return { ok: true, inDock: false };
  }
  if (state.dock.length >= DOCK_MAX) return { ok: false, reason: 'full' };
  state.dock.push(id);
  notify('dock');
  return { ok: true, inDock: true };
}

export function setCompanion(id) {
  if (id && (!state.dock.includes(id) || !getButterfly(id))) return null;
  state.companionId = id || null;
  saveState();
  const bf = getCompanion();
  emit('companion:changed', { butterfly: bf });
  emit('state:changed', { reason: 'companion', state });
  return bf;
}

export function toggleCompanion(id) {
  if (state.companionId === id) return setCompanion(null);
  return setCompanion(id);
}

export function gainXp(bf, amount) {
  const oldLevel = bf.level;
  bf.xp += amount;
  let levelUps = 0;
  // No level cap: keep consuming XP for as many levels as the gain covers.
  while (bf.xp >= xpNeeded(bf.level)) {
    bf.xp -= xpNeeded(bf.level);
    bf.level += 1;
    levelUps += 1;
  }
  if (levelUps > 0) checkDimensionUnlocks();
  return { levelUps, oldLevel, newLevel: bf.level, atCap: bf.level >= MAX_CRITTER_LEVEL };
}

/** Regular feeding always grants the same XP in every dimension. */
export function feedXp() {
  return FEED_XP;
}

export function feedButterfly(id) {
  const bf = getButterfly(id);
  if (!bf) return { ok: false, reason: 'missing' };
  if (state.nectar < FEED_COST) return { ok: false, reason: 'nectar' };
  if (bf.energy >= 100) return { ok: false, reason: 'full' };
  state.nectar -= FEED_COST;
  const before = bf.energy;
  bf.energy = Math.min(100, bf.energy + FEED_ENERGY);
  bf.bond = Math.min(100, bf.bond + FEED_BOND);
  bf.fed += 1;
  state.stats.fed += 1;
  const xpGain = feedXp(state.dimension);
  const level = gainXp(bf, xpGain);
  notify('feed');
  return { ok: true, butterfly: bf, energyGained: bf.energy - before, ...level, xpGain };
}

/**
 * XP granted by one drop of Golden Nectar in the given dimension. Instead of
 * doubling, the reward grows by 1.2% in each new dimension, so it still goes
 * higher but much more gently: 60, 61, 62, 63, 64...
 */
export function goldenNectarXp(dimension = state.dimension) {
  const dim = clampDimension(dimension);
  const raw = GOLDEN_NECTAR_XP * GOLDEN_NECTAR_DIMENSION_RATE ** (dim - 1);
  if (!Number.isFinite(raw)) return Number.MAX_SAFE_INTEGER;
  // Whole-XP rounding: guarantee at least +1 XP per dimension so it still
  // rises every time while 1.2% compounding takes over as the base grows.
  return Math.max(Math.round(raw), GOLDEN_NECTAR_XP + (dim - 1));
}

/** Spend one Sweet Bait from the keeper's supply. */
export function spendBait() {
  if (state.bait <= 0) return { ok: false, reason: 'none' };
  state.bait -= 1;
  state.stats.baitUsed = (state.stats.baitUsed || 0) + 1;
  notify('bait');
  return { ok: true, remaining: state.bait };
}

export function feedGoldenNectar(id) {
  const bf = getButterfly(id);
  if (!bf) return { ok: false, reason: 'missing' };
  if (state.goldenNectar <= 0) return { ok: false, reason: 'none' };
  state.goldenNectar -= 1;
  bf.bond = Math.min(100, bf.bond + GOLDEN_NECTAR_BOND);
  const xpGain = goldenNectarXp(state.dimension);
  const level = gainXp(bf, xpGain);
  state.stats.goldenNectarFed = (state.stats.goldenNectarFed || 0) + 1;
  notify('golden-nectar');
  return {
    ok: true, butterfly: bf, xpGain, bondGain: GOLDEN_NECTAR_BOND,
    remaining: state.goldenNectar, ...level,
  };
}

export function spendBattleEnergy(id) {
  const bf = getButterfly(id);
  if (!bf || bf.energy < BATTLE_ENERGY) return false;
  bf.energy -= BATTLE_ENERGY;
  saveState();
  emit('state:changed', { reason: 'energy', state });
  return true;
}

export function grantVictory(playerBf, wild) {
  const r = RARITIES[wild.rarity];
  const nectarGain = r.nectar + Math.floor(wild.level / 3);
  const xpGain = Math.round(r.xpBase * (1 + 0.08 * wild.level));
  state.nectar += nectarGain;
  state.stats.battlesWon += 1;
  const lvl = gainXp(playerBf, xpGain);
  // A little extra bond for a brave duel
  playerBf.bond = Math.min(100, playerBf.bond + 3);
  notify('victory');
  return { nectarGain, xpGain, ...lvl, bondGain: 3 };
}

export function recordDefeat(playerBf) {
  state.stats.battlesLost += 1;
  if (playerBf) playerBf.bond = Math.min(100, playerBf.bond + 2);
  notify('defeat');
}

export function setSound(on) {
  state.sound = Boolean(on);
  saveState();
}

export function butterflyPower(bf) {
  const s = getStats(bf);
  return Math.round(s.atk * 0.45 + s.def * 0.3 + s.spd * 0.25 + s.hp * 0.2);
}
