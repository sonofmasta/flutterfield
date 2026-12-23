// ---------------------------------------------------------------------------
// Flutterfield — game orchestration & interface
// ---------------------------------------------------------------------------
import '@fontsource-variable/fraunces/wght.css';
import '@fontsource-variable/outfit/wght.css';
import './style.css';
import { MeadowWorld, POND, BOUNDS_RADIUS } from './scene.js';
import {
  SPECIES, SPECIES_BY_ID, SPECIES_BY_RARITY, SPECIES_BY_KIND, TOTAL_SPECIES, KIND_LABEL,
  RARITIES, RARITY_ORDER, STAT_LABELS, STARTER_SPECIES, STARTER_LEVEL,
  createWild, rollRarity, getStats, getSpecies, getRarity, catchChance, uid, pick, randInt, wildLevelRange,
  BAIT_MIN_CHANCE,
} from './data.js';
import {
  DIMENSION_LEVEL_STEP, MAX_CRITTER_LEVEL, clampDimension, dimensionIcon,
  dimensionName, dimensionTheme, unlockLevelForDimension,
} from './dimensions.js';
import {
  state, playerName, bus, DOCK_MAX, COLLECTION_MAX, FEED_COST, FEED_ENERGY, FEED_BOND, BATTLE_ENERGY,
  GOLDEN_NECTAR_BOND, BAIT_START,
  FEEDS_TO_PUPATE, CHRYSALIS_MS, FEED_LEAVES_COST, LEAVES_CAP, LEAVES_REGEN_MS, GRAPHICS_MODES, PLAYER_NAME_MAX,
  getDock, getReserve, getCompanion, getButterfly, markSeen, addCaught, addWildCaterpillar,
  addFoundChrysalis, releaseButterfly, giftFromFriend, tradeCritters, addTradeReturn, dismissTradeReturn,
  feedButterfly, feedGoldenNectar, feedCaterpillar, regenLeaves, processEmergence, getNurseryItem, nurseryCounts,
  toggleDock, toggleCompanion, spendBattleEnergy, discoveredCount, seenCount, resetGame, setSound,
  setGraphicsMode, xpInfo, canChooseStarter, grantStarterButterfly, goldenNectarXp, feedXp, spendBait,
  loadLastPlayer, lookupPlayer, selectPlayer, cleanPlayerName,
  travelToDimension, highestOwnedLevel,
} from './state.js';
import {
  renderPortrait, renderCaterpillarPortrait, renderChrysalisPortrait, PortraitLoop, raritySparkleCss,
} from './art.js';
import { sfx } from './audio.js';
import { Battle } from './battle.js';
import {
  encodeDuelChallenge, decodeDuelChallenge, buildDuelLink, cleanDuelName, escapeHtml,
} from './duelLinks.js';
import {
  encodeTradeOffer, encodeTradeReturn, decodeTradeCode, buildTradeLink, sameTradeKeeper, tradeCritterMatches,
} from './tradeLinks.js';
import { LiveTransport, normalizeLiveCode, COOP_ROOM_PREFIX } from './liveDuel.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const TARGET_WILDS = 22;
const TARGET_CATERPILLARS = 5;
const TARGET_HIDDEN_PUPAE = 3;
const MAP_SIZE = 168, MAP_C = 84, MAP_R = 82, MAP_SCALE = MAP_R / 46;
const FRIEND_META = {
  snail: { name: 'Garden Snail', emoji: '🐌', sub: 'Meadow friend', action: 'Say hello' },
  bee: { name: 'Honeybee', emoji: '🐝', sub: 'Pollinator', action: 'Say hello' },
  dragonfly: { name: 'Dragonfly', emoji: '🐉', sub: 'Pond acrobat', action: 'Say hello' },
};
const STAT_MAX = { hp: 680, atk: 420, def: 340, spd: 360, evasion: 360 };
const FEED_BOND_DISPLAY = FEED_BOND;
const GUIDE_HINTS = {
  common: 'Likely near the meadow entrance.',
  uncommon: 'Try the middle distance, among the flower drifts.',
  rare: 'Rare finds keep to the farther flowers and pond banks.',
  epic: 'Search the far corners of the meadow for a flash of colour.',
  legendary: 'Legends gather far out — near the old pond and beyond.',
};
const CATERPILLAR_SPECIES = SPECIES.filter((s) => s.kind === 'butterfly' || s.kind === 'moth');
const SPECIAL_CATCHABLES = [...SPECIES_BY_KIND.bee, ...SPECIES_BY_KIND.snail, ...SPECIES_BY_KIND.dragonfly];

let world = null;
let started = false;
let activeModal = null;
let activeBattle = null;
let popoverId = null;
let specialRespawnAt = new Map();
// Wildlife regeneration uses timestamped top-up schedules driven by the ticker.
let nextWildSpawnAt = Infinity;
let nextCatSpawnAt = Infinity;
let nextPupaSpawnAt = Infinity;
let blockedPupaNotified = false;
let emergenceQueue = [];
let helpResetArmed = false;
let lastMapDraw = 0;
let tickerHandle = null;
let selectedStarterId = STARTER_SPECIES[0]?.id || null;
let starterNeeded = true;
let playerPreview = { ok: false, name: '', exists: false, migrated: false, needsStarter: true };
let dimensionAlert = false;
let pendingDuelChallenge = null;
let pendingDuelError = false;
let pendingTradeLink = null;
let pendingTradeError = false;
let liveSession = null;
// Meadow Visits (live co-op): one guest can hang out in a host's meadow.
let coop = null;
let coopVisitDimension = null;
let coopMoveTimer = null;
let coopError = '';
const els = {};

// ===========================================================================
// Boot
// ===========================================================================
function clearDuelLinkFromAddress() {
  try {
    const url = new URL(location.href);
    url.searchParams.delete('duel');
    url.hash = '';
    history.replaceState(null, '', `${url.pathname}${url.search}`);
  } catch (err) { /* ignore malformed URLs */ }
}

function consumeDuelLinkFromLocation() {
  try {
    const rawDuel = location.hash || location.search || '';
    if (!/[#?&]duel=/.test(rawDuel)) return false;
    const decoded = decodeDuelChallenge(rawDuel);
    if (!decoded) {
      clearDuelLinkFromAddress();
      pendingDuelError = true;
      if (started) {
        pendingDuelError = false;
        showToast('That Friend Duel link was incomplete or damaged.', 'warn', '⚔️');
      }
      return true;
    }
    if (started && !activeModal && !activeBattle) {
      clearDuelLinkFromAddress();
      showToast(`Friend Duel challenge from ${decoded.name || 'A friend'}!`, 'gold', '⚔️');
      openDuelModal('challenge', decoded);
    } else {
      // Keep the #duel=... address on the title screen so a refresh still works.
      pendingDuelChallenge = decoded;
    }
    return true;
  } catch (err) {
    return false;
  }
}

function clearTradeLinkFromAddress() {
  try {
    const url = new URL(location.href);
    url.searchParams.delete('trade');
    url.hash = '';
    history.replaceState(null, '', `${url.pathname}${url.search}`);
  } catch (err) { /* ignore malformed URLs */ }
}

function consumeTradeLinkFromLocation() {
  try {
    const rawTrade = location.hash || location.search || '';
    if (!/[#?&]trade=/.test(rawTrade)) return false;
    const decoded = decodeTradeCode(rawTrade);
    if (!decoded) {
      clearTradeLinkFromAddress();
      pendingTradeError = true;
      if (started) {
        pendingTradeError = false;
        showToast('That Friend Trade link was incomplete or damaged.', 'warn', '🔁');
      }
      return true;
    }
    if (started && !activeModal && !activeBattle) {
      clearTradeLinkFromAddress();
      showToast(`Friend Trade ${decoded.kind === 'return' ? 'completion' : 'offer'} from ${decoded.name || 'a friend'}!`, 'gold', '🔁');
      openTradeModal('incoming', decoded);
    } else {
      // Keep the #trade=... address on the title screen so a refresh still works.
      pendingTradeLink = decoded;
    }
    return true;
  } catch (err) {
    return false;
  }
}

function init() {
  const lastPlayer = loadLastPlayer();
  // Friend links arrive as #duel=... / #trade=... (or ?duel=/?trade=) — hold
  // decoded payloads for after the keeper enters, then clean the address bar.
  consumeDuelLinkFromLocation();
  consumeTradeLinkFromLocation();
  sfx.setEnabled(state.sound);
  Object.assign(els, {
    hud: $('#hud'), minimap: $('#minimap'), hints: $('#control-hints'), dock: $('#dock'),
    dockSlots: $('#dock-slots'), dockCount: $('#dock-count'), dockSub: $('#dock-sub'),
    popover: $('#bf-popover'), prompt: $('#approach-prompt'), modalRoot: $('#modal-root'),
    battleRoot: $('#battle-root'), toastStack: $('#toast-stack'), mapCanvas: $('#minimap-canvas'),
    startScreen: $('#start-screen'), soundOn: $('#sound-on-icon'), soundOff: $('#sound-off-icon'),
    starterPicker: $('#starter-picker'), playerForm: $('#player-form'),
    playerName: $('#player-name'), playerStatus: $('#player-status'),
    dimensionBtn: $('#dimension-btn'), dimensionIcon: $('#dimension-icon'), dimensionLabel: $('#dimension-label'),
    coopPill: $('#coop-pill'), coopPillText: $('#coop-pill-text'),
  });
  if (els.playerName) {
    els.playerName.maxLength = PLAYER_NAME_MAX;
    els.playerName.value = lastPlayer.name || '';
  }

  world = new MeadowWorld($('#scene-container'), {
    onWildApproach: (id) => { if (started && !activeModal && !activeBattle) openEncounter(id); },
    onCaterpillarApproach: (id) => { if (started && !activeModal && !activeBattle) pickupCaterpillar(id); },
    onHiddenPupaFound: (id) => { if (started && !activeModal && !activeBattle) collectHiddenPupa(id); },
    onFriendInteract: (id) => { if (started && !activeModal && !activeBattle) greetFriend(id); },
    onFarWild: () => {
      sfx.click();
      showToast('Flutter a little closer — the glowing ring shows you\'re in range.', 'warn', '🧭');
    },
    onCompanionClick: (id) => { if (started && !activeModal && !activeBattle) openPopover(id); },
    onProximity: (info) => renderApproachPrompt(info),
    onHoverChange: () => {},
  }, { graphicsMode: state.graphicsMode || 'auto' });
  world.start();
  world.setAttract(true);
  world.setInputEnabled(false);
  applyDimensionTheme();
  if (getCompanion()) world.setCompanion(getCompanion());

  spawnInitialWilds();
  spawnInitialCaterpillars();
  spawnInitialPupae();
  bindStaticEvents();
  refreshPlayerPreview();
  updateHUD();
  renderDock();
  updateSoundUI();
  updateDockOffset();
  requestAnimationFrame(uiLoop);
  if (!tickerHandle) tickerHandle = setInterval(onTickerTick, 500);
  if (import.meta.env && import.meta.env.DEV) {
    window.__ff = {
      world, openEncounter, openAviary, openHelp, showToast, pickupCaterpillar, onTickerTick,
      collectHiddenPupa, greetFriend, releaseButterfly, noteWildRemoved, noteCaterpillarRemoved, notePupaRemoved, manageWildlife,
      openDimensions, renderDimensions, applyDimensionTheme, resetWildPopulation, travelToDimension,
      openDuelModal, renderDuelModal, startFriendlyDuel, startLiveHost, startLiveJoin,
      openCoopModal, renderCoopModal, startCoopHost, startCoopJoin, endCoop,
      get coop() { return coop; }, get coopVisitDimension() { return coopVisitDimension; }, get coopError() { return coopError; },
      get liveSession() { return liveSession; },
      openTradeModal, renderTradeModal,
      get pendingDuelChallenge() { return pendingDuelChallenge; },
      get pendingTradeLink() { return pendingTradeLink; },
      get dimensionAlert() { return dimensionAlert; },
      get state() { return state; }, get modal() { return activeModal; }, get battle() { return activeBattle; },
      get emergenceQueue() { return emergenceQueue; }, flushEmergenceCelebrations,
      get respawnInfo() { return { nextWildSpawnAt, nextCatSpawnAt, nextPupaSpawnAt }; },
      get playerName() { return playerName; }, get playerPreview() { return playerPreview; },
      get started() { return started; },
    };
  }
}

// ===========================================================================
// Wild population (butterflies, moths & caterpillars)
// ===========================================================================
function speciesOfRarity(rarity) {
  const list = SPECIES_BY_RARITY[rarity] || SPECIES_BY_RARITY.common;
  const lep = list.filter((s) => s.kind === 'butterfly' || s.kind === 'moth');
  return lep.length ? lep : SPECIES_BY_KIND.butterfly;
}

function spawnInitialWilds() {
  // 22 wild adults: all 5 common, 5/6 uncommon, 4/5 rare, 3/5 epic and all 4 legends.
  const worldDim = sceneDimension();
  const plan = [
    // common
    { sp: 'cabbage-white' }, { sp: 'orange-sulphur' }, { sp: 'meadow-brown' }, { sp: 'white-ermine' }, { sp: 'common-quaker' }, { sp: 'cabbage-white' },
    // uncommon
    { sp: 'painted-lady' }, { sp: 'red-admiral' }, { sp: 'viceroy' }, { sp: 'rosy-maple' }, { sp: 'garden-tiger' },
    // rare
    { sp: 'monarch' }, { sp: 'blue-morpho' }, { sp: 'luna-moth' }, { sp: 'deaths-head' },
    // epic
    { sp: 'purple-emperor' }, { sp: 'sunset-moth' }, { sp: 'comet-moth' },
    // legendary — all four, two of them near the pond
    { sp: 'kaiser-i-hind', preferPond: true }, { sp: 'queen-alexandra' }, { sp: 'atlas-moth', preferPond: true }, { sp: 'white-witch' },
  ];
  for (const item of plan) {
    const wild = createWild(item.sp, { dimension: worldDim });
    world.spawnWild(wild, { preferPond: item.preferPond });
  }
}

function createWildCaterpillar(speciesId) {
  const sp = SPECIES_BY_ID[speciesId];
  return { id: uid('c'), speciesId: sp.id, rarity: sp.rarity, seed: randInt(1, 9999999), dimension: sceneDimension() };
}

function spawnInitialCaterpillars() {
  const plan = ['cabbage-white', 'rosy-maple', 'luna-moth', 'sunset-moth', 'atlas-moth'];
  for (const sid of plan) {
    const cat = createWildCaterpillar(sid);
    world.spawnCaterpillar(cat);
  }
}

// ---- hidden chrysalises -----------------------------------------------------
function createHiddenPupa(speciesId) {
  const sp = SPECIES_BY_ID[speciesId];
  return { id: uid('p'), speciesId: sp.id, rarity: sp.rarity, seed: randInt(1, 9999999), dimension: sceneDimension() };
}

function spawnInitialPupae() {
  const types = ['plant', 'flower', 'tree'];
  for (let i = types.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [types[i], types[j]] = [types[j], types[i]];
  }
  // Guarantee at least one butterfly chrysalis and one moth cocoon are hiding.
  const plans = [pick(SPECIES_BY_KIND.butterfly).id, pick(SPECIES_BY_KIND.moth).id, pick(CATERPILLAR_SPECIES).id];
  plans.forEach((sid, i) => {
    for (let k = 0; k < 3; k += 1) {
      const type = types[(i + k) % types.length];
      if (world.spawnHiddenPupa(createHiddenPupa(sid), { spotType: type, preferNear: true })) break;
    }
  });
}

// ---- continuous wildlife regeneration --------------------------------------
function noteWildRemoved() {
  nextWildSpawnAt = Math.min(nextWildSpawnAt, performance.now() + 1700 + Math.random() * 2300);
}
function noteCaterpillarRemoved() {
  nextCatSpawnAt = Math.min(nextCatSpawnAt, performance.now() + 2300 + Math.random() * 2600);
}
function notePupaRemoved() {
  nextPupaSpawnAt = Math.min(nextPupaSpawnAt, performance.now() + 9000 + Math.random() * 9000);
}
function removeTargetWild(wild) {
  if (!wild) return null;
  const id = typeof wild === 'string' ? wild : wild.id;
  if (world.wilds.has(id)) {
    world.removeWild(id);
    noteWildRemoved();
    return 'wild';
  }
  const f = world.friends.get(id);
  if (f?.special) {
    const speciesId = f.speciesId;
    world.removeFriend(id);
    const sp = SPECIES_BY_ID[speciesId];
    const rank = sp ? RARITIES[sp.rarity].rank : 0;
    const min = 14000 + rank * 5000;
    const max = 24000 + rank * 7000;
    specialRespawnAt.set(speciesId, performance.now() + min + Math.random() * (max - min));
    return 'special';
  }
  return null;
}
function escapeFlavor(sp) {
  if (sp.kind === 'snail') return 'tucked into its shell and slipped off into the damp grass';
  if (sp.kind === 'bee') return 'buzzed off over the flower drift in a blur of tiny wings';
  if (sp.kind === 'dragonfly') return 'darted off across the pond in a blur of glassy wings';
  return 'fluttered off into the flowers';
}

/**
 * Top-up manager: removed wildlife wanders back in at random, player-away
 * homes until the meadow is restocked to its living target. Paused while any
 * modal / duel is on screen so nothing pops in behind an overlay.
 */
function manageWildlife(now = performance.now()) {
  if (!started || activeBattle || world.paused) return;
  const away = { x: world.targetFocus.x, z: world.targetFocus.z };
  if (world.getWildCount() < TARGET_WILDS) {
    if (!Number.isFinite(nextWildSpawnAt) || nextWildSpawnAt < now - 6000) nextWildSpawnAt = now + 1000;
    if (now >= nextWildSpawnAt) {
      const sp = pick(speciesOfRarity(rollRarity()));
      world.spawnWild(createWild(sp.id, { dimension: sceneDimension() }), { fresh: true, awayFrom: { ...away, minDist: 11 } });
      nextWildSpawnAt = now + 1400 + Math.random() * 2100;
    }
  }
  if (world.getCaterpillarCount() < TARGET_CATERPILLARS) {
    if (!Number.isFinite(nextCatSpawnAt) || nextCatSpawnAt < now - 9000) nextCatSpawnAt = now + 1600;
    if (now >= nextCatSpawnAt) {
      const sp = pick(speciesOfRarity(rollRarity()));
      world.spawnCaterpillar(createWildCaterpillar(sp.id), { awayFrom: { ...away, minDist: 10 } });
      nextCatSpawnAt = now + 2400 + Math.random() * 2600;
    }
  }
  if (world.getHiddenPupaCount() < TARGET_HIDDEN_PUPAE) {
    if (!Number.isFinite(nextPupaSpawnAt) || nextPupaSpawnAt < now - 30000) nextPupaSpawnAt = now + 6500;
    if (now >= nextPupaSpawnAt) {
      const sp = pick(speciesOfRarity(rollRarity()));
      world.spawnHiddenPupa(createHiddenPupa(sp.id), { awayFrom: { ...away, minDist: 9 } });
      nextPupaSpawnAt = now + 12000 + Math.random() * 12000;
    }
  }
  // Catchable special bees, snails & dragonflies wander back in after a cool-down.
  for (const sp of SPECIAL_CATCHABLES) {
    if (world.hasSpecialFriend(sp.id)) { specialRespawnAt.delete(sp.id); continue; }
    const due = specialRespawnAt.get(sp.id);
    if (!Number.isFinite(due)) {
      specialRespawnAt.set(sp.id, now + 7000 + Math.random() * 5000);
    } else if (now >= due) {
      const agent = world.spawnSpecialFriend(sp.id, { awayFrom: { ...away, minDist: 7 } });
      if (agent) specialRespawnAt.delete(sp.id);
      else specialRespawnAt.set(sp.id, now + 5000);
    }
  }
}

function uiLoop(now) {
  requestAnimationFrame(uiLoop);
  if (!started) return;
  if (!activeModal && !activeBattle && now - lastMapDraw > 100) {
    drawMinimap();
    lastMapDraw = now;
  }
}

function resetWildPopulation() {
  nextWildSpawnAt = Infinity;
  nextCatSpawnAt = Infinity;
  nextPupaSpawnAt = Infinity;
  blockedPupaNotified = false;
  for (const id of [...world.wilds.keys()]) world.removeWild(id);
  for (const id of [...world.caterpillars.keys()]) world.removeCaterpillar(id);
  for (const id of [...world.hiddenPupae.keys()]) world.removeHiddenPupa(id);
  specialRespawnAt = new Map();
  world.resetSpecialFriends();
  spawnInitialWilds();
  spawnInitialCaterpillars();
  spawnInitialPupae();
}

// ===========================================================================
// HUD / dock / popover
// ===========================================================================
function updateSoundUI() {
  els.soundOn.hidden = !state.sound;
  els.soundOff.hidden = state.sound;
  $('#sound-btn').setAttribute('aria-pressed', String(state.sound));
  $('#sound-btn').title = state.sound ? 'Sound on — click to mute' : 'Sound off — click to unmute';
}

function applyDimensionTheme() {
  const dim = sceneDimension();
  const theme = dimensionTheme(dim);
  world?.setDimensionTheme?.(theme);
  const root = document.documentElement;
  root.style.setProperty('--dim-accent', theme.accent);
  root.style.setProperty('--dim-accent-deep', theme.accentDeep);
  root.style.setProperty('--dim-accent-soft', theme.accentSoft);
  root.style.setProperty('--dim-accent-glow', theme.accentGlow);
  root.style.setProperty('--dim-brand-a', theme.brandA);
  root.style.setProperty('--dim-brand-b', theme.brandB);
  root.style.setProperty('--dim-vignette', theme.vignette);
  root.style.setProperty('--dim-vignette-edge', theme.vignetteEdge);
  if (document.body) document.body.dataset.dimension = String(dim);
}

function formatLevelCap(level = MAX_CRITTER_LEVEL) {
  return Number.isFinite(level) ? `Lv. ${level}` : '∞';
}

/** The dimension currently drawn around the player (host's while visiting). */
function sceneDimension() {
  return coopVisitDimension != null ? clampDimension(coopVisitDimension) : clampDimension(state.dimension || 1);
}

function updateHUD() {
  $('#nectar-count').textContent = state.nectar;
  const goldenEl = $('#golden-nectar-count');
  if (goldenEl) goldenEl.textContent = state.goldenNectar;
  const nectarPill = $('#nectar-pill');
  if (nectarPill) {
    const goldenXp = goldenNectarXp(state.dimension || 1);
    nectarPill.title = `Nectar ${state.nectar} — earned in encounters and duels, spent feeding butterflies. Golden Nectar ${state.goldenNectar} — honeybees and dragonflies gift it; in Dimension ${clampDimension(state.dimension || 1)} one drop grants +${goldenXp} XP and +${GOLDEN_NECTAR_BOND} bond.`;
  }
  $('#caught-count').textContent = state.collection.length;
  const capEl = $('#collection-cap');
  if (capEl) capEl.textContent = ` / ${COLLECTION_MAX}`;
  const reserveCount = getReserve().length;
  const full = state.collection.length >= COLLECTION_MAX;
  const aBtn = $('#aviary-btn');
  aBtn.classList.toggle('is-full', full);
  aBtn.title = `Open your aviary — collection ${state.collection.length}/${COLLECTION_MAX} (${getDock().length} in dock, ${reserveCount} in reserve) · ${discoveredCount()}/${TOTAL_SPECIES} species${full ? ' · FULL: release a critter to make room' : ''}`;
  const nc = nurseryCounts();
  const nBtn = $('#nursery-btn');
  if (nBtn) {
    $('#nursery-count').textContent = nc.total;
    nBtn.title = `Open the nursery — ${nc.caterpillars} caterpillars, ${nc.chrysalises} chrysalises/cocoons, ${state.leaves} leaves`;
    nBtn.classList.toggle('has-chrysalis', nc.chrysalises > 0);
  }
  const dim = sceneDimension();
  const dimTheme = dimensionTheme(dim);
  if (els.dimensionLabel) els.dimensionLabel.textContent = String(dim);
  if (els.dimensionIcon) els.dimensionIcon.textContent = dimTheme.icon;
  if (els.dimensionBtn) {
    const [lo] = wildLevelRange('common', dim);
    const [, hi] = wildLevelRange('legendary', dim);
    const visiting = coop?.connected && coop.role === 'guest' && coop.remote?.name ? ` · Visiting ${coop.remote.name}'s meadow` : '';
    els.dimensionBtn.title = `Dimension ${dim} — ${dimTheme.name} · wild critters Lv. ${lo}–${hi} · Golden Nectar +${goldenNectarXp(state.dimension)} XP (20% more each new dimension) · level cap ${formatLevelCap()}${visiting}. ${state.unlockedDimension > 1 ? `${state.unlockedDimension} dimensions unlocked — click to travel.` : `Reach Lv. ${DIMENSION_LEVEL_STEP} with any critter to unlock Dimension 2.`}`;
    els.dimensionBtn.classList.toggle('is-new', dimensionAlert);
    els.dimensionBtn.setAttribute('aria-label', `Dimension ${dim}: ${dimTheme.name}. Open dimensions`);
  }
  const returnCount = Array.isArray(state.tradeReturns) ? state.tradeReturns.length : 0;
  $$('[data-open-trade]').forEach((b) => {
    b.title = returnCount
      ? `Friend Trades — ${returnCount} return code${returnCount === 1 ? '' : 's'} waiting to send`
      : 'Friend Trades — swap critters with friends';
  });
  syncCoopUI();
  updateSoundUI();
  updateDockOffset();
}

function updateDockOffset() {
  if (!els.dock) return;
  const h = els.dock.offsetHeight || 134;
  document.documentElement.style.setProperty('--dock-h', `${h + 16}px`);
}

function statPct(key, value) {
  return Math.max(8, Math.min(100, Math.round((value / STAT_MAX[key]) * 100)));
}

function energyBarHTML(bf, compact = false) {
  const low = bf.energy < 30 ? ' data-low="1"' : '';
  return `<div class="pop-bar-row"><span class="pop-bar-label">⚡ Energy</span><div class="bar-track"><div class="bar-fill energy" style="width:${Math.max(0, Math.min(100, bf.energy))}%"${low}></div></div><span class="pop-bar-val">${bf.energy} / 100</span></div>`;
}

function renderDock() {
  if (!els.dockSlots) return;
  const dock = getDock();
  els.dockCount.textContent = `${dock.length} / ${DOCK_MAX}`;
  els.dockSub.textContent = dock.length === 0
    ? 'Catch a wild butterfly, moth, bee, snail or dragonfly to fill your dock of five.'
    : dock.length >= DOCK_MAX
      ? 'Dock full — new adults settle into your aviary.'
      : 'Tap a critter to feed it or set it out.';
  let html = '';
  for (let i = 0; i < DOCK_MAX; i += 1) {
    const bf = dock[i];
    if (!bf) {
      html += `<button class="dock-slot empty" type="button" data-empty="1" aria-label="Empty dock slot"><span class="slot-empty-inner"><span class="slot-plus">+</span><span>Catch me</span></span></button>`;
      continue;
    }
    const sp = getSpecies(bf), rarity = getRarity(bf);
    const isOut = state.companionId === bf.id;
    const sparks = rarity.sparkle > 0
      ? `<span class="slot-sparkles" aria-hidden="true">${raritySparkleCss(rarity, bf.seed).map((s) => `<i style="${s}"></i>`).join('')}</span>`
      : '';
    html += `<button class="dock-slot filled rarity-${bf.rarity}${popoverId === bf.id ? ' active' : ''}" type="button" data-id="${bf.id}" aria-label="${sp.name}, level ${bf.level}, ${rarity.name}" title="${sp.name} · Lv. ${bf.level} · ${rarity.name}">
      ${sparks}
      <canvas class="slot-portrait" data-slot-portrait="${bf.id}"></canvas>
      <span class="slot-lv">Lv.${bf.level}</span>
      <span class="slot-gem" aria-hidden="true"></span>
      <span class="slot-energy" aria-hidden="true"><span style="width:${Math.max(0, Math.min(100, bf.energy))}%"${bf.energy < 30 ? ' data-low="1"' : ''}></span></span>
      ${isOut ? '<span class="slot-out">Set out</span>' : ''}
    </button>`;
  }
  els.dockSlots.innerHTML = html;
  $$('.slot-portrait', els.dockSlots).forEach((c) => {
    const bf = getButterfly(c.dataset.slotPortrait);
    if (!bf) return;
    const r = getRarity(bf);
    renderPortrait(c, bf, { fill: 0.94, offsetY: -2, sparkles: r.sparkle > 0 ? r.sparkle * 3 : 0, time: 0.9 + r.sparkle * 0.4 });
  });
  updateDockOffset();
  if (popoverId) {
    if (dock.some((b) => b.id === popoverId)) { renderPopover(); positionPopover(); } else closePopover(true);
  }
}

function openPopover(id) {
  const bf = getButterfly(id);
  if (!bf || !state.dock.includes(id)) return;
  if (popoverId === id) { closePopover(); return; }
  popoverId = id;
  sfx.unlock(); sfx.open();
  els.popover.hidden = false;
  renderPopover();
  positionPopover();
  $$('.dock-slot.filled', els.dockSlots).forEach((s) => s.classList.toggle('active', s.dataset.id === id));
}

function closePopover(silent = false) {
  if (popoverId == null && els.popover.hidden) return;
  popoverId = null;
  els.popover.hidden = true;
  els.popover.innerHTML = '';
  $$('.dock-slot.active', els.dockSlots).forEach((s) => s.classList.remove('active'));
  if (!silent) sfx.close();
}

function positionPopover() {
  if (!popoverId || els.popover.hidden) return;
  const pop = els.popover;
  if (window.innerWidth <= 760) {
    pop.style.left = '10px'; pop.style.top = '70px'; pop.style.bottom = 'auto';
    return;
  }
  pop.style.left = '0px'; pop.style.top = 'auto'; pop.style.bottom = '120px';
  const slot = $(`.dock-slot.filled[data-id="${popoverId}"]`, els.dockSlots);
  const pr = pop.getBoundingClientRect();
  let left = window.innerWidth / 2 - pr.width / 2;
  if (slot) {
    const r = slot.getBoundingClientRect();
    left = r.left + r.width / 2 - pr.width / 2;
  }
  left = Math.max(12, Math.min(window.innerWidth - pr.width - 12, left));
  pop.style.left = `${Math.round(left)}px`;
  const dockRect = els.dock.getBoundingClientRect();
  pop.style.bottom = `${Math.max(12, Math.round(window.innerHeight - dockRect.top + 14))}px`;
}

function renderPopover() {
  if (!popoverId) return;
  const bf = getButterfly(popoverId);
  if (!bf) { closePopover(true); return; }
  const sp = getSpecies(bf), rarity = getRarity(bf), stats = getStats(bf), xp = xpInfo(bf);
  const isOut = state.companionId === bf.id;
  const full = bf.energy >= 100;
  const noNectar = state.nectar < FEED_COST;
  const feedDisabled = full || noNectar;
  const goldenCount = state.goldenNectar;
  const goldenXp = goldenNectarXp(state.dimension);
  const goldenDisabled = goldenCount <= 0;
  const goldenTitle = goldenCount <= 0
    ? 'No Golden Nectar — greet honeybees or dragonflies in the meadow to collect some'
    : `Grants +${goldenXp} XP and +${GOLDEN_NECTAR_BOND} bond — no regular nectar or energy needed`;
  const goldenLabel = `✨ Golden Nectar <span style="opacity:.65">· +${goldenXp} XP · ${goldenCount} left</span>`;
  const feedXpNow = feedXp(state.dimension);
  const feedLabel = full ? 'Full of nectar' : `🍯 Feed Nectar <span style="opacity:.65">· ${FEED_COST}</span>`;
  const feedTitle = full ? 'Already full of energy' : noNectar ? 'Not enough nectar — win a duel or catch a wild critter first' : `Restores 30 energy, +${feedXpNow} XP and +5 bond`;
  const setOutIcon = sp.kind === 'snail' ? '🐌' : sp.kind === 'dragonfly' ? '🪰' : sp.kind === 'bee' ? '🐝' : '🦋';
  const besideLine = sp.kind === 'snail'
    ? 'Crawling beside you in the meadow — and first in line for duels.'
    : sp.kind === 'dragonfly'
      ? 'Zooming beside you in the meadow — and first in line for duels.'
      : sp.kind === 'bee'
        ? 'Buzzing beside you in the meadow — and first in line for duels.'
        : 'Fluttering beside you in the meadow — and first in line for duels.';
  els.popover.className = `bf-popover rarity-${bf.rarity}`;
  els.popover.innerHTML = `
    <button class="pop-close" type="button" aria-label="Close" data-pop-close>×</button>
    <div class="pop-head">
      <div class="pop-portrait"><canvas id="pop-canvas"></canvas></div>
      <div>
        <div class="pop-title">${sp.name}</div>
        <div class="pop-latin">${sp.latin}</div>
        <div class="pop-badges"><span class="rarity-badge rarity-${bf.rarity}">${rarity.name}</span><span class="lv-chip">Lv. ${bf.level}</span>${isOut ? '<span class="avi-tag out">Set out</span>' : ''}</div>
      </div>
    </div>
    <div class="pop-bars">
      ${energyBarHTML(bf)}
      <div class="pop-bar-row"><span class="pop-bar-label">✦ Experience</span><div class="bar-track"><div class="bar-fill xp" style="width:${xp.pct}%"></div></div><span class="pop-bar-val">${xp.xp} / ${xp.need}</span></div>
      <div class="pop-bar-row"><span class="pop-bar-label"><span class="pop-heart">♥</span> Bond</span><div class="bar-track"><div class="bar-fill bond" style="width:${bf.bond}%"></div></div><span class="pop-bar-val">${bf.bond} / 100</span></div>
    </div>
    <div class="pop-stats">
      <div class="pop-stat"><small>${STAT_LABELS.hp}</small><strong>${stats.hp}</strong></div>
      <div class="pop-stat"><small>${STAT_LABELS.atk}</small><strong>${stats.atk}</strong></div>
      <div class="pop-stat"><small>${STAT_LABELS.def}</small><strong>${stats.def}</strong></div>
      <div class="pop-stat"><small>${STAT_LABELS.spd}</small><strong>${stats.spd}</strong></div>
      <div class="pop-stat"><small>${STAT_LABELS.evasion}</small><strong>${stats.evasion}</strong></div>
    </div>
    <div class="pop-actions">
      <button class="btn btn-gold btn-feed" type="button" data-pop-action="feed" ${feedDisabled ? 'disabled' : ''} title="${feedTitle}">${feedLabel}</button>
      <button class="btn btn-golden pop-golden" type="button" data-pop-action="golden-feed" ${goldenDisabled ? 'disabled' : ''} title="${goldenTitle}">${goldenLabel}</button>
      <button class="btn btn-primary" type="button" data-pop-action="companion">${isOut ? '🏡 Call Back' : `${setOutIcon} Set Out`}</button>
      <button class="btn btn-ghost" type="button" data-pop-action="dock">To Aviary</button>
      <button class="btn btn-release pop-release" type="button" data-pop-action="release" title="Set ${sp.name} free to make room in the 100-critter collection">🕊️ Release</button>
    </div>
    <p class="pop-note">${isOut ? besideLine : `Dueling costs ${BATTLE_ENERGY} energy. Feed with nectar to restore ${FEED_ENERGY} energy, +${feedXpNow} XP and +${FEED_BOND} bond.`} Golden Nectar from honeybees and dragonflies grants +${goldenXp} XP here (20% more each new dimension — +${goldenNectarXp(1)} in D1, +${goldenNectarXp(2)} in D2, +${goldenNectarXp(3)} in D3, ...). No level cap (${formatLevelCap()}). Collection ${state.collection.length}/${COLLECTION_MAX}.</p>`;
  const c = $('#pop-canvas', els.popover);
  if (c) renderPortrait(c, bf, { fill: 0.92, offsetY: -2, sparkles: rarity.sparkle > 0 ? rarity.sparkle * 4 : 0, time: 1.15 });
}

function handlePopAction(action, id, btn = null) {
  const bf = getButterfly(id);
  if (!bf) return;
  const sp = getSpecies(bf);
  if (action === 'release') {
    if (!btn) return;
    if (btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1';
      btn.classList.add('armed');
      btn.textContent = 'Click again to release';
      setTimeout(() => {
        if (btn.isConnected && btn.dataset.confirm === '1') {
          btn.dataset.confirm = '0'; btn.classList.remove('armed'); btn.textContent = '🕊️ Release';
        }
      }, 3200);
      return;
    }
    const res = releaseButterfly(id);
    if (res.ok) {
      closePopover(true);
      sfx.release();
      const backLine = sp.kind === 'snail' ? 'crawled back into the meadow' : sp.kind === 'dragonfly' ? 'darted back into the meadow' : sp.kind === 'bee' ? 'buzzed back into the meadow' : 'fluttered back into the meadow';
      showToast(`${sp.name} ${backLine}. Collection ${state.collection.length}/${COLLECTION_MAX}.`, '', '🕊️');
    }
    return;
  }
  if (action === 'feed') {
    const res = feedButterfly(id);
    if (!res.ok) {
      if (res.reason === 'nectar') showToast('Not enough nectar! Win a duel or catch a wild critter to earn more.', 'warn', '🍯');
      else if (res.reason === 'full') showToast(`${sp.name} is already full of nectar.`, '', '😌');
      return;
    }
    sfx.feed();
    showToast(`+${res.energyGained} energy · +${res.xpGain} XP · +${FEED_BOND_DISPLAY} bond`, 'good', '🍯');
    if (res.levelUps > 0) {
      sfx.levelUp();
      showToast(`Level up! ${sp.name} reached Lv. ${res.newLevel}.`, 'gold', '✨');
    }
    const bar = $('.bar-fill.energy', els.popover);
    bar?.parentElement?.classList.add('pop-feed-flash');
    return;
  }
  if (action === 'golden-feed') {
    const res = feedGoldenNectar(id);
    if (!res.ok) {
      if (res.reason === 'none') showToast('No Golden Nectar! Greet honeybees or dragonflies in the meadow to collect some.', 'warn', '✨');
      return;
    }
    sfx.feed();
    showToast(`Golden Nectar: +${res.xpGain} XP · +${res.bondGain} bond`, 'good', '✨');
    if (res.levelUps > 0) {
      sfx.levelUp();
      showToast(`Level up! ${sp.name} reached Lv. ${res.newLevel}.`, 'gold', '✨');
    }
    const xpBar = $('.bar-fill.xp', els.popover);
    xpBar?.parentElement?.classList.add('pop-feed-flash');
    return;
  }
  if (action === 'companion') {
    const result = toggleCompanion(id);
    if (result) {
      sfx.setOut();
      const outLine = sp.kind === 'snail' ? 'crawls out beside you!' : sp.kind === 'dragonfly' ? 'zips out beside you!' : sp.kind === 'bee' ? 'buzzes out beside you!' : 'flutters out beside you!';
      showToast(`${sp.name} ${outLine}`, 'good', sp.art.icon);
    }
    else { sfx.recall(); showToast(`${sp.name} settled back into the dock.`, '', '🏡'); }
    return;
  }
  if (action === 'dock') {
    const res = toggleDock(id);
    if (res.ok) {
      closePopover(true);
      sfx.recall();
      showToast(`${sp.name} moved to your aviary.`, '', '🏡');
    }
  }
}

// ===========================================================================
// Approach prompt
// ===========================================================================
function renderApproachPrompt(info) {
  const el = els.prompt;
  if (!info || !started || activeModal || activeBattle) {
    el.hidden = true; el.innerHTML = '';
    return;
  }
  if (info.kind === 'friend' && info.special) {
    const sp = SPECIES_BY_ID[info.speciesId];
    const rarity = RARITIES[info.rarity];
    if (!sp || !rarity) { el.hidden = true; return; }
    el.innerHTML = `<button class="approach-btn rarity-${info.rarity}" type="button" aria-label="Approach special ${sp.name}">
      <span class="prompt-emoji">${sp.art.icon}</span>
      <span class="prompt-name">${sp.name}</span>
      <span class="prompt-sub">${KIND_LABEL[sp.kind]} · ${rarity.name} · Lv. ${info.level}</span>
      <span class="prompt-key">E</span>
      <span class="prompt-go">Approach</span>
    </button>`;
    el.hidden = false;
    el.querySelector('button').addEventListener('click', () => {
      if (started && !activeModal && !activeBattle) openEncounter(info.id);
    });
    return;
  }
  if (info.kind === 'friend') {
    const meta = FRIEND_META[info.friendKind];
    if (!meta) { el.hidden = true; return; }
    el.innerHTML = `<button class="approach-btn friend-prompt" type="button" aria-label="${meta.action} to the ${meta.name.toLowerCase()}">
      <span class="prompt-emoji">${meta.emoji}</span>
      <span class="prompt-name">${meta.name}</span>
      <span class="prompt-sub">${meta.sub}</span>
      <span class="prompt-key">E</span>
      <span class="prompt-go">${meta.action}</span>
    </button>`;
    el.hidden = false;
    el.querySelector('button').addEventListener('click', () => {
      if (started && !activeModal && !activeBattle) greetFriend(info.id);
    });
    return;
  }
  if (info.kind === 'pupa') {
    const spot = { plant: 'leafy plant', flower: 'flower drift', tree: 'tree' }[info.spotType] || 'leafy plant';
    const pupaWord = SPECIES_BY_ID[info.speciesId]?.kind === 'moth' ? 'Cocoon' : 'Chrysalis';
    el.innerHTML = `<button class="approach-btn pupa-prompt" type="button" aria-label="Investigate hidden ${pupaWord.toLowerCase()}">
      <span class="prompt-emoji">✨</span>
      <span class="prompt-name">Hidden ${pupaWord}</span>
      <span class="prompt-sub">Tucked under a ${spot}</span>
      <span class="prompt-key">E</span>
      <span class="prompt-go">Investigate</span>
    </button>`;
    el.hidden = false;
    el.querySelector('button').addEventListener('click', () => {
      if (started && !activeModal && !activeBattle) collectHiddenPupa(info.id);
    });
    return;
  }
  const sp = SPECIES_BY_ID[info.speciesId];
  const rarity = RARITIES[info.rarity];
  if (info.kind === 'caterpillar') {
    el.innerHTML = `<button class="approach-btn cat-prompt rarity-${info.rarity}" type="button" aria-label="Pick up ${sp.name} caterpillar">
      <span class="prompt-emoji">🐛</span>
      <span class="prompt-name">${sp.name}</span>
      <span class="prompt-sub">Caterpillar · ${KIND_LABEL[sp.kind]} · ${rarity.name}</span>
      <span class="prompt-key">E</span>
      <span class="prompt-go">Pick up</span>
    </button>`;
    el.hidden = false;
    el.querySelector('button').addEventListener('click', () => {
      if (started && !activeModal && !activeBattle) pickupCaterpillar(info.id);
    });
    return;
  }
  el.innerHTML = `<button class="approach-btn rarity-${info.rarity}" type="button" aria-label="Approach wild ${sp.name}">
    <span class="prompt-gem"></span>
    <span class="prompt-name">${sp.name}</span>
    <span class="prompt-sub">${KIND_LABEL[sp.kind]} · ${info.calmed ? 'Calmed · ' : ''}${rarity.name} · Lv. ${info.level}</span>
    <span class="prompt-key">E</span>
    <span class="prompt-go">Approach</span>
  </button>`;
  el.hidden = false;
  el.querySelector('button').addEventListener('click', () => {
    if (started && !activeModal && !activeBattle) openEncounter(info.id);
  });
}

function hidePrompt() {
  if (!els.prompt) return;
  els.prompt.hidden = true;
  els.prompt.innerHTML = '';
}

// ===========================================================================
// Wild caterpillar pickup
// ===========================================================================
function pickupCaterpillar(catId) {
  if (!started || activeModal || activeBattle) return;
  const agent = world.caterpillars.get(catId);
  if (!agent) return;
  const critter = agent.critter;
  activeModal = { type: 'caterpillar-result', loop: null };
  world.setInputEnabled(false);
  world.pause();
  hidePrompt();
  closePopover(true);
  sfx.unlock();
  world.removeCaterpillar(catId);
  noteCaterpillarRemoved();
  const item = addWildCaterpillar(critter);
  sfx.pickup();
  showCaterpillarResult(item);
}

function showCaterpillarResult(item) {
  const sp = SPECIES_BY_ID[item.speciesId], rarity = RARITIES[sp.rarity];
  const pupa = sp.kind === 'moth' ? 'cocoon' : 'chrysalis';
  const itemDim = clampDimension(item.dimension ?? 1);
  const [lo, hi] = wildLevelRange(sp.rarity, itemDim);
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal result-modal rarity-${sp.rarity}" role="dialog" aria-modal="true" aria-label="Caterpillar collected">
        <div class="result-badge">🐛 Caterpillar collected</div>
        <canvas class="result-portrait cat-result" id="cat-result-portrait"></canvas>
        <h2>${sp.name} caterpillar</h2>
        <p>A wiggly little ${sp.name} caterpillar! It's munching on <b>${sp.host}</b>. Take it to the Nursery and feed it leaves — after ${FEEDS_TO_PUPATE} meals it will form a ${pupa}, then emerge on its own as a ${sp.kind} at a random level (Lv. ${lo}–${hi} in Dimension ${itemDim}).</p>
        <div class="result-chips">
          <span class="result-chip">${rarity.name}</span>
          <span class="result-chip">Adult form<b>${KIND_LABEL[sp.kind]}</b></span>
          <span class="result-chip">Emerges at<b>Lv. ${lo}–${hi}</b></span>
          <span class="result-chip">Host plant<b>${sp.host}</b></span>
          <span class="result-chip">Meals to pupate<b>${FEEDS_TO_PUPATE}</b></span>
        </div>
        <div class="result-actions">
          <button class="btn btn-gold" type="button" id="cat-nursery-btn">🐛 Take me to the Nursery</button>
          <button class="btn btn-ghost" type="button" data-close-modal>Keep exploring</button>
        </div>
      </div>
    </div>`;
  const c = $('#cat-result-portrait');
  if (c) renderCaterpillarPortrait(c, item, { width: 260, height: 190, fill: 0.96, time: 1.4 });
  const backdrop = $('[data-backdrop]', els.modalRoot);
  const closeToMeadow = (openAviaryAfter = false) => {
    sfx.click();
    closeModal(true);
    if (openAviaryAfter) openAviary('nursery');
    else setTimeout(flushEmergenceCelebrations, 320);
  };
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeToMeadow(); });
  $('[data-close-modal]', backdrop)?.addEventListener('click', () => closeToMeadow());
  $('#cat-nursery-btn', backdrop)?.addEventListener('click', () => closeToMeadow(true));
}

// ===========================================================================
// Hidden chrysalises & friendly locals
// ===========================================================================
function collectHiddenPupa(pupaId) {
  if (!started || activeModal || activeBattle) return;
  const agent = world.hiddenPupae.get(pupaId);
  if (!agent) return;
  const pupa = { ...agent.pupa };
  const spotType = agent.spot.type;
  activeModal = { type: 'pupa-result', loop: null };
  world.setInputEnabled(false);
  world.pause();
  hidePrompt();
  closePopover(true);
  sfx.unlock();
  world.removeHiddenPupa(pupaId);
  notePupaRemoved();
  const item = addFoundChrysalis(pupa);
  if (!item) { closeModal(true); return; }
  sfx.foundPupa();
  showPupaResult(item, spotType);
}

function showPupaResult(item, spotType) {
  const sp = SPECIES_BY_ID[item.speciesId], rarity = RARITIES[sp.rarity];
  const pupa = sp.kind === 'moth' ? 'cocoon' : 'chrysalis';
  const secs = Math.max(1, Math.ceil((item.readyAt - Date.now()) / 1000));
  const full = state.collection.length >= COLLECTION_MAX;
  const spotLabel = { plant: 'a leafy nook', flower: 'a flower drift', tree: 'a tree' }[spotType] || 'a plant';
  const itemDim = clampDimension(item.dimension ?? 1);
  const [lo, hi] = wildLevelRange(sp.rarity, itemDim);
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal result-modal rarity-${sp.rarity}" role="dialog" aria-modal="true" aria-label="Hidden chrysalis found">
        <div class="result-badge">✨ Hidden find</div>
        <canvas class="result-portrait" id="pupa-result-portrait"></canvas>
        <h2>A ${sp.name} ${pupa}!</h2>
        <p>Tucked under <b>${spotLabel}</b> — no wonder it was hiding! It's already pupated and should open in about <b>${secs} seconds</b>. ${full
          ? `<b>Your collection is full (${COLLECTION_MAX}/${COLLECTION_MAX})</b>, so it will wait safely in the Nursery — release a critter from your Aviary and this ${pupa} will open right away.`
          : `It will wait safely in the Nursery until it emerges as a ${KIND_LABEL[sp.kind].toLowerCase()} at a random level and joins your collection.`}</p>
        <div class="result-chips">
          <span class="result-chip">${sp.kind === 'moth' ? 'Moth cocoon' : 'Butterfly chrysalis'}</span>
          <span class="result-chip">${rarity.name}</span>
          <span class="result-chip">Emerges at<b>Lv. ${lo}–${hi}</b></span>
          <span class="result-chip">Host plant<b>${sp.host}</b></span>
        </div>
        <div class="result-actions">
          <button class="btn btn-gold" type="button" id="pupa-nursery-btn">✨ Take it to the Nursery</button>
          <button class="btn btn-ghost" type="button" data-close-modal>Keep exploring</button>
        </div>
      </div>
    </div>`;
  const c = $('#pupa-result-portrait');
  if (c) renderChrysalisPortrait(c, item, { width: 250, height: 210, fill: 0.92, time: 1.4 });
  const backdrop = $('[data-backdrop]', els.modalRoot);
  const closeToMeadow = (openNursery = false) => {
    sfx.click();
    closeModal(true);
    if (openNursery) openAviary('nursery');
    else setTimeout(flushEmergenceCelebrations, 320);
  };
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeToMeadow(); });
  $('[data-close-modal]', backdrop)?.addEventListener('click', () => closeToMeadow());
  $('#pupa-nursery-btn', backdrop)?.addEventListener('click', () => closeToMeadow(true));
}

function greetFriend(friendId) {
  if (!started || activeModal || activeBattle) return;
  const f = world.friends.get(friendId);
  if (!f) return;
  if (f.special) { openEncounter(friendId); return; }
  const meta = FRIEND_META[f.kind];
  sfx.unlock();
  closePopover(true);
  const res = f.interact(performance.now());
  if (!res.ok) {
    sfx.click();
    const wait = Math.max(1, Math.ceil(res.wait / 1000));
    showToast(`${meta.name} is busy right now — try again in ${wait}s.`, '', meta.emoji);
    return;
  }
  const gift = giftFromFriend(f.kind);
  if (!gift.ok) return;
  const bits = [];
  if (gift.given.nectar) bits.push(`+${gift.given.nectar} nectar`);
  if (gift.given.leaves) bits.push(`+${gift.given.leaves} ${gift.given.leaves === 1 ? 'leaf' : 'leaves'}`);
  if (gift.given.goldenNectar) bits.push(`+${gift.given.goldenNectar} Golden Nectar ✨`);
  if (gift.given.bait) bits.push(`+${gift.given.bait} Sweet Bait 🍬`);
  sfx.greet(f.kind);
  let line;
  if (f.kind === 'bee') line = bits.length ? `The honeybee shares a drop of golden nectar! ${bits.join(' · ')}` : 'The honeybee buzzes a happy thank-you!';
  else if (f.kind === 'snail') line = bits.length ? `The snail nudges a fresh leaf and a pinch of sweet bait your way! ${bits.join(' · ')}` : 'The snail wiggles its eyestalks happily!';
  else line = bits.length ? `The dragonfly zips a joyful loop and leaves nectar, a leaf and a drop of Golden Nectar! ${bits.join(' · ')}` : 'The dragonfly zips a joyful loop around you!';
  showToast(line, 'good', meta.emoji);
}

// ===========================================================================
// Toasts
// ===========================================================================
function showToast(text, variant = '', emoji = '') {
  if (!els.toastStack) return;
  const el = document.createElement('div');
  el.className = `toast ${variant}`;
  if (emoji) {
    const e = document.createElement('span');
    e.className = 'toast-emoji';
    e.textContent = emoji;
    el.appendChild(e);
  }
  const t = document.createElement('span');
  t.textContent = text;
  el.appendChild(t);
  els.toastStack.appendChild(el);
  while (els.toastStack.children.length > 3) els.toastStack.firstElementChild.remove();
  setTimeout(() => el.remove(), 3500);
}

// ===========================================================================
// Encounter modal
// ===========================================================================
function stopActiveLoop() {
  if (activeModal?.loop) { activeModal.loop.stop(); activeModal.loop = null; }
}

function currentEncounterWild() {
  if (!activeModal || activeModal.type !== 'encounter') return null;
  const w = world.wilds.get(activeModal.wildId);
  if (w) return w.wild;
  const f = world.friends.get(activeModal.wildId);
  return f?.special ? f.wild : null;
}

function encounterTargetWild(wildId) {
  const w = world.wilds.get(wildId);
  if (w) return w.wild;
  const f = world.friends.get(wildId);
  return f?.special ? f.wild : null;
}

function openEncounter(wildId) {
  if (!started || activeModal || activeBattle) return;
  const wild = encounterTargetWild(wildId);
  if (!wild) return;
  closePopover(true);
  hidePrompt();
  world.setInputEnabled(false);
  world.pause();
  markSeen(wild.speciesId);
  sfx.open();
  activeModal = { type: 'encounter', wildId, loop: null, catching: false, sendoutOpen: false };
  renderEncounter();
}

function encounterUnlocked(wild) {
  return catchChance(wild, wild.calmed);
}

function renderEncounter() {
  const wild = currentEncounterWild();
  if (!wild) { closeModal(); return; }
  stopActiveLoop();
  const sp = getSpecies(wild), rarity = getRarity(wild);
  const stats = wild.stats || getStats(wild);
  const calmed = wild.calmed;
  const baited = Boolean(wild.baited);
  const chance = encounterUnlocked(wild);
  const baseChance = catchChance(wild, false, false);
  const preBaitChance = catchChance(wild, calmed, false);
  const baitChance = catchChance(wild, calmed, true);
  const baitCount = state.bait;
  const baitDisabled = baited || baitCount <= 0 || state.collection.length >= COLLECTION_MAX;
  const baitTitle = baited
    ? 'Sweet Bait is already working'
    : baitCount <= 0
      ? 'No Sweet Bait — greet garden snails in the meadow to collect more'
      : state.collection.length >= COLLECTION_MAX
        ? `Collection full (${state.collection.length}/${COLLECTION_MAX}) — release a critter to make room`
        : `Scatter Sweet Bait to raise catch chance to ${Math.round(baitChance * 100)}% without needing a duel win`;
  const dock = getDock();
  const atCap = state.collection.length >= COLLECTION_MAX;
  const m = activeModal;

  const statsHTML = ['hp', 'atk', 'def', 'spd', 'evasion'].map((key) => `
    <div class="stat-card"><small>${STAT_LABELS[key]}</small><strong>${stats[key]}</strong><div class="stat-bar"><span style="width:${statPct(key, stats[key])}%"></span></div></div>`).join('');

  let panelHTML;
  if (m.sendoutOpen) {
    let listHTML;
    if (!dock.length) {
      listHTML = `<div class="sendout-empty">Your dock is empty! Catch a wild critter or raise one from a caterpillar first, then you can send it out to duel. Or catch this ${sp.name} right now — its catch chance is above.</div>`;
    } else {
      listHTML = `<div class="sendout-list">${dock.map((bf) => {
        const bsp = getSpecies(bf), br = getRarity(bf);
        const tired = bf.energy < BATTLE_ENERGY;
        const s = getStats(bf);
        return `<button class="fighter-option rarity-${bf.rarity}${tired ? ' tired' : ''}" type="button" data-fighter="${bf.id}" ${tired ? 'disabled' : ''}>
          <span class="fo-portrait"><canvas data-fighter-portrait="${bf.id}"></canvas></span>
          <span class="fo-info"><span class="fo-name">${bsp.name}</span><span class="fo-meta"><span>${br.name} · Lv. ${bf.level}</span><span class="fo-energy${bf.energy < 30 ? ' low' : ''}">⚡ ${bf.energy}/100${tired ? ' — too tired' : ''}</span><span>ATK ${s.atk} · DEF ${s.def}</span></span></span>
          <span class="fo-go">${tired ? 'Needs nectar' : 'Duel'}</span>
        </button>`;
      }).join('')}</div>`;
    }
    const anyTired = dock.length > 0 && dock.every((b) => b.energy < BATTLE_ENERGY);
    panelHTML = `
      <div class="sendout-panel">
        <div class="sendout-head">
          <div><strong>Send out a critter</strong><small>${anyTired ? 'Everyone is worn out — feed some nectar from your dock first.' : `Choose a fighter from your dock. Dueling costs ${BATTLE_ENERGY} energy.`}</small></div>
          <button class="link-btn" type="button" data-sendout-back>← Back</button>
        </div>
        ${listHTML}
      </div>`;
  } else {
    const baitHTML = baited ? '' : `<button class="btn btn-baited bait-btn" id="enc-bait-btn" type="button" ${baitDisabled ? 'disabled' : ''} title="${baitTitle}"><span>🍬 Scatter Sweet Bait</span><span class="btn-sub">${baitCount > 0 ? `${Math.round(preBaitChance * 100)}% → ${Math.round(baitChance * 100)}% · ${baitCount} left` : 'none left — garden snails share more'}</span></button>`;
    panelHTML = `
      ${baitHTML}
      <div class="encounter-actions">
        <button class="btn btn-gold btn-catch" id="enc-catch-btn" type="button" ${atCap ? 'disabled' : ''}><span>${sp.art.icon} Catch</span><span class="btn-sub">${atCap ? `Collection full (${COLLECTION_MAX}/${COLLECTION_MAX})` : `${Math.round(chance * 100)}% chance`}</span></button>
        <button class="btn btn-secondary" id="enc-sendout-btn" type="button"><span>⚔️ Send Out</span><span class="btn-sub">duel with your dock</span></button>
        <button class="btn btn-ghost" id="enc-leave-btn" type="button">Leave</button>
      </div>`;
  }

  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal encounter-modal rarity-${wild.rarity}" role="dialog" aria-modal="true" aria-label="Wild ${sp.name} ${KIND_LABEL[sp.kind].toLowerCase()}">
        <button class="modal-close" type="button" aria-label="Leave encounter" data-close-modal>×</button>
        <div class="encounter-art">
          <div class="art-caption">Wild ${KIND_LABEL[sp.kind].toLowerCase()} encounter</div>
          <div class="art-hint">${calmed || baited ? `${calmed ? '<span class="calmed-pill">✦ Calmed</span>' : ''}${baited ? '<span class="baited-pill">🍬 Baited</span>' : ''}` : 'New arrival'}</div>
          <div class="net-swoosh" aria-hidden="true"></div>
          <canvas id="encounter-portrait"></canvas>
          <div class="art-badges">
            <span class="rarity-badge rarity-${wild.rarity}">${rarity.name}</span>
            <span class="lv-chip">Lv. ${wild.level}</span>
          </div>
        </div>
        <div class="encounter-info">
          <div class="eyebrow">A wild ${KIND_LABEL[sp.kind].toLowerCase()} appears · ${rarity.name}${(wild.dimension || state.dimension) > 1 ? ` · Dimension ${wild.dimension || state.dimension}` : ''}</div>
          <h2>${sp.name}<span class="latin">${sp.latin}</span></h2>
          <p class="desc">${sp.desc}</p>
          <div class="fact-line"><span class="fact-star">✦</span><span>${sp.fact}</span></div>
          <div class="enc-stats">${statsHTML}</div>
          <div class="catch-box">
            <span class="catch-ico">${sp.art.icon}</span>
            <div class="catch-copy">
              <strong>Catch chance ${calmed ? '<span class="calmed-pill">✦ Calmed bonus</span>' : ''}${baited ? '<span class="baited-pill">🍬 Baited bonus</span>' : ''}</strong>
              <small>${atCap ? `Collection full (${state.collection.length}/${COLLECTION_MAX}) — release a critter from the Aviary to make room. You can still Send Out a fighter to duel it!` : baited ? `Sweet Bait is working! Catch chance ${Math.round(preBaitChance * 100)}% → ${Math.round(chance * 100)}%.` : calmed ? `Calmed specimens are off guard: ${Math.round(baseChance * 100)}% → ${Math.round(chance * 100)}%.` : `Rarer ${KIND_LABEL[sp.kind].toLowerCase()} specimens are harder to catch. Win a duel to calm it, or scatter 🍬 Sweet Bait to make it much easier (${baitCount} left).`}</small>
            </div>
            <span class="catch-pct">${Math.round(chance * 100)}%</span>
          </div>
          ${panelHTML}
        </div>
      </div>
    </div>`;

  // portrait loop
  const canvas = $('#encounter-portrait');
  if (canvas) {
    const loop = new PortraitLoop(canvas, () => currentEncounterWild(), { fill: 0.9, glow: rarity.sparkle > 0, sparkles: rarity.sparkle > 0 ? rarity.sparkle * 5 : 0 });
    loop.start();
    m.loop = loop;
    m.encounterEl = $('.encounter-modal');
  }
  // fighter mini portraits
  $$('[data-fighter-portrait]').forEach((c) => {
    const bf = getButterfly(c.dataset.fighterPortrait);
    if (bf) renderPortrait(c, bf, { fill: 0.92, offsetY: -2, sparkles: 0, time: 0.8 });
  });

  // events
  const modal = $('.encounter-modal', els.modalRoot);
  const backdrop = $('[data-backdrop]', els.modalRoot);
  $('[data-close-modal]', modal)?.addEventListener('click', () => closeModal());
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) leaveEncounter(); });
  $('#enc-leave-btn', modal)?.addEventListener('click', () => leaveEncounter());
  $('#enc-bait-btn', modal)?.addEventListener('click', onBaitAttempt);
  $('#enc-catch-btn', modal)?.addEventListener('click', onCatchAttempt);
  $('#enc-sendout-btn', modal)?.addEventListener('click', () => {
    if (activeModal?.type !== 'encounter') return;
    sfx.click();
    activeModal.sendoutOpen = true;
    renderEncounter();
  });
  $('[data-sendout-back]', modal)?.addEventListener('click', () => {
    if (activeModal?.type !== 'encounter') return;
    sfx.click();
    activeModal.sendoutOpen = false;
    renderEncounter();
  });
  $$('.fighter-option', modal).forEach((opt) => {
    opt.addEventListener('click', () => startBattleFromEncounter(opt.dataset.fighter));
  });
}

function leaveEncounter() {
  if (!activeModal || activeModal.type !== 'encounter') return;
  sfx.close();
  closeModal();
}

function onBaitAttempt() {
  const m = activeModal;
  if (!m || m.type !== 'encounter' || m.catching) return;
  const wild = currentEncounterWild();
  if (!wild || wild.baited) return;
  if (state.collection.length >= COLLECTION_MAX) {
    sfx.click();
    showToast(`Collection full (${state.collection.length}/${COLLECTION_MAX}) — release a critter from the Aviary first.`, 'warn', '🪹');
    return;
  }
  const before = catchChance(wild, wild.calmed, false);
  const res = spendBait();
  if (!res.ok) {
    sfx.click();
    showToast('No Sweet Bait! Greet garden snails in the meadow to collect more.', 'warn', '🍬');
    renderEncounter();
    return;
  }
  wild.baited = true;
  const after = catchChance(wild, wild.calmed);
  sfx.click();
  showToast(`Sweet Bait scattered! Catch chance ${Math.round(before * 100)}% → ${Math.round(after * 100)}%.`, 'good', '🍬');
  renderEncounter();
}

function onCatchAttempt() {
  const m = activeModal;
  if (!m || m.type !== 'encounter' || m.catching) return;
  const wild = currentEncounterWild();
  if (!wild) return;
  if (state.collection.length >= COLLECTION_MAX) {
    sfx.click();
    showToast(`Collection full (${state.collection.length}/${COLLECTION_MAX}) — release a critter from the Aviary first.`, 'warn', '🪹');
    return;
  }
  m.catching = true;
  sfx.unlock();
  sfx.whoosh();
  const modal = m.encounterEl || $('.encounter-modal', els.modalRoot);
  modal?.classList.add('catching');
  const catchBtn = $('#enc-catch-btn', els.modalRoot);
  if (catchBtn) {
    catchBtn.disabled = true;
    catchBtn.innerHTML = `<span class="net-spin">${getSpecies(wild).art.icon}</span><span class="btn-sub">Swinging the net…</span>`;
  }
  const swBtn = $('#enc-sendout-btn', els.modalRoot);
  const lvBtn = $('#enc-leave-btn', els.modalRoot);
  if (swBtn) swBtn.disabled = true;
  if (lvBtn) lvBtn.disabled = true;
  const encounterEl = modal;
  setTimeout(() => {
    if (activeModal !== m) return;
    finishCatchAttempt(wild);
  }, 900);
}

function finishCatchAttempt(wild) {
  stopActiveLoop();
  const chance = catchChance(wild, wild.calmed);
  const success = Math.random() < chance;
  if (success) {
    // Re-check the cap: an emergence while the net was swinging may have filled the last slot.
    if (state.collection.length >= COLLECTION_MAX) {
      sfx.click();
      showCollectionFullNotice(wild);
      return;
    }
    const res = addCaught(wild);
    if (res.full) {
      sfx.click();
      showCollectionFullNotice(wild);
      return;
    }
    sfx.catchSuccess();
    removeTargetWild(wild);
    showCatchResult(wild, res, true);
  } else {
    sfx.catchFail();
    removeTargetWild(wild);
    showCatchResult(wild, null, false);
  }
}

function showCollectionFullNotice(wild) {
  activeModal = { type: 'result', wildId: wild.id, loop: null };
  const sp = getSpecies(wild);
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal result-modal cap-modal" role="dialog" aria-modal="true" aria-label="Collection full">
        <div class="result-badge fail">🪹 Aviary full · ${state.collection.length}/${COLLECTION_MAX}</div>
        <div class="cap-emoji">🦋</div>
        <h2>No room in the aviary!</h2>
        <p>${sp.name} is still here, calm and resting under the flowers — but your collection has reached its <b>${COLLECTION_MAX}-critter limit</b>. Release a critter you don't need from the Aviary, then come back and swing the net again.</p>
        <div class="result-actions">
          <button class="btn btn-primary" type="button" id="cap-open-aviary-btn">Open Aviary to release one</button>
          <button class="btn btn-ghost" type="button" data-close-modal>Keep exploring</button>
        </div>
      </div>
    </div>`;
  const backdrop = $('[data-backdrop]', els.modalRoot);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
  $$('[data-close-modal]', backdrop).forEach((b) => b.addEventListener('click', () => { sfx.click(); closeModal(); }));
  $('#cap-open-aviary-btn', backdrop)?.addEventListener('click', () => {
    sfx.click();
    closeModal(true);
    openAviary('aviary');
  });
}

function showCatchResult(wild, res, success) {
  activeModal = { type: 'result', wildId: wild.id, loop: null };
  const sp = getSpecies(wild), rarity = getRarity(wild);
  const kindWord = KIND_LABEL[sp.kind].toLowerCase();
  const caughtLine = sp.kind === 'snail'
    ? 'A lovely find! It cozied into your dock, where you can feed it, set it out, or send it into a duel.'
    : sp.kind === 'dragonfly'
      ? 'A brilliant catch! It zipped straight into your dock, where you can feed it, set it out, or send it into a duel.'
      : sp.kind === 'bee'
        ? 'A sweet catch! It buzzed straight into your dock, where you can feed it, set it out, or send it into a duel.'
        : 'A fine catch! It fluttered straight into your dock, where you can feed it, set it out, or send it into a duel.';
  const escapedLine = sp.kind === 'snail'
    ? `${sp.name} tucked into its shell and slipped off into the damp grass.`
    : sp.kind === 'dragonfly'
      ? `${sp.name} darted off across the pond in a blur of glassy wings.`
      : sp.kind === 'bee'
        ? `${sp.name} buzzed off over the flower drift in a blur of tiny wings.`
        : `${sp.name} gave one indignant flick of its wings and fluttered off over the flowers.`;
  let html;
  if (success) {
    html = `
      <div class="modal result-modal rarity-${wild.rarity}" role="dialog" aria-modal="true" aria-label="${KIND_LABEL[sp.kind]} caught">
        <div class="result-badge">✦ ${res.inDock ? 'New dock' : 'New aviary'} ${kindWord}${res.isNewSpecies ? ' · New species!' : ''}</div>
        <canvas class="result-portrait" id="result-portrait"></canvas>
        <h2>${sp.name} is yours!</h2>
        <p>${res.inDock ? caughtLine : 'Your dock of five is full, so this beauty settled into your aviary. Swap it into the dock any time from the Aviary.'}</p>
        <div class="result-chips">
          <span class="result-chip">${rarity.name}${rarity.sparkle > 0 ? ' ✦' : ''}</span>
          <span class="result-chip">Level<b>${res.butterfly.level}</b></span>
          <span class="result-chip">Energy<b>${res.butterfly.energy}</b></span>
          <span class="result-chip">Catch chance<b>${Math.round(catchChance(wild, wild.calmed) * 100)}%</b></span>
        </div>
        <div class="result-actions">
          <button class="btn btn-primary" type="button" data-close-modal>Keep exploring</button>
          ${res.inDock ? `<button class="btn btn-gold" type="button" id="result-feed-btn">🍯 Feed now</button>` : '<button class="btn btn-secondary" type="button" id="result-aviary-btn">Open Aviary</button>'}
        </div>
      </div>`;
  } else {
    html = `
      <div class="modal result-modal" role="dialog" aria-modal="true" aria-label="${KIND_LABEL[sp.kind]} escaped">
        <div class="result-badge fail">So close</div>
        <canvas class="result-portrait" id="result-portrait"></canvas>
        <h2>It slipped the net!</h2>
        <p>${escapedLine} Rarer specimens wriggle free more often — try calming the next one in a duel or scattering Sweet Bait first. Its catch chance was ${Math.round(catchChance(wild, wild.calmed) * 100)}%.</p>
        <div class="result-actions">
          <button class="btn btn-primary" type="button" data-close-modal>Keep exploring</button>
        </div>
      </div>`;
  }
  els.modalRoot.innerHTML = `<div class="modal-backdrop" data-backdrop>${html}</div>`;
  const c = $('#result-portrait', els.modalRoot);
  if (c) renderPortrait(c, wild, { width: 250, height: 210, fill: 0.9, sparkles: rarity.sparkle > 0 ? rarity.sparkle * 5 : 0, time: 1.6, glow: success && rarity.sparkle > 0 });
  const backdrop = $('[data-backdrop]', els.modalRoot);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
  $$('[data-close-modal]', backdrop).forEach((b) => b.addEventListener('click', () => { sfx.click(); closeModal(); }));
  if (success && res.inDock) {
    $('#result-feed-btn', backdrop)?.addEventListener('click', () => {
      const id = res.butterfly.id;
      closeModal(true);
      openPopover(id);
    });
  } else if (success) {
    $('#result-aviary-btn', backdrop)?.addEventListener('click', () => {
      closeModal(true);
      openAviary('aviary');
    });
  }
}

function startBattleFromEncounter(bfId) {
  if (!activeModal || activeModal.type !== 'encounter' || activeBattle) return;
  const bf = getButterfly(bfId);
  const wild = currentEncounterWild();
  if (!bf || !wild) return;
  const sp = getSpecies(bf);
  const wildSp = getSpecies(wild);
  if (bf.energy < BATTLE_ENERGY) {
    sfx.click();
    showToast(`${sp.name} is too tired to duel. Feed some nectar from your dock first.`, 'warn', '🍯');
    return;
  }
  sfx.unlock();
  if (!spendBattleEnergy(bfId)) return;
  stopActiveLoop();
  activeModal = null;
  els.modalRoot.innerHTML = '';
  hidePrompt();
  world.setInputEnabled(false);
  closePopover(true);
  // Pause the 3D meadow while the 2D duel is on screen — no wasted GPU frames.
  world.pause();
  activeBattle = new Battle(els.battleRoot, {
    player: bf, wild,
    hooks: {
      onWildRemoved: (id, reason) => {
        removeTargetWild(wild);
        if (reason === 'fled') showToast(`${wildSp.name} ${escapeFlavor(wildSp)}.`, 'warn', '🍃');
      },
      onExit: () => {
        activeBattle = null;
        world.resume();
        if (started) world.setInputEnabled(true);
        updateHUD();
        renderDock();
        setTimeout(flushEmergenceCelebrations, 360);
      },
    },
  });
  activeBattle.open();
}

// ===========================================================================
// Modal lifecycle
// ===========================================================================
function closeModal(silent = false) {
  stopActiveLoop();
  if (activeModal?.type === 'duel' && activeModal.live?.session) {
    const session = activeModal.live.session;
    if (liveSession === session) liveSession = null;
    session.destroy();
    activeModal.live = null;
  }
  if (activeModal?.type === 'coop' && coop && !coop.connected) {
    const session = coop.session;
    coop = null;
    coopError = '';
    try { session?.destroy(); } catch (err) { /* ignore */ }
    syncCoopUI();
  }
  activeModal = null;
  els.modalRoot.innerHTML = '';
  hidePrompt();
  if (!silent) sfx.close();
  // Resume the 3D meadow now that no modal is covering it.
  if (!activeModal && !activeBattle) {
    world.resume();
    if (started && !els.modalRoot.innerHTML) world.setInputEnabled(true);
  }
  if (!silent) setTimeout(flushEmergenceCelebrations, 320);
}

// ===========================================================================
// Endless dimensions
// ===========================================================================
function openDimensions() {
  if (!started || activeModal || activeBattle) return;
  if (coop?.connected && coop.role === 'guest') {
    sfx.click();
    showToast(`You're visiting ${coop.remote?.name || 'a friend'}'s meadow — leave the visit first to travel your own dimensions.`, 'warn', '🌍');
    return;
  }
  closePopover(true);
  hidePrompt();
  world.setInputEnabled(false);
  world.pause();
  sfx.open();
  dimensionAlert = false;
  activeModal = { type: 'dimensions', loop: null };
  renderDimensions();
}

function dimensionCardHTML(dim) {
  const theme = dimensionTheme(dim);
  const unlocked = dim <= state.unlockedDimension;
  const isCurrent = dim === state.dimension;
  const [lo] = wildLevelRange('common', dim);
  const [, hi] = wildLevelRange('legendary', dim);
  const unlockLv = unlockLevelForDimension(dim);
  const highest = highestOwnedLevel();
  const progress = unlocked ? 100 : Math.min(100, Math.round((highest / Math.max(1, unlockLv)) * 100));
  let action;
  if (isCurrent) action = '<span class="dimension-here">You are here</span>';
  else if (unlocked) action = `<button class="btn btn-primary dimension-travel" type="button" data-travel="${dim}">Travel</button>`;
  else action = `<span class="dimension-lock">🔒 Reach Lv. ${unlockLv} with any critter</span>`;
  return `<article class="dimension-card${isCurrent ? ' current' : ''}${unlocked ? '' : ' locked'}" style="--card-accent:${theme.accent};--card-deep:${theme.accentDeep};--card-soft:${theme.accentSoft};--card-glow:${theme.accentGlow};--card-swatch:${theme.swatch}">
    <div class="dimension-swatch" aria-hidden="true"><span>${theme.icon}</span></div>
    <div class="dimension-info">
      <div class="dimension-eyebrow">Dimension ${dim}${unlocked ? '' : ' · Locked'}</div>
      <h3>${theme.name}</h3>
      <p>${theme.blurb}</p>
      <div class="dimension-meta">
        <span class="dim-chip">Wild Lv. ${lo}–${hi}</span>
        <span class="dim-chip">Level cap ${formatLevelCap()}</span>
        <span class="dim-chip">Golden Nectar +${goldenNectarXp(dim)} XP</span>
      </div>
      ${unlocked ? '' : `<div class="dimension-progress"><div class="bar-track"><div class="bar-fill xp" style="width:${progress}%"></div></div><small>Highest critter Lv. ${highest} / ${unlockLv}</small></div>`}
    </div>
    <div class="dimension-action">${action}</div>
  </article>`;
}

function renderDimensions() {
  if (!activeModal || activeModal.type !== 'dimensions') return;
  const dim = clampDimension(state.dimension);
  const theme = dimensionTheme(dim);
  const highest = highestOwnedLevel();
  const nextDim = state.unlockedDimension + 1;
  const nextUnlockLv = unlockLevelForDimension(nextDim);
  const nextPct = Math.min(100, Math.round((highest / Math.max(1, nextUnlockLv)) * 100));
  const dims = [];
  for (let d = 1; d <= state.unlockedDimension; d += 1) dims.push(d);
  dims.push(nextDim);
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal dimension-modal" role="dialog" aria-modal="true" aria-label="Dimensions">
        <button class="modal-close" type="button" aria-label="Close dimensions" data-close-modal>×</button>
        <div class="dimension-head">
          <div class="eyebrow">Endless meadow</div>
          <h2>Dimensions</h2>
          <p>You are exploring <b>Dimension ${dim} · ${theme.name}</b>. Each new dimension has its own colour palette and wild critters <b>+${DIMENSION_LEVEL_STEP} levels</b> higher. <b>Golden Nectar grants 20% more XP</b> in every new dimension (+${goldenNectarXp(1)} D1, +${goldenNectarXp(2)} D2, +${goldenNectarXp(3)} D3, ...), while regular feeding and duel XP stay the same. There is <b>no level cap (${formatLevelCap()})</b> — every ${DIMENSION_LEVEL_STEP} levels on your highest critter unlocks the next dimension, forever.</p>
          <div class="dimension-summary">
            <span class="summary-pill">${theme.icon} Current <strong>Dimension ${dim}</strong></span>
            <span class="summary-pill">🌌 Unlocked <strong>${state.unlockedDimension}</strong></span>
            <span class="summary-pill">🏅 Highest critter <strong>Lv. ${highest}</strong></span>
          </div>
          <div class="dimension-next">
            <div class="dimension-next-row"><span>Next unlock: <b>Dimension ${nextDim} · ${dimensionName(nextDim)}</b></span><span>Reach Lv. ${nextUnlockLv} with any critter</span></div>
            <div class="bar-track"><div class="bar-fill xp" style="width:${nextPct}%"></div></div>
          </div>
        </div>
        <div class="dimension-list">${dims.map((d) => dimensionCardHTML(d)).join('')}</div>
        <div class="dimension-foot">Critters can keep levelling forever — <b>level cap ${formatLevelCap()}</b>. Golden Nectar gives <b>+${goldenNectarXp(dim)} XP</b> here and rises 20% each new dimension; every ${DIMENSION_LEVEL_STEP} levels on your highest critter unlocks another dimension.</div>
      </div>
    </div>`;
  const backdrop = $('[data-backdrop]', els.modalRoot);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
  $$('[data-close-modal]', backdrop).forEach((b) => b.addEventListener('click', () => { sfx.click(); closeModal(); }));
  $$('[data-travel]', backdrop).forEach((b) => b.addEventListener('click', () => {
    const target = Number(b.dataset.travel);
    const res = travelToDimension(target);
    if (!res.ok) { sfx.click(); return; }
    sfx.unlock();
    applyDimensionTheme();
    resetWildPopulation();
    closeModal(true);
    updateHUD();
    renderDock();
    const th = dimensionTheme(target);
    const [lo] = wildLevelRange('common', target);
    const [, hi] = wildLevelRange('legendary', target);
    showToast(`Entered Dimension ${target} — ${th.name}! Wild critters are Lv. ${lo}–${hi}.`, 'gold', th.icon);
  }));
}

// ===========================================================================
// Friend Duels — shareable challenge links
// ===========================================================================
function openDuelModal(tab = 'share', challenge = null) {
  if (!started || activeModal || activeBattle) return;
  closePopover(true);
  hidePrompt();
  world.setInputEnabled(false);
  world.pause();
  sfx.open();
  const dock = getDock();
  const companion = getCompanion();
  const shareId = companion && dock.some((b) => b.id === companion.id) ? companion.id : (dock[0]?.id || null);
  const validTab = ['challenge', 'live'].includes(tab) ? tab : 'share';
  activeModal = {
    type: 'duel', loop: null, tab: challenge ? 'challenge' : validTab,
    challenge: challenge || null, shareId, selectedId: null, pasteError: '', inputCode: '',
    live: null, liveHostFighter: null, liveGuestFighter: null, liveJoinCode: '', liveError: '',
  };
  renderDuelModal();
}

function duelOwnedCard(bf, selected, attrName, disabledReason = '') {
  const sp = getSpecies(bf), rarity = getRarity(bf);
  const sparkles = rarity.sparkle > 0 ? rarity.sparkle * 4 : 0;
  const disabled = Boolean(disabledReason);
  const attrs = disabled
    ? `disabled title="${escapeHtml(disabledReason)}"`
    : `title="Choose ${escapeHtml(sp.name)}"`;
  return `<button class="duel-fighter rarity-${bf.rarity}${selected ? ' selected' : ''}${disabled ? ' is-tired' : ''}" type="button" ${attrName}="${escapeHtml(bf.id)}" ${attrs}>
    <span class="duel-fighter-portrait rarity-${bf.rarity}"><canvas data-duel-portrait="${escapeHtml(bf.id)}" data-sparkles="${sparkles}"></canvas></span>
    <span class="duel-fighter-info">
      <strong>${escapeHtml(sp.name)}</strong>
      <small><span class="rarity-text rarity-${bf.rarity}">${rarity.name}</span> · Lv. ${bf.level}</small>
      <small>⚡ ${bf.energy}/100${disabled ? ` · ${escapeHtml(disabledReason)}` : ''}</small>
    </span>
    <span class="duel-pick-mark" aria-hidden="true">${selected ? '✓' : ''}</span>
  </button>`;
}

function renderDuelShare(m, dock) {
  if (!dock.length) {
    return `<div class="duel-empty">Your dock is empty! Move a critter into your dock from the Aviary first, then come back to send a challenge.</div>`;
  }
  if (!m.shareId || !dock.some((b) => b.id === m.shareId)) m.shareId = dock[0].id;
  const bf = getButterfly(m.shareId) || dock[0];
  const sp = getSpecies(bf), rarity = getRarity(bf);
  const code = encodeDuelChallenge(playerName || 'A keeper', bf);
  const link = code ? buildDuelLink(code) : '';
  return `
    <p class="duel-lede">Choose one critter from your dock to send as a challenge. Anyone who opens your link can battle an AI copy of it from anywhere in the world — no server, no accounts, and you don't both need to be online at once.</p>
    <div class="section-title">Your dock · pick a champion</div>
    <div class="duel-fighter-grid">${dock.map((b) => duelOwnedCard(b, b.id === bf.id, 'data-duel-share')).join('')}</div>
    <div class="duel-share-panel">
      <div class="duel-share-head"><span>🎯 Sharing</span><strong>${escapeHtml(playerName || 'A keeper')}'s ${escapeHtml(sp.name)} · Lv. ${bf.level}</strong><span class="rarity-text rarity-${bf.rarity}">${rarity.name}</span></div>
      <label class="duel-field-label" for="duel-link-input">Challenge link — send this to a friend</label>
      <div class="duel-copy-row">
        <input class="duel-copy-input" id="duel-link-input" type="text" readonly value="${escapeHtml(link)}" aria-label="Challenge link" />
        <button class="btn btn-gold duel-copy-btn" type="button" data-duel-copy="link">Copy Link</button>
      </div>
      <label class="duel-field-label" for="duel-code-input">Or share the short challenge code</label>
      <div class="duel-copy-row">
        <input class="duel-copy-input" id="duel-code-input" type="text" readonly value="${escapeHtml(code)}" aria-label="Challenge code" />
        <button class="btn btn-secondary duel-copy-btn" type="button" data-duel-copy="code">Copy Code</button>
      </div>
      <p class="duel-share-note">Challenge matches use the chosen critter's species, level, stats and moves. Your friend picks a fighter from their dock; wins earn nectar, XP and bond, and your critter stays safely in your own meadow.</p>
    </div>`;
}

function renderDuelChallenge(m, dock) {
  const pasteForm = (withLabel) => `
    <form class="duel-paste-form" id="duel-paste-form">
      ${withLabel ? '<label class="duel-field-label" for="duel-paste-input">Friend challenge link or code</label>' : ''}
      <div class="duel-copy-row">
        <input class="duel-copy-input" id="duel-paste-input" type="text" autocomplete="off" spellcheck="false" placeholder="Paste a #duel= link or short code" value="${escapeHtml(m.inputCode || '')}" />
        <button class="btn btn-primary duel-copy-btn" type="submit">Load Challenge</button>
      </div>
      ${m.pasteError ? `<p class="duel-error">${escapeHtml(m.pasteError)}</p>` : ''}
    </form>`;
  if (!m.challenge) {
    return `
      <p class="duel-lede">Battle a friend's critter! Paste the Friend Duel link or short code they sent you, pick a fighter from your dock, and step into the duel ring.</p>
      ${pasteForm(true)}
      <div class="duel-empty duel-hint-box">No challenge loaded yet. Ask a friend to open <b>⚔️ Friend Duel → Share a Challenge</b>, then paste their link or code here.</div>`;
  }
  const ch = m.challenge;
  const c = ch.critter;
  const wild = createWild(c.speciesId, { level: c.level, variance: c.variance, seed: c.seed, id: 'friend_preview' });
  const sp = getSpecies(wild), rarity = getRarity(wild), stats = getStats(wild);
  const owner = escapeHtml(ch.name || 'A friend');
  if (!m.selectedId || !dock.some((b) => b.id === m.selectedId)) {
    const ready = dock.find((b) => b.energy >= BATTLE_ENERGY) || dock[0];
    m.selectedId = ready?.id || null;
  }
  const selected = m.selectedId ? getButterfly(m.selectedId) : null;
  const canFight = Boolean(selected && selected.energy >= BATTLE_ENERGY);
  const sparkles = rarity.sparkle > 0 ? rarity.sparkle * 4 : 0;
  const fightHint = !selected ? 'Pick a fighter from your dock' : (selected.energy < BATTLE_ENERGY ? 'Your fighter needs nectar first' : 'Start a friendly duel');
  return `
    <div class="duel-challenge-card rarity-${wild.rarity}">
      <div class="duel-challenge-portrait"><canvas data-duel-challenge-portrait="1" data-sparkles="${sparkles}"></canvas></div>
      <div class="duel-challenge-info">
        <div class="duel-challenge-owner">⚔️ Challenge from <b>${owner}</b></div>
        <h3>${escapeHtml(sp.name)} <span class="duel-ch-tags"><span class="rarity-text rarity-${wild.rarity}">${rarity.name}</span> · Lv. ${wild.level}</span></h3>
        <div class="duel-ch-stats">
          <span><small>${STAT_LABELS.hp}</small><b>${stats.hp}</b></span>
          <span><small>${STAT_LABELS.atk}</small><b>${stats.atk}</b></span>
          <span><small>${STAT_LABELS.def}</small><b>${stats.def}</b></span>
          <span><small>${STAT_LABELS.spd}</small><b>${stats.spd}</b></span>
          <span><small>${STAT_LABELS.evasion}</small><b>${stats.evasion}</b></span>
        </div>
        <p class="duel-ch-note">${owner}'s ${escapeHtml(KIND_LABEL[sp.kind].toLowerCase())} is ready. Choose your fighter below — friendly wins earn nectar, XP and bond.</p>
      </div>
    </div>
    <div class="section-title">Your fighter · pick from your dock</div>
    ${dock.length
      ? `<div class="duel-fighter-grid">${dock.map((b) => duelOwnedCard(b, b.id === m.selectedId, 'data-duel-fighter', b.energy < BATTLE_ENERGY ? 'Needs nectar' : '')).join('')}</div>`
      : `<div class="duel-empty">Your dock is empty! Move a critter into your dock from the Aviary first.</div>`}
    <div class="duel-actions-row">
      <button class="btn btn-gold btn-catch" id="duel-start-btn" type="button" ${canFight ? '' : 'disabled'} title="${escapeHtml(fightHint)}">
        <span>⚔️ Start Duel</span>
        <span class="btn-sub">${selected ? `costs ${BATTLE_ENERGY} energy · vs ${owner}'s ${escapeHtml(sp.name)}` : 'choose a fighter'}</span>
      </button>
    </div>
    <details class="duel-other-code">
      <summary>Use a different challenge code</summary>
      ${pasteForm(false)}
    </details>`;
}

function renderDuelModal() {
  if (!activeModal || activeModal.type !== 'duel') return;
  const m = activeModal;
  const dock = getDock();
  const tab = ['challenge', 'live'].includes(m.tab) ? m.tab : 'share';
  m.tab = tab;
  const body = tab === 'challenge' ? renderDuelChallenge(m, dock) : tab === 'live' ? renderDuelLive(m, dock) : renderDuelShare(m, dock);
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal duel-modal" role="dialog" aria-modal="true" aria-label="Friend Duels">
        <button class="modal-close" type="button" aria-label="Close friend duels" data-close-modal>×</button>
        <div class="duel-head">
          <div class="eyebrow">Play with friends anywhere</div>
          <h2>⚔️ Friend Duels</h2>
          <p>Share a challenge link for an anytime CPU battle, or open <b> Live Duel</b> to fight a friend in real time — each keeper controlling their own critter. No account needed.</p>
        </div>
        <div class="tabs duel-tabs" role="tablist">
          <button class="tab-btn ${tab === 'share' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'share'}" data-duel-tab="share">🔗 Share a Challenge</button>
          <button class="tab-btn ${tab === 'challenge' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'challenge'}" data-duel-tab="challenge">⚔️ Battle a Friend${m.challenge ? ' <span>1</span>' : ''}</button>
          <button class="tab-btn ${tab === 'live' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'live'}" data-duel-tab="live">🟢 Live Duel</button>
        </div>
        <div class="duel-body">${body}</div>
      </div>
    </div>`;
  $$('[data-duel-portrait]', els.modalRoot).forEach((c) => {
    const bf = getButterfly(c.dataset.duelPortrait);
    if (!bf) return;
    renderPortrait(c, bf, { fill: 0.9, offsetY: -2, sparkles: Number(c.dataset.sparkles) || 0, time: 1.1 });
  });
  const chCanvas = $('[data-duel-challenge-portrait]', els.modalRoot);
  if (chCanvas && m.challenge) {
    renderPortrait(chCanvas, { speciesId: m.challenge.critter.speciesId, seed: m.challenge.critter.seed }, {
      fill: 0.9, offsetY: -2, sparkles: Number(chCanvas.dataset.sparkles) || 0, time: 1.1,
    });
  }
  const backdrop = $('[data-backdrop]', els.modalRoot);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
  $$('[data-close-modal]', backdrop).forEach((b) => b.addEventListener('click', () => { sfx.click(); closeModal(); }));
  $$('[data-duel-tab]', backdrop).forEach((b) => b.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'duel' || activeModal.tab === b.dataset.duelTab) return;
    if (activeModal.live) return;
    sfx.click();
    activeModal.tab = b.dataset.duelTab;
    activeModal.pasteError = '';
    renderDuelModal();
  }));
  $$('[data-duel-share]', backdrop).forEach((b) => b.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'duel') return;
    sfx.click();
    activeModal.shareId = b.dataset.duelShare;
    renderDuelModal();
  }));
  $$('[data-duel-fighter]', backdrop).forEach((b) => b.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'duel' || b.disabled) return;
    sfx.click();
    activeModal.selectedId = b.dataset.duelFighter;
    renderDuelModal();
  }));
  $$('[data-duel-copy]', backdrop).forEach((b) => b.addEventListener('click', () => {
    const which = b.dataset.duelCopy;
    const input = $(which === 'link' ? '#duel-link-input' : '#duel-code-input', els.modalRoot);
    if (input) copyDuelText(input.value, which === 'link' ? 'Challenge link' : 'Challenge code', input);
  }));
  const pasteForm = $('#duel-paste-form', backdrop);
  if (pasteForm) {
    pasteForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!activeModal || activeModal.type !== 'duel') return;
      const input = $('#duel-paste-input', pasteForm);
      const raw = input?.value || '';
      activeModal.inputCode = raw;
      const decoded = decodeDuelChallenge(raw);
      if (!decoded) {
        activeModal.pasteError = 'That code or link could not be read — check it was copied completely.';
        renderDuelModal();
        return;
      }
      sfx.click();
      activeModal.challenge = decoded;
      activeModal.selectedId = null;
      activeModal.tab = 'challenge';
      activeModal.pasteError = '';
      activeModal.inputCode = '';
      renderDuelModal();
    });
  }
  $('#duel-start-btn', backdrop)?.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'duel' || !activeModal.challenge) return;
    startFriendlyDuel(activeModal.challenge, activeModal.selectedId);
  });
  $$('[data-live-host-fighter]', backdrop).forEach((b) => b.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'duel' || b.disabled) return;
    sfx.click();
    activeModal.liveHostFighter = b.dataset.liveHostFighter;
    renderDuelModal();
  }));
  $$('[data-live-guest-fighter]', backdrop).forEach((b) => b.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'duel' || b.disabled) return;
    sfx.click();
    activeModal.liveGuestFighter = b.dataset.liveGuestFighter;
    renderDuelModal();
  }));
  const liveCodeInput = $('#live-join-code', els.modalRoot);
  if (liveCodeInput) {
    liveCodeInput.addEventListener('input', () => {
      if (!activeModal || activeModal.type !== 'duel') return;
      const cleaned = liveCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (liveCodeInput.value !== cleaned) liveCodeInput.value = cleaned;
      activeModal.liveJoinCode = cleaned;
      const joinBtn = $('#live-join-btn', els.modalRoot);
      if (joinBtn) {
        const bf = activeModal.liveGuestFighter ? getButterfly(activeModal.liveGuestFighter) : null;
        joinBtn.disabled = !(normalizeLiveCode(cleaned) && bf && bf.energy >= BATTLE_ENERGY);
      }
    });
  }
  $('#live-host-btn', backdrop)?.addEventListener('click', startLiveHost);
  $('#live-join-btn', backdrop)?.addEventListener('click', startLiveJoin);
  $('#live-copy-code', backdrop)?.addEventListener('click', () => {
    if (!activeModal?.live?.code) return;
    copyDuelText(activeModal.live.code, 'Room code');
  });
  $('[data-live-cancel]', backdrop)?.addEventListener('click', () => {
    sfx.click();
    closeModal();
  });
}

// ---------------------------------------------------------------------------
// Live Friend Duels (real-time WebRTC)
// ---------------------------------------------------------------------------
function liveCritterPayload(bf) {
  return {
    speciesId: bf.speciesId,
    level: Math.round(Number(bf.level) || 1),
    variance: Number.isFinite(bf.variance) ? bf.variance : 1,
    seed: Math.round(Number(bf.seed) || 1),
  };
}

function sanitizeLiveCritter(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sp = SPECIES_BY_ID[raw.speciesId];
  if (!sp) return null;
  const levelNum = Math.round(Number(raw.level));
  if (!Number.isFinite(levelNum) || levelNum < 1) return null;
  const varianceNum = Number(raw.variance);
  const seedNum = Number(raw.seed);
  return {
    speciesId: sp.id,
    level: levelNum,
    variance: Number.isFinite(varianceNum) ? Math.max(0.5, Math.min(1.5, varianceNum)) : 1,
    seed: Number.isFinite(seedNum) ? Math.max(1, Math.round(Math.abs(seedNum))) : 12345,
  };
}

function liveErrorMessage(err, role) {
  const type = err?.type || '';
  if (type === 'peer-unavailable' || type === 'not-found') return 'No open room with that code. Check the 6-character code and try again.';
  if (type === 'invalid-code') return 'Enter the 6-character room code your friend shared.';
  if (type === 'unavailable-id') return 'Could not reserve a room code. Please try creating a room again.';
  if (type === 'timeout') return 'Timed out connecting to the live service. Check your internet connection, turn off VPN/ad-blockers if needed, and try again.';
  if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
    return 'Could not reach the live matchmaking service. Check your internet connection and try again.';
  }
  if (type === 'webrtc') return 'Could not establish a direct connection with your friend (a firewall or network may be blocking WebRTC).';
  if (type === 'browser-incompatible') return 'This browser does not support WebRTC live duels.';
  return role === 'host'
    ? 'Could not open the live room. Check your connection and try again.'
    : 'Could not connect to that live room. Check the code and your connection.';
}

function renderDuelLive(m, dock) {
  const errorHtml = m.liveError
    ? `<p class="duel-error">${escapeHtml(m.liveError)}</p><p class="duel-hint-fallback">Still stuck? Make sure both devices have internet (and try without VPN/ad-blockers), or use <b>🔗 Share a Challenge</b> for an anytime CPU battle.</p>`
    : '';
  if (m.live) {
    const ls = m.live;
    const bf = ls.fighterId ? getButterfly(ls.fighterId) : null;
    const sp = bf ? getSpecies(bf) : null;
    const isHost = ls.role === 'host';
    return `<div class="live-room-panel">
      <div class="live-room-eyebrow">${isHost ? '🔴 You are hosting' : '🟢 Joining live room'}</div>
      <div class="live-code-wrap">
        <span class="live-code" id="live-room-code">${escapeHtml(ls.code || '······')}</span>
        ${isHost ? `<button class="btn btn-gold live-copy-code" id="live-copy-code" type="button" ${ls.code ? '' : 'disabled'}>Copy Code</button>` : ''}
      </div>
      <p class="duel-lede live-center">${isHost
        ? 'Share this 6-character code with your friend. They open <b>⚔️ Friend Duels → 🟢 Live Duel</b>, enter the code, choose a fighter and join — the live battle starts automatically.'
        : "Connecting to your friend's live room. Keep this window open — the battle starts as soon as the host is ready."}</p>
      <p class="live-status" id="live-status" role="status">${escapeHtml(ls.status || 'Connecting…')}</p>
      ${bf && sp ? `<p class="live-fighter-note">Your fighter: <b>${sp.art.icon} ${escapeHtml(sp.name)}</b> · Lv. ${bf.level} · ⚡ ${bf.energy}/100</p>` : ''}
      ${errorHtml}
      <div class="duel-actions-row">
        <button class="btn btn-ghost live-cancel-btn" type="button" data-live-cancel>Cancel</button>
      </div>
    </div>`;
  }
  if (!dock.length) {
    return `<div class="duel-empty">Your dock is empty! Move a critter into your dock from the Aviary first, then come back for a live duel.</div>`;
  }
  const ready = dock.find((b) => b.energy >= BATTLE_ENERGY);
  if (!m.liveHostFighter || !dock.some((b) => b.id === m.liveHostFighter && b.energy >= BATTLE_ENERGY)) m.liveHostFighter = ready?.id || null;
  if (!m.liveGuestFighter || !dock.some((b) => b.id === m.liveGuestFighter && b.energy >= BATTLE_ENERGY)) m.liveGuestFighter = ready?.id || null;
  const hostBf = m.liveHostFighter ? getButterfly(m.liveHostFighter) : null;
  const guestBf = m.liveGuestFighter ? getButterfly(m.liveGuestFighter) : null;
  const hostReady = Boolean(hostBf && hostBf.energy >= BATTLE_ENERGY);
  const guestReady = Boolean(guestBf && guestBf.energy >= BATTLE_ENERGY);
  const codeOk = Boolean(normalizeLiveCode(m.liveJoinCode));
  const cards = (attr, selected) => dock.map((b) => duelOwnedCard(b, b.id === selected, attr, b.energy < BATTLE_ENERGY ? 'Needs nectar' : '')).join('');
  return `
    <p class="duel-lede">Want to battle your friend for real? <b>Live Duel</b> connects both games directly over the internet — each keeper controls their own critter, picks a move each turn and sees the same battle unfold in real time. The CPU challenge links are still available in the other tabs for anytime battles.</p>
    ${errorHtml}
    <div class="live-panel">
      <div class="live-panel-title"><span class="live-dot host"></span> Create a live room</div>
      <p class="live-panel-sub">Pick your fighter, then share the 6-character room code with your friend.</p>
      <div class="duel-fighter-grid">${cards('data-live-host-fighter', m.liveHostFighter)}</div>
      <button class="btn btn-gold live-action-btn" id="live-host-btn" type="button" ${hostReady ? '' : 'disabled'}>
        <span>🟢 Create Live Room</span><span class="btn-sub">${hostReady ? 'waits for one friend to join' : 'move a rested critter into your dock'}</span>
      </button>
    </div>
    <div class="live-panel">
      <div class="live-panel-title"><span class="live-dot guest"></span> Join a friend's room</div>
      <p class="live-panel-sub">Enter the code your friend shared and choose your fighter.</p>
      <label class="duel-field-label" for="live-join-code">Room code</label>
      <input class="duel-copy-input live-code-input" id="live-join-code" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="6" placeholder="ABC123" value="${escapeHtml(m.liveJoinCode || '')}" aria-label="Live room code" />
      <div class="duel-fighter-grid live-join-grid">${cards('data-live-guest-fighter', m.liveGuestFighter)}</div>
      <button class="btn btn-primary live-action-btn" id="live-join-btn" type="button" ${(codeOk && guestReady) ? '' : 'disabled'}>
        <span>🎮 Join Live Duel</span><span class="btn-sub">${codeOk ? (guestReady ? `costs ${BATTLE_ENERGY} energy · real-time battle` : 'move a rested critter into your dock') : "enter your friend's 6-character code"}</span>
      </button>
    </div>
    <p class="duel-share-note">Live duels connect both browsers directly with WebRTC (using PeerJS's public signaling server) and need both players online with internet access. Dueling costs ${BATTLE_ENERGY} energy; wins earn nectar, XP and bond.</p>`;
}

function refreshLiveModal(m) {
  if (activeModal === m && m.type === 'duel' && m.tab === 'live') renderDuelModal();
}

function setLiveStatus(m, text) {
  if (m.live) m.live.status = text;
  if (activeModal !== m) return;
  const el = $('#live-status', els.modalRoot);
  if (el) el.textContent = text;
  else refreshLiveModal(m);
}

function failLiveModal(m, session, text) {
  if (session) {
    session.destroy();
    if (liveSession === session) liveSession = null;
  }
  if (m) {
    if (m.live?.session === session || !session) m.live = null;
    if (activeModal === m && m.type === 'duel') {
      m.liveError = text;
      if (m.tab === 'live') renderDuelModal();
    } else {
      showToast(text, 'warn', '🟢');
    }
  } else {
    showToast(text, 'warn', '🟢');
  }
}

function startLiveHost() {
  const m = activeModal;
  if (!m || m.type !== 'duel' || m.tab !== 'live' || m.live) return;
  const bf = m.liveHostFighter ? getButterfly(m.liveHostFighter) : null;
  if (!bf || !state.dock.includes(bf.id) || bf.energy < BATTLE_ENERGY) {
    m.liveError = `Pick a rested critter from your dock (at least ${BATTLE_ENERGY} energy).`;
    renderDuelModal();
    return;
  }
  m.liveError = '';
  if (liveSession) { liveSession.destroy(); liveSession = null; }
  const ls = {
    role: 'host', code: '', status: 'Opening live room…', fighterId: bf.id,
    session: null, opponentName: null, opponentCritter: null,
  };
  m.live = ls;
  const session = new LiveTransport({
    onCode: (code) => { ls.code = code; refreshLiveModal(m); },
    onStatus: (text) => { setLiveStatus(m, text); },
    onOpen: () => {
      if (liveSession !== session) return;
      const liveBf = getButterfly(ls.fighterId);
      if (!liveBf) { failLiveModal(m, session, 'Your fighter is no longer in your dock.'); return; }
      session.send({ type: 'live-hello', name: playerName || 'A keeper', critter: liveCritterPayload(liveBf) });
      setLiveStatus(m, 'Friend connected! Syncing critters…');
    },
    onData: (msg) => handleLiveHandshake(m, ls, session, msg),
    onClose: () => { if (liveSession === session) failLiveModal(m, session, 'Your friend disconnected before the duel started.'); },
    onError: (err) => { if (liveSession === session) failLiveModal(m, session, liveErrorMessage(err, 'host')); },
  });
  ls.session = session;
  liveSession = session;
  session.host();
  renderDuelModal();
}

function startLiveJoin() {
  const m = activeModal;
  if (!m || m.type !== 'duel' || m.tab !== 'live' || m.live) return;
  const code = normalizeLiveCode(m.liveJoinCode);
  if (!code) {
    m.liveError = 'Enter the 6-character room code your friend shared.';
    renderDuelModal();
    return;
  }
  const bf = m.liveGuestFighter ? getButterfly(m.liveGuestFighter) : null;
  if (!bf || !state.dock.includes(bf.id) || bf.energy < BATTLE_ENERGY) {
    m.liveError = `Pick a rested critter from your dock (at least ${BATTLE_ENERGY} energy).`;
    renderDuelModal();
    return;
  }
  m.liveError = '';
  if (liveSession) { liveSession.destroy(); liveSession = null; }
  const ls = {
    role: 'guest', code, status: `Connecting to room ${code}…`, fighterId: bf.id,
    session: null, opponentName: null, opponentCritter: null,
  };
  m.live = ls;
  const session = new LiveTransport({
    onStatus: (text) => { setLiveStatus(m, text); },
    onOpen: () => {
      if (liveSession !== session) return;
      const liveBf = getButterfly(ls.fighterId);
      if (!liveBf) { failLiveModal(m, session, 'Your fighter is no longer in your dock.'); return; }
      session.send({ type: 'live-hello', name: playerName || 'A keeper', critter: liveCritterPayload(liveBf) });
      setLiveStatus(m, 'Connected — syncing critters with your friend…');
    },
    onData: (msg) => handleLiveHandshake(m, ls, session, msg),
    onClose: () => { if (liveSession === session) failLiveModal(m, session, 'The live room closed before the duel started.'); },
    onError: (err) => { if (liveSession === session) failLiveModal(m, session, liveErrorMessage(err, 'guest')); },
  });
  ls.session = session;
  liveSession = session;
  session.join(code);
  renderDuelModal();
}

function handleLiveHandshake(m, ls, session, msg) {
  if (!msg || typeof msg !== 'object' || liveSession !== session) return;
  if (msg.type === 'live-hello') {
    const critter = sanitizeLiveCritter(msg.critter);
    if (!critter) { failLiveModal(m, session, 'Your friend sent an invalid critter.'); return; }
    const oppName = cleanDuelName(msg.name) || 'A friend';
    if (ls.role === 'host') {
      if (ls.opponentCritter) return;
      ls.opponentName = oppName;
      ls.opponentCritter = critter;
      const bf = ls.fighterId ? getButterfly(ls.fighterId) : null;
      if (!bf || !state.dock.includes(bf.id) || bf.energy < BATTLE_ENERGY) {
        session.send({ type: 'live-abort', reason: 'energy' });
        failLiveModal(m, session, `${bf ? getSpecies(bf).name : 'Your fighter'} needs at least ${BATTLE_ENERGY} energy to duel.`);
        return;
      }
      session.send({ type: 'live-begin' });
      startLiveBattleFromModal(m, ls, session, true, oppName, critter);
      return;
    }
    if (ls.role === 'guest') {
      if (ls.opponentCritter) return;
      ls.opponentName = oppName;
      ls.opponentCritter = critter;
      setLiveStatus(m, 'Connected to host — waiting for the battle to begin…');
    }
    return;
  }
  if (msg.type === 'live-begin' && ls.role === 'guest') {
    if (!ls.opponentCritter || !ls.opponentName) {
      failLiveModal(m, session, 'The host did not send a critter.');
      return;
    }
    const bf = ls.fighterId ? getButterfly(ls.fighterId) : null;
    if (!bf || !state.dock.includes(bf.id) || bf.energy < BATTLE_ENERGY) {
      session.send({ type: 'live-abort', reason: 'energy' });
      failLiveModal(m, session, `${bf ? getSpecies(bf).name : 'Your fighter'} needs at least ${BATTLE_ENERGY} energy to duel.`);
      return;
    }
    startLiveBattleFromModal(m, ls, session, false, ls.opponentName, ls.opponentCritter);
    return;
  }
  if (msg.type === 'live-abort') {
    failLiveModal(m, session, msg.reason === 'energy'
      ? 'Your friend does not have a rested fighter right now.'
      : 'Your friend could not start the live duel.');
  }
}

function startLiveBattleFromModal(m, ls, session, isHost, opponentName, opponentCritter) {
  if (!m || activeModal !== m || activeBattle) return;
  const bf = getButterfly(ls.fighterId);
  if (!bf || !state.dock.includes(bf.id) || bf.energy < BATTLE_ENERGY) {
    session.send({ type: 'live-abort', reason: 'energy' });
    failLiveModal(m, session, `${bf ? getSpecies(bf).name : 'Your fighter'} needs at least ${BATTLE_ENERGY} energy to duel.`);
    return;
  }
  sfx.unlock();
  if (!spendBattleEnergy(bf.id)) {
    session.send({ type: 'live-abort', reason: 'energy' });
    failLiveModal(m, session, 'Could not start the duel — try again.');
    return;
  }
  const wild = createWild(opponentCritter.speciesId, {
    level: opponentCritter.level, variance: opponentCritter.variance, seed: opponentCritter.seed,
    id: `live_${isHost ? 'host' : 'guest'}_${Date.now()}`,
  });
  wild.dimension = state.dimension;
  stopActiveLoop();
  activeModal = null;
  els.modalRoot.innerHTML = '';
  hidePrompt();
  world.setInputEnabled(false);
  closePopover(true);
  world.pause();
  ls.session = session;
  const liveCtl = {
    isHost,
    ownName: playerName || 'A keeper',
    opponentName,
    send: (msg) => session.send(msg),
  };
  session.onCode = null;
  session.onStatus = null;
  session.onOpen = null;
  session.onData = (msg) => {
    if (msg?.type === 'live-abort') { activeBattle?.handleLiveDisconnect?.(); return; }
    activeBattle?.handleLiveMessage?.(msg);
  };
  session.onClose = () => { activeBattle?.handleLiveDisconnect?.(); };
  session.onError = () => { activeBattle?.handleLiveDisconnect?.(); };
  activeBattle = new Battle(els.battleRoot, {
    player: bf, wild, friendly: true, opponentName, live: liveCtl,
    hooks: {
      onExit: () => {
        activeBattle = null;
        if (liveSession === session) liveSession = null;
        session.destroy();
        world.resume();
        if (started) world.setInputEnabled(true);
        updateHUD();
        renderDock();
        setTimeout(flushEmergenceCelebrations, 360);
      },
    },
  });
  activeBattle.open();
}

async function copyDuelText(text, label, inputEl = null) {
  let copied = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch (err) { copied = false; }
  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      copied = document.execCommand('copy');
      ta.remove();
    } catch (err) { copied = false; }
  }
  if (copied) {
    showToast(`${label} copied!`, 'good', '📋');
  } else {
    inputEl?.focus();
    inputEl?.select();
    showToast(`Couldn't copy automatically — the ${label.toLowerCase()} is selected, copy it manually.`, 'warn', '📋');
  }
}

function coopCompanionPayload() {
  const c = getCompanion();
  return c ? { speciesId: c.speciesId, seed: Math.round(Number(c.seed) || 1) } : null;
}

function sanitizeCoopCompanion(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sp = SPECIES_BY_ID[raw.speciesId];
  if (!sp) return null;
  const seed = Math.round(Math.abs(Number(raw.seed) || 1)) % 100000000 || 1;
  return { speciesId: sp.id, seed };
}

function sanitizeCoopHello(msg) {
  const nx = Number(msg.x), nz = Number(msg.z), ny = Number(msg.yaw);
  if (!Number.isFinite(nx) || !Number.isFinite(nz)) return null;
  return {
    name: cleanDuelName(msg.name) || 'A friend',
    x: Math.max(-BOUNDS_RADIUS, Math.min(BOUNDS_RADIUS, nx)),
    z: Math.max(-BOUNDS_RADIUS, Math.min(BOUNDS_RADIUS, nz)),
    yaw: Number.isFinite(ny) ? ny : 0,
    dimension: clampDimension(msg.dimension ?? 1),
    companion: sanitizeCoopCompanion(msg.companion),
  };
}

function sanitizeCoopMove(msg) {
  const nx = Number(msg.x), nz = Number(msg.z), ny = Number(msg.yaw);
  if (!Number.isFinite(nx) || !Number.isFinite(nz)) return null;
  return {
    x: Math.max(-BOUNDS_RADIUS, Math.min(BOUNDS_RADIUS, nx)),
    z: Math.max(-BOUNDS_RADIUS, Math.min(BOUNDS_RADIUS, nz)),
    yaw: Number.isFinite(ny) ? ny : 0,
    dimension: clampDimension(msg.dimension ?? 1),
    companion: sanitizeCoopCompanion(msg.companion),
  };
}

function coopErrorMessage(err) {
  const type = err?.type || '';
  if (type === 'peer-unavailable' || type === 'not-found') return 'No open meadow with that code. Check the 6-character code and try again.';
  if (type === 'invalid-code') return 'Enter the 6-character room code your friend shared.';
  if (type === 'unavailable-id') return 'Could not reserve a room code. Please try opening your meadow again.';
  if (type === 'timeout') return 'Timed out connecting to the visit service. Check your internet connection, turn off VPN/ad-blockers if needed, and try again.';
  if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
    return 'Could not reach the visit service. Check your internet connection and try again.';
  }
  if (type === 'webrtc') return 'Could not connect directly to your friend (a firewall or network may be blocking WebRTC).';
  if (type === 'browser-incompatible') return 'This browser does not support live meadow visits.';
  return coop?.role === 'host'
    ? 'Could not open your meadow. Check your connection and try again.'
    : 'Could not connect to that meadow. Check the code and your connection.';
}

function syncCoopUI() {
  const pill = els.coopPill || $('#coop-pill');
  const pillText = els.coopPillText || $('#coop-pill-text');
  const active = Boolean(coop?.connected && coop.remote?.name);
  if (pill) {
    pill.hidden = !active;
    pill.classList.toggle('is-guest', coop?.role === 'guest');
    if (active) {
      const rn = coop.remote.name;
      if (pillText) pillText.textContent = coop.role === 'host' ? `${rn} is visiting` : `Visiting ${rn}`;
      pill.title = coop.role === 'host'
        ? `${rn} is visiting your meadow — click to manage the visit`
        : `You're visiting ${rn}'s meadow — click to manage or leave`;
    }
  }
  [$('#coop-btn'), ...$$('[data-open-coop]')].forEach((btn) => {
    if (!btn) return;
    btn.classList.toggle('has-coop', Boolean(coop?.connected));
  });
}

function openCoopModal() {
  if (!started || activeModal || activeBattle) return;
  closePopover(true);
  hidePrompt();
  world.setInputEnabled(false);
  world.pause();
  sfx.open();
  activeModal = { type: 'coop', loop: null, coopJoinCode: '' };
  renderCoopModal();
}

function renderCoopModal() {
  if (!activeModal || activeModal.type !== 'coop') return;
  const m = activeModal;
  let body;
  if (coop) {
    const connected = Boolean(coop.connected);
    const isHost = coop.role === 'host';
    const remoteName = escapeHtml(coop.remote?.name || 'your friend');
    const comp = coop.remote?.companion;
    const compSp = comp ? SPECIES_BY_ID[comp.speciesId] : null;
    if (connected) {
      body = `
        <div class="live-room-panel coop-room-panel">
          <div class="live-room-eyebrow">${isHost ? `🌿 ${remoteName} is visiting your meadow` : `🌍 You're visiting ${remoteName}'s meadow`}</div>
          <div class="coop-status-card">
            <div>
              <strong>${isHost ? `${remoteName} is here!` : `Make yourself at home`}</strong>
              <small>${isHost
                ? 'They can see you and your companion moving around your meadow. Move with WASD and hang out together!'
                : `You're seeing ${remoteName}'s meadow, keeper and companion. Your own critters and collection stay with you.`}</small>
            </div>
          </div>
          <p class="live-status" id="coop-status" role="status">${escapeHtml(coop.status || 'Connected!')}</p>
          ${compSp ? `<p class="live-fighter-note">${isHost ? `${remoteName}'s` : `${remoteName}'s`} companion: <b>${compSp.art.icon} ${escapeHtml(compSp.name)}</b></p>` : ''}
          ${coop.error ? `<p class="duel-error">${escapeHtml(coop.error)}</p>` : ''}
          <button class="btn btn-ghost coop-leave-btn" type="button" data-coop-leave>Leave Meadow Visit</button>
        </div>`;
    } else {
      body = `
        <div class="live-room-panel coop-room-panel">
          <div class="live-room-eyebrow">${isHost ? '🌿 Opening your meadow' : '🚪 Joining your friend\'s meadow'}</div>
          ${isHost ? `<div class="coop-code-row">
            <span class="live-code" id="coop-room-code">${escapeHtml(coop.code || '······')}</span>
            <button class="btn btn-gold live-copy-code" type="button" data-coop-copy ${coop.code ? '' : 'disabled'}>Copy Code</button>
          </div>` : ''}
          <p class="duel-lede live-center">${isHost
            ? 'Share this 6-character code with your friend. They open <b>🌍 Meadow Visits</b>, enter the code and step into your meadow — you\'ll see each other and your companions while you hang out.'
            : 'Connecting to your friend\'s meadow. Keep this window open — you\'ll join as soon as they\'re ready.'}</p>
          <p class="live-status" id="coop-status" role="status">${escapeHtml(coop.status || 'Connecting…')}</p>
          ${coop.error ? `<p class="duel-error">${escapeHtml(coop.error)}</p>` : ''}
          <button class="btn btn-ghost live-cancel-btn" type="button" data-coop-cancel>Cancel</button>
        </div>`;
    }
  } else {
    const code = String(m.coopJoinCode || '');
    const codeOk = Boolean(normalizeLiveCode(code));
    body = `
      <p class="duel-lede">Open your meadow so a friend can drop in, or enter their 6-character room code to visit theirs. You'll see each other's keeper and companion moving around the meadow in real time! You keep your own critters, collection and saves — no critters are traded or spent.</p>
      <p class="coop-visit-note">🌍 Live visits use a direct WebRTC connection (PeerJS public signaling) and need both players online. While visiting, the guest sees the host's meadow dimension and wildlife; the guest's own dimension, rewards and critters stay unchanged.</p>
      ${coopError ? `<p class="duel-error">${escapeHtml(coopError)}</p>` : ''}
      <div class="coop-panels">
        <div class="live-panel">
          <div class="live-panel-title"><span class="live-dot host"></span> Open your meadow</div>
          <p class="live-panel-sub">Create a room code and wait for a friend to visit.</p>
          <button class="btn btn-gold live-action-btn" id="coop-host-btn" type="button"><span>🌿 Open My Meadow</span><span class="btn-sub">host a live visit</span></button>
        </div>
        <div class="live-panel">
          <div class="live-panel-title"><span class="live-dot guest"></span> Visit a friend's meadow</div>
          <p class="live-panel-sub">Enter the code your friend shared and join them.</p>
          <label class="duel-field-label" for="coop-join-code">Room code</label>
          <div class="coop-join-row">
            <input class="duel-copy-input live-code-input" id="coop-join-code" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="6" placeholder="ABC123" value="${escapeHtml(code)}" aria-label="Meadow visit room code" />
            <button class="btn btn-primary live-action-btn" id="coop-join-btn" type="button" ${codeOk ? '' : 'disabled'}><span>🚪 Visit Meadow</span><span class="btn-sub">join a live meadow</span></button>
          </div>
        </div>
      </div>`;
  }
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal duel-modal coop-modal" role="dialog" aria-modal="true" aria-label="Meadow Visits">
        <button class="modal-close" type="button" aria-label="Close meadow visits" data-close-modal>×</button>
        <div class="duel-head">
          <div class="eyebrow">Live co-op</div>
          <h2>🌍 Meadow Visits</h2>
          <p>Join another keeper's live meadow, see their keeper and companion, and glide around together — while keeping your own critters and save.</p>
        </div>
        <div class="duel-body">${body}</div>
      </div>
    </div>`;
  const backdrop = $('[data-backdrop]', els.modalRoot);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
  $$('[data-close-modal]', backdrop).forEach((b) => b.addEventListener('click', () => { sfx.click(); closeModal(); }));
  $('#coop-host-btn', backdrop)?.addEventListener('click', startCoopHost);
  $('#coop-join-btn', backdrop)?.addEventListener('click', startCoopJoin);
  $('[data-coop-copy]', backdrop)?.addEventListener('click', () => {
    if (!coop?.code) return;
    copyDuelText(coop.code, 'Room code');
  });
  $('[data-coop-cancel]', backdrop)?.addEventListener('click', () => {
    sfx.click();
    endCoop('', '', '');
  });
  $('[data-coop-leave]', backdrop)?.addEventListener('click', () => {
    sfx.click();
    endCoop(coop?.role === 'guest' ? 'You left the meadow visit.' : 'You closed your meadow visit.', '', '🌍');
  });
  const joinInput = $('#coop-join-code', backdrop);
  if (joinInput) {
    joinInput.addEventListener('input', () => {
      if (!activeModal || activeModal.type !== 'coop') return;
      const cleaned = joinInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (joinInput.value !== cleaned) joinInput.value = cleaned;
      activeModal.coopJoinCode = cleaned;
      const btn = $('#coop-join-btn', els.modalRoot);
      if (btn) btn.disabled = !normalizeLiveCode(cleaned);
    });
    joinInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (normalizeLiveCode(joinInput.value)) startCoopJoin();
    });
  }
}

function sendCoopHello() {
  if (!coop?.session || !coop.session.conn?.open) return;
  coop.session.send({
    type: 'coop-hello',
    name: cleanDuelName(playerName) || 'A keeper',
    x: Number(world.focus.x.toFixed(3)),
    z: Number(world.focus.z.toFixed(3)),
    yaw: Number(world.yaw.toFixed(3)),
    dimension: sceneDimension(),
    companion: coopCompanionPayload(),
  });
}

function sendCoopMove() {
  if (!coop?.connected || !coop.session?.conn?.open) return;
  coop.session.send({
    type: 'coop-move',
    x: Number(world.focus.x.toFixed(3)),
    z: Number(world.focus.z.toFixed(3)),
    yaw: Number(world.yaw.toFixed(3)),
    dimension: sceneDimension(),
    companion: coopCompanionPayload(),
  });
}

function startCoopMoves() {
  if (coopMoveTimer) clearInterval(coopMoveTimer);
  coopMoveTimer = setInterval(sendCoopMove, 110);
}

function failCoopConnect(session, text) {
  if (!coop || coop.session !== session) return;
  const s = coop.session;
  coop = null;
  coopError = text;
  try { s?.destroy(); } catch (err) { /* ignore */ }
  syncCoopUI();
  if (activeModal?.type === 'coop') renderCoopModal();
  else showToast(text, 'warn', '🌍');
}

function applyCoopVisitDimension(dim, initial = false) {
  if (coop?.role !== 'guest') return;
  const next = clampDimension(dim);
  if (!initial && coopVisitDimension === next) return;
  coopVisitDimension = next;
  applyDimensionTheme();
  resetWildPopulation();
  updateHUD();
  if (!initial && coop?.connected) {
    const th = dimensionTheme(next);
    showToast(`Your friend travelled to Dimension ${next} — ${th.name}. Following along!`, 'gold', th.icon);
  }
}

function handleCoopMessage(session, msg) {
  if (!coop || coop.session !== session || !msg || typeof msg !== 'object') return;
  if (msg.type === 'coop-hello') {
    const hello = sanitizeCoopHello(msg);
    if (!hello) return;
    const first = !coop.connected;
    coop.remote = { ...hello };
    if (first) {
      coop.connected = true;
      coop.status = coop.role === 'host'
        ? `${hello.name} joined your meadow!`
        : `You're in ${hello.name}'s meadow!`;
      coopError = '';
    }
    if (coop.role === 'guest') {
      applyCoopVisitDimension(hello.dimension, first);
      if (first) {
        // Arrive just ahead of the host (within their camera view), not behind them.
        const fx = -Math.sin(hello.yaw), fz = -Math.cos(hello.yaw);
        const rx = Math.cos(hello.yaw), rz = -Math.sin(hello.yaw);
        const tx = Math.max(-BOUNDS_RADIUS, Math.min(BOUNDS_RADIUS, hello.x + fx * 3.0 + rx * 1.4));
        const tz = Math.max(-BOUNDS_RADIUS, Math.min(BOUNDS_RADIUS, hello.z + fz * 3.0 + rz * 1.4));
        world.focusOn(tx, tz);
      }
    }
    world.setRemoteFriend({
      name: hello.name, x: hello.x, z: hello.z, yaw: hello.yaw, companion: hello.companion,
    });
    if (first) {
      startCoopMoves();
      sendCoopMove();
      updateHUD();
      syncCoopUI();
      showToast(coop.role === 'host'
        ? `${hello.name} is visiting your meadow! Move around and hang out together.`
        : `You're visiting ${hello.name}'s meadow! Say hi and explore together.`, 'gold', '🌍');
      if (activeModal?.type === 'coop') closeModal();
    }
    return;
  }
  if (msg.type === 'coop-move') {
    if (!coop.connected || !coop.remote) return;
    const move = sanitizeCoopMove(msg);
    if (!move) return;
    if (coop.role === 'guest') applyCoopVisitDimension(move.dimension, false);
    coop.remote = { ...coop.remote, ...move };
    world.setRemoteFriend({
      name: coop.remote.name, x: move.x, z: move.z, yaw: move.yaw, companion: move.companion,
    });
  }
}

function handleCoopClose(session) {
  if (!coop || coop.session !== session) return;
  if (coop.connected) {
    const remoteName = coop.remote?.name || 'Your friend';
    if (coop.role === 'host') endCoop(`${remoteName} left your meadow.`, '', '🌍');
    else endCoop(`${remoteName} ended the meadow visit.`, '', '🌍');
  } else {
    failCoopConnect(session, 'The connection closed before the visit started.');
  }
}

function makeCoopTransport(role) {
  const session = new LiveTransport({
    prefix: COOP_ROOM_PREFIX,
    onCode: (code) => {
      if (!coop || coop.session !== session) return;
      coop.code = code;
      if (activeModal?.type === 'coop') renderCoopModal();
    },
    onStatus: (status) => {
      if (!coop || coop.session !== session) return;
      coop.status = status;
      if (activeModal?.type === 'coop') renderCoopModal();
    },
    onOpen: () => {
      if (!coop || coop.session !== session) return;
      coop.status = 'Friend connected — syncing your meadows…';
      sendCoopHello();
      if (activeModal?.type === 'coop') renderCoopModal();
    },
    onData: (msg) => handleCoopMessage(session, msg),
    onClose: () => handleCoopClose(session),
    onError: (err) => {
      if (!coop || coop.session !== session) return;
      if (coop.connected) {
        if (coop.role === 'host') endCoop(`${coop.remote?.name || 'Your friend'} left your meadow.`, '', '🌍');
        else endCoop(`${coop.remote?.name || 'Your friend'} ended the meadow visit.`, '', '🌍');
        return;
      }
      failCoopConnect(session, coopErrorMessage(err));
    },
  });
  return session;
}

function startCoopHost() {
  if (coop || activeBattle || !started) return;
  sfx.click();
  coopError = '';
  const session = makeCoopTransport('host');
  coop = { role: 'host', session, code: '', status: 'Opening your meadow…', error: '', connected: false, remote: null };
  session.host();
  if (activeModal?.type === 'coop') renderCoopModal();
}

function startCoopJoin() {
  if (coop || activeBattle || !started) return;
  const code = normalizeLiveCode(activeModal?.coopJoinCode || '');
  if (!code) {
    coopError = 'Enter the 6-character room code your friend shared.';
    if (activeModal?.type === 'coop') renderCoopModal();
    return;
  }
  sfx.click();
  coopError = '';
  const session = makeCoopTransport('guest');
  coop = { role: 'guest', session, code, status: `Connecting to ${code}…`, error: '', connected: false, remote: null };
  session.join(code);
  if (activeModal?.type === 'coop') renderCoopModal();
}

function endCoop(message = '', variant = '', icon = '🌍') {
  const c = coop;
  if (!c) return;
  if (coopMoveTimer) { clearInterval(coopMoveTimer); coopMoveTimer = null; }
  coop = null;
  coopError = '';
  try { c.session?.destroy(); } catch (err) { /* ignore */ }
  world?.clearRemoteFriend?.();
  if (c.role === 'guest') {
    coopVisitDimension = null;
    applyDimensionTheme();
    resetWildPopulation();
  }
  updateHUD();
  syncCoopUI();
  if (activeModal?.type === 'coop') closeModal(true);
  if (message) showToast(message, variant, icon);
}

function startFriendlyDuel(challenge, bfId) {
  if (!challenge || !bfId || activeBattle) return;
  const bf = getButterfly(bfId);
  if (!bf) return;
  const sp = getSpecies(bf);
  if (bf.energy < BATTLE_ENERGY) {
    sfx.click();
    showToast(`${sp.name} is too tired to duel. Feed some nectar from your dock first.`, 'warn', '🍯');
    return;
  }
  const c = challenge.critter;
  sfx.unlock();
  if (!spendBattleEnergy(bfId)) return;
  const wild = createWild(c.speciesId, { level: c.level, variance: c.variance, seed: c.seed, id: `friend_${Date.now()}` });
  wild.dimension = state.dimension;
  stopActiveLoop();
  activeModal = null;
  els.modalRoot.innerHTML = '';
  hidePrompt();
  world.setInputEnabled(false);
  closePopover(true);
  world.pause();
  activeBattle = new Battle(els.battleRoot, {
    player: bf, wild, friendly: true, opponentName: challenge.name,
    hooks: {
      onExit: () => {
        activeBattle = null;
        world.resume();
        if (started) world.setInputEnabled(true);
        updateHUD();
        renderDock();
        setTimeout(flushEmergenceCelebrations, 360);
      },
    },
  });
  activeBattle.open();
}

// ===========================================================================
// Friend Trades — shareable offer / return codes
// ===========================================================================
function openTradeModal(tab = 'offer', incoming = null) {
  if (!started || activeModal || activeBattle) return;
  closePopover(true);
  hidePrompt();
  world.setInputEnabled(false);
  world.pause();
  sfx.open();
  const dock = getDock();
  const companion = getCompanion();
  const shareId = companion && dock.some((b) => b.id === companion.id) ? companion.id : (dock[0]?.id || null);
  const validTab = tab === 'incoming' || tab === 'returns' ? tab : 'offer';
  activeModal = {
    type: 'trade', loop: null, tab: incoming ? 'incoming' : validTab,
    incoming: incoming || null, shareId, selectedId: null, pasteError: '', inputCode: '', result: null,
  };
  renderTradeModal();
}

function tradeCritterCardHTML(critter, titleHTML, noteText = '') {
  const wild = createWild(critter.speciesId, {
    level: critter.level, variance: critter.variance, seed: critter.seed, id: 'trade_preview',
  });
  const sp = getSpecies(wild), rarity = getRarity(wild), stats = getStats(wild);
  const sparkles = rarity.sparkle > 0 ? rarity.sparkle * 4 : 0;
  return `<div class="duel-challenge-card rarity-${wild.rarity}">
    <div class="duel-challenge-portrait"><canvas data-trade-preview-species="${escapeHtml(sp.id)}" data-trade-preview-seed="${Number(critter.seed) || 1}" data-sparkles="${sparkles}"></canvas></div>
    <div class="duel-challenge-info">
      <div class="duel-challenge-owner">${titleHTML}</div>
      <h3>${escapeHtml(sp.name)} <span class="duel-ch-tags"><span class="rarity-text rarity-${wild.rarity}">${rarity.name}</span> · Lv. ${wild.level}</span></h3>
      <div class="duel-ch-stats">
        <span><small>${STAT_LABELS.hp}</small><b>${stats.hp}</b></span>
        <span><small>${STAT_LABELS.atk}</small><b>${stats.atk}</b></span>
        <span><small>${STAT_LABELS.def}</small><b>${stats.def}</b></span>
        <span><small>${STAT_LABELS.spd}</small><b>${stats.spd}</b></span>
        <span><small>${STAT_LABELS.evasion}</small><b>${stats.evasion}</b></span>
      </div>
      ${noteText ? `<p class="duel-ch-note">${escapeHtml(noteText)}</p>` : ''}
    </div>
  </div>`;
}

function tradeShareHeadHTML(icon, label, keeper, critter) {
  const sp = getSpecies(critter), rarity = getRarity(critter);
  return `<span>${icon} ${label}</span><strong>${escapeHtml(keeper || 'A keeper')}'s ${escapeHtml(sp.name)} · Lv. ${critter.level}</strong><span class="rarity-text rarity-${critter.rarity || rarity.id}">${rarity.name}</span>`;
}

function renderTradeShare(m, dock) {
  if (!dock.length) {
    return `<div class="duel-empty">Your dock is empty! Move a critter into your dock from the Aviary first, then come back to offer a trade.</div>`;
  }
  if (!m.shareId || !dock.some((b) => b.id === m.shareId)) m.shareId = dock[0].id;
  const bf = getButterfly(m.shareId) || dock[0];
  const code = encodeTradeOffer(playerName || 'A keeper', bf);
  const link = code ? buildTradeLink(code) : '';
  return `
    <p class="duel-lede">Pick a critter from your dock to offer. A friend opens your link and chooses one of their own critters to trade back — they receive yours right away, then send you a return code so you receive theirs and the swap completes.</p>
    <div class="section-title">Your dock · pick a critter to offer</div>
    <div class="duel-fighter-grid">${dock.map((b) => duelOwnedCard(b, b.id === bf.id, 'data-trade-share')).join('')}</div>
    <div class="duel-share-panel">
      <div class="duel-share-head">${tradeShareHeadHTML('🔁', 'Offering', playerName, bf)}</div>
      <label class="duel-field-label" for="trade-link-input">Trade link — send this to a friend</label>
      <div class="duel-copy-row">
        <input class="duel-copy-input" id="trade-link-input" type="text" readonly value="${escapeHtml(link)}" aria-label="Trade link" />
        <button class="btn btn-gold duel-copy-btn" type="button" data-trade-copy="link">Copy Link</button>
      </div>
      <label class="duel-field-label" for="trade-code-input">Or share the short trade code</label>
      <div class="duel-copy-row">
        <input class="duel-copy-input" id="trade-code-input" type="text" readonly value="${escapeHtml(code || '')}" aria-label="Trade code" />
        <button class="btn btn-secondary duel-copy-btn" type="button" data-trade-copy="code">Copy Code</button>
      </div>
      <p class="duel-share-note">Trade codes carry only your keeper name and the critter's species, level, stats seed, XP, bond and energy. Use each code with one friend; your critter stays yours until you open their return code.</p>
    </div>`;
}

function renderTradeIncoming(m, dock) {
  const pasteForm = (withLabel) => `
    <form class="duel-paste-form" id="trade-paste-form">
      ${withLabel ? '<label class="duel-field-label" for="trade-paste-input">Friend trade link or code</label>' : ''}
      <div class="duel-copy-row">
        <input class="duel-copy-input" id="trade-paste-input" type="text" autocomplete="off" spellcheck="false" placeholder="Paste a #trade= link or short code" value="${escapeHtml(m.inputCode || '')}" />
        <button class="btn btn-primary duel-copy-btn" type="submit">Load Trade</button>
      </div>
      ${m.pasteError ? `<p class="duel-error">${escapeHtml(m.pasteError)}</p>` : ''}
    </form>`;
  if (!m.incoming) {
    return `
      <p class="duel-lede">Paste a Friend Trade link or code to view an offer or finish a swap. Trade with friends anywhere — rare bees, snails, dragonflies, butterflies and moths all welcome!</p>
      ${pasteForm(true)}
      <div class="duel-empty duel-hint-box">No trade loaded yet. Ask a friend to open <b>🔁 Friend Trade → Trade Offer</b>, then paste their link or code here.</div>`;
  }
  const ch = m.incoming;
  if (ch.kind === 'offer') {
    const owner = escapeHtml(ch.name || 'A friend');
    const isSelf = sameTradeKeeper(ch.name, playerName);
    if (m.selectedId && !dock.some((b) => b.id === m.selectedId)) m.selectedId = null;
    const selected = m.selectedId ? getButterfly(m.selectedId) : null;
    const canAccept = Boolean(selected && !isSelf);
    const picker = dock.length
      ? `<div class="duel-fighter-grid">${dock.map((b) => duelOwnedCard(b, b.id === m.selectedId, 'data-trade-pick')).join('')}</div>`
      : `<div class="duel-empty">Your dock is empty! Move a critter into your dock from the Aviary first so you have something to trade back.</div>`;
    const subLine = selected
      ? `Give ${getSpecies(selected).name} · receive ${getSpecies(ch.critter).name}`
      : 'choose a critter to give';
    return `
      ${tradeCritterCardHTML(ch.critter, `🔁 Trade offer from <b>${owner}</b>`, 'Choose one of your docked critters below to give in return. You receive this critter now; then send the return code so they receive yours.')}
      ${isSelf ? '<p class="duel-error">This is your own trade offer — send the link to a friend instead of opening it yourself.</p>' : ''}
      <div class="section-title">Your critter to give</div>
      ${picker}
      <div class="duel-actions-row">
        <button class="btn btn-gold btn-catch" id="trade-accept-offer-btn" type="button" ${canAccept ? '' : 'disabled'} title="${canAccept ? 'Accept this trade' : 'Pick a critter from your dock'}">
          <span>🤝 Accept Trade</span>
          <span class="btn-sub">${escapeHtml(subLine)}</span>
        </button>
      </div>
      <details class="duel-other-code">
        <summary>Use a different trade code</summary>
        ${pasteForm(false)}
      </details>`;
  }
  if (ch.kind === 'return') {
    const owner = escapeHtml(ch.name || 'A friend');
    const to = escapeHtml(ch.to || 'a keeper');
    const nameMatches = sameTradeKeeper(ch.to, playerName);
    const owned = nameMatches ? state.collection.find((b) => tradeCritterMatches(b, ch.ref)) : null;
    const giveDisplay = owned || ch.ref;
    const giveSp = getSpecies(giveDisplay);
    const receiveSp = getSpecies(ch.critter);
    let blockMsg = '';
    if (!nameMatches) blockMsg = `This return code is for keeper ${to}, but you're playing as ${escapeHtml(playerName || 'a different keeper')}.`;
    else if (!owned) blockMsg = `You no longer have your offered ${giveSp.name} (it may have been released or traded), so this trade can't be completed.`;
    const canComplete = Boolean(nameMatches && owned);
    return `
      ${tradeCritterCardHTML(giveDisplay, `📥 Trade completion from <b>${owner}</b>`, 'Opening this completes your trade: you give your offered critter and receive theirs.')}
      ${tradeCritterCardHTML(ch.critter, `🎁 You will receive <b>${owner}</b>'s critter`, `${owner} already received your critter and sent this return code back to complete the swap.`)}
      ${blockMsg ? `<p class="duel-error">${blockMsg}</p>` : ''}
      <div class="duel-actions-row">
        <button class="btn btn-gold btn-catch" id="trade-complete-btn" type="button" ${canComplete ? '' : 'disabled'} title="${canComplete ? 'Complete this trade' : 'Cannot complete this trade'}">
          <span>✅ Complete Trade</span>
          <span class="btn-sub">${canComplete ? `Give your ${escapeHtml(giveSp.name)} · receive ${escapeHtml(receiveSp.name)}` : 'trade unavailable'}</span>
        </button>
      </div>
      <details class="duel-other-code">
        <summary>Use a different trade code</summary>
        ${pasteForm(false)}
      </details>`;
  }
  return `<div class="duel-empty">That trade code could not be read.</div>${pasteForm(true)}`;
}

function tradeSwapHTML(gave, received) {
  const a = getSpecies(gave), b = getSpecies(received);
  const ar = getRarity(gave), br = getRarity(received);
  return `<div class="trade-swap">
    <div class="trade-side rarity-${gave.rarity || ar.id}">
      <small>You gave</small>
      <strong>${a.art.icon} ${escapeHtml(a.name)}</strong>
      <span>${ar.name} · Lv. ${gave.level}</span>
    </div>
    <span class="trade-arrow" aria-hidden="true">⇄</span>
    <div class="trade-side rarity-${received.rarity || br.id}">
      <small>You received</small>
      <strong>${b.art.icon} ${escapeHtml(b.name)}</strong>
      <span>${br.name} · Lv. ${received.level}</span>
    </div>
  </div>`;
}

function renderTradeReturns() {
  const list = Array.isArray(state.tradeReturns) ? state.tradeReturns : [];
  if (!list.length) {
    return `<div class="duel-empty">No pending returns. When you accept a friend's offer, the return link/code containing the critter you gave is saved here automatically — so you can copy it again any time until your friend completes the swap.</div>`;
  }
  const cards = list.map((r, i) => {
    const gaveSp = SPECIES_BY_ID[r.gaveSpeciesId];
    const recvSp = SPECIES_BY_ID[r.receivedSpeciesId];
    if (!gaveSp || !recvSp) return '';
    const gaveR = RARITIES[gaveSp.rarity], recvR = RARITIES[recvSp.rarity];
    const link = buildTradeLink(r.code);
    return `<article class="trade-return-card rarity-${gaveSp.rarity}">
      <div class="trade-return-head">
        <div class="trade-return-side"><small>You gave</small><strong>${gaveSp.art.icon} ${escapeHtml(gaveSp.name)} <span>${gaveR.name} · Lv. ${r.gaveLevel}</span></strong></div>
        <span class="trade-arrow" aria-hidden="true">⇄</span>
        <div class="trade-return-side"><small>For</small><strong>${recvSp.art.icon} ${escapeHtml(recvSp.name)} <span>${recvR.name} · Lv. ${r.receivedLevel}</span></strong></div>
      </div>
      <p class="duel-ch-note">Send this return link or code to <b>${escapeHtml(r.to)}</b> so they receive your ${escapeHtml(gaveSp.name)} and complete the swap.</p>
      <label class="duel-field-label" for="trade-ret-link-${i}">Return link for ${escapeHtml(r.to)}</label>
      <div class="duel-copy-row">
        <input class="duel-copy-input" id="trade-ret-link-${i}" type="text" readonly value="${escapeHtml(link)}" aria-label="Return link for ${escapeHtml(r.to)}" />
        <button class="btn btn-gold duel-copy-btn" type="button" data-trade-copy-dyn="trade-ret-link-${i}" data-trade-copy-label="Return link">Copy Link</button>
      </div>
      <label class="duel-field-label" for="trade-ret-code-${i}">Or the short return code</label>
      <div class="duel-copy-row">
        <input class="duel-copy-input" id="trade-ret-code-${i}" type="text" readonly value="${escapeHtml(r.code)}" aria-label="Return code for ${escapeHtml(r.to)}" />
        <button class="btn btn-secondary duel-copy-btn" type="button" data-trade-copy-dyn="trade-ret-code-${i}" data-trade-copy-label="Return code">Copy Code</button>
      </div>
      <div class="trade-return-foot">
        <button class="btn btn-ghost trade-return-dismiss" type="button" data-trade-dismiss="${i}" title="Remove this saved return code">Dismiss</button>
      </div>
    </article>`;
  }).join('');
  return `
    <p class="duel-lede">These return codes hold critters you gave when you accepted a friend's offer. Send the link or code to finish the swap — it stays saved here until you dismiss it, even after closing or reloading the game.</p>
    <div class="trade-return-list">${cards}</div>`;
}

function tradeUnlockNoteHTML(res) {
  const from = Number(res.unlockedFrom) || 1;
  const to = Number(res.unlockedTo) || 1;
  if (to <= from) return '';
  const label = to - from === 1 ? `Dimension ${to}` : `Dimensions ${from + 1}–${to}`;
  return `<p class="trade-unlock-note">🌌 ${label} unlocked! Open the <b>Dimension</b> button in the HUD to travel to ${to - from === 1 ? 'it' : 'them'}.</p>`;
}

function renderTradeResult(m) {
  const res = m.result;
  const owner = escapeHtml(res.ownerName || 'your friend');
  if (res.type === 'accepted') {
    return `<div class="trade-result-panel">
      <div class="trade-result-badge">🤝 Trade accepted!</div>
      <p class="duel-lede">You received <b>${escapeHtml(getSpecies(res.received).name)}</b> from ${owner}. One last step: send this return link or code back so ${owner} receives your ${escapeHtml(getSpecies(res.gave).name)} and completes the swap.</p>
      ${tradeSwapHTML(res.gave, res.received)}
      ${res.isNewSpecies ? '<p class="trade-new-species">📖 New species added to your Field Guide!</p>' : ''}
      ${tradeUnlockNoteHTML(res)}
      <div class="duel-share-panel">
        <div class="duel-share-head"><span>🔁 Return to ${owner}</span><strong>${escapeHtml(getSpecies(res.gave).name)} · Lv. ${res.gave.level}</strong></div>
        <label class="duel-field-label" for="trade-return-link-input">Return link — send this back to ${owner}</label>
        <div class="duel-copy-row">
          <input class="duel-copy-input" id="trade-return-link-input" type="text" readonly value="${escapeHtml(res.returnLink || '')}" aria-label="Return trade link" />
          <button class="btn btn-gold duel-copy-btn" type="button" data-trade-copy="return-link">Copy Link</button>
        </div>
        <label class="duel-field-label" for="trade-return-code-input">Or share the short return code</label>
        <div class="duel-copy-row">
          <input class="duel-copy-input" id="trade-return-code-input" type="text" readonly value="${escapeHtml(res.returnCode || '')}" aria-label="Return trade code" />
          <button class="btn btn-secondary duel-copy-btn" type="button" data-trade-copy="return-code">Copy Code</button>
        </div>
        <p class="duel-share-note">Keep this code safe! It's how ${owner} claims your critter and hands theirs over — it's also saved under the 📤 Returns tab so you can copy it again any time.</p>
      </div>
      <div class="duel-actions-row">
        <button class="btn btn-primary" type="button" data-close-modal>Done — back to the meadow</button>
      </div>
    </div>`;
  }
  return `<div class="trade-result-panel">
    <div class="trade-result-badge">🎉 Trade complete!</div>
    <p class="duel-lede">You gave <b>${escapeHtml(getSpecies(res.gave).name)}</b> and received <b>${escapeHtml(getSpecies(res.received).name)}</b> from ${owner}. The trade is all wrapped up — enjoy your new critter!</p>
    ${tradeSwapHTML(res.gave, res.received)}
    ${res.isNewSpecies ? '<p class="trade-new-species">📖 New species added to your Field Guide!</p>' : ''}
    ${tradeUnlockNoteHTML(res)}
    <div class="duel-actions-row">
      <button class="btn btn-primary" type="button" data-close-modal>Back to the meadow</button>
    </div>
  </div>`;
}

function acceptTradeOffer() {
  const m = activeModal;
  if (!m || m.type !== 'trade' || !m.incoming || m.incoming.kind !== 'offer') return;
  const incoming = m.incoming;
  if (sameTradeKeeper(incoming.name, playerName)) {
    sfx.click();
    showToast("That's your own trade offer — send the link to a friend instead.", 'warn', '🔁');
    return;
  }
  const bf = m.selectedId ? getButterfly(m.selectedId) : null;
  if (!bf || !state.dock.includes(bf.id)) {
    sfx.click();
    showToast('Pick a critter from your dock to give in return.', 'warn', '🔁');
    return;
  }
  const gaveSnapshot = { ...bf };
  const res = tradeCritters(bf.id, incoming.critter);
  if (!res.ok) {
    sfx.click();
    showToast('Could not complete that trade.', 'warn', '🔁');
    return;
  }
  const returnCode = encodeTradeReturn(playerName || 'A keeper', gaveSnapshot, incoming.name, incoming.critter);
  const returnLink = returnCode ? buildTradeLink(returnCode) : '';
  if (returnCode) {
    addTradeReturn({
      code: returnCode,
      to: incoming.name,
      gaveSpeciesId: gaveSnapshot.speciesId,
      gaveLevel: gaveSnapshot.level,
      receivedSpeciesId: incoming.critter.speciesId,
      receivedLevel: incoming.critter.level,
    });
  }
  m.result = {
    type: 'accepted', ownerName: incoming.name, gave: gaveSnapshot, received: res.received,
    returnCode, returnLink, isNewSpecies: res.isNewSpecies,
    unlockedFrom: res.unlockedBefore, unlockedTo: res.unlockedAfter,
  };
  sfx.levelUp();
  sfx.pickup();
  showToast(`Trade accepted! You received ${getSpecies(incoming.critter).name}. Return code saved under Returns — send it to ${incoming.name}.`, 'gold', '🤝');
  renderTradeModal();
}

function completeTradeReturn() {
  const m = activeModal;
  if (!m || m.type !== 'trade' || !m.incoming || m.incoming.kind !== 'return') return;
  const ch = m.incoming;
  if (!sameTradeKeeper(ch.to, playerName)) {
    sfx.click();
    showToast(`This return code is for keeper ${ch.to}.`, 'warn', '🔁');
    renderTradeModal();
    return;
  }
  const owned = state.collection.find((b) => tradeCritterMatches(b, ch.ref));
  if (!owned) {
    sfx.click();
    showToast(`You no longer have the ${getSpecies(ch.ref).name} you offered for this trade.`, 'warn', '🔁');
    renderTradeModal();
    return;
  }
  const gaveSnapshot = { ...owned };
  const res = tradeCritters(owned.id, ch.critter);
  if (!res.ok) {
    sfx.click();
    showToast('Could not complete that trade.', 'warn', '🔁');
    return;
  }
  m.result = {
    type: 'completed', ownerName: ch.name, gave: gaveSnapshot, received: res.received, isNewSpecies: res.isNewSpecies,
    unlockedFrom: res.unlockedBefore, unlockedTo: res.unlockedAfter,
  };
  sfx.levelUp();
  sfx.pickup();
  showToast(`Trade complete! You received ${getSpecies(ch.critter).name} from ${ch.name}.`, 'gold', '🎉');
  renderTradeModal();
}

function renderTradeModal() {
  if (!activeModal || activeModal.type !== 'trade') return;
  const m = activeModal;
  const dock = getDock();
  let body = '';
  let tabs = '';
  if (m.result) {
    body = renderTradeResult(m);
  } else {
    const tab = ['incoming', 'returns'].includes(m.tab) ? m.tab : 'offer';
    m.tab = tab;
    body = tab === 'incoming' ? renderTradeIncoming(m, dock) : tab === 'returns' ? renderTradeReturns() : renderTradeShare(m, dock);
    const returnsCount = Array.isArray(state.tradeReturns) ? state.tradeReturns.length : 0;
    tabs = `<div class="tabs duel-tabs" role="tablist">
      <button class="tab-btn ${tab === 'offer' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'offer'}" data-trade-tab="offer">🔁 Trade Offer</button>
      <button class="tab-btn ${tab === 'incoming' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'incoming'}" data-trade-tab="incoming">📥 Incoming Trade${m.incoming ? ' <span>1</span>' : ''}</button>
      <button class="tab-btn ${tab === 'returns' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'returns'}" data-trade-tab="returns">📤 Returns${returnsCount ? ` <span>${returnsCount}</span>` : ''}</button>
    </div>`;
  }
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal duel-modal trade-modal" role="dialog" aria-modal="true" aria-label="Friend Trades">
        <button class="modal-close" type="button" aria-label="Close friend trades" data-close-modal>×</button>
        <div class="duel-head">
          <div class="eyebrow">Share the meadow</div>
          <h2>🔁 Friend Trades</h2>
          <p>Swap critters with friends anywhere — offer one from your dock, share a trade link, and complete the swap with a return code. No server or sign-in needed.</p>
        </div>
        ${tabs}
        <div class="duel-body">${body}</div>
      </div>
    </div>`;
  $$('[data-duel-portrait]', els.modalRoot).forEach((c) => {
    const bf = getButterfly(c.dataset.duelPortrait);
    if (!bf) return;
    renderPortrait(c, bf, { fill: 0.9, offsetY: -2, sparkles: Number(c.dataset.sparkles) || 0, time: 1.1 });
  });
  $$('[data-trade-preview-species]', els.modalRoot).forEach((c) => {
    renderPortrait(c, { speciesId: c.dataset.tradePreviewSpecies, seed: Number(c.dataset.tradePreviewSeed) || 1 }, {
      fill: 0.9, offsetY: -2, sparkles: Number(c.dataset.sparkles) || 0, time: 1.1,
    });
  });
  const backdrop = $('[data-backdrop]', els.modalRoot);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
  $$('[data-close-modal]', backdrop).forEach((b) => b.addEventListener('click', () => { sfx.click(); closeModal(); }));
  $$('[data-trade-tab]', backdrop).forEach((b) => b.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'trade' || activeModal.tab === b.dataset.tradeTab || activeModal.result) return;
    sfx.click();
    activeModal.tab = b.dataset.tradeTab;
    activeModal.pasteError = '';
    renderTradeModal();
  }));
  $$('[data-trade-share]', backdrop).forEach((b) => b.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'trade') return;
    sfx.click();
    activeModal.shareId = b.dataset.tradeShare;
    renderTradeModal();
  }));
  $$('[data-trade-pick]', backdrop).forEach((b) => b.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'trade' || b.disabled) return;
    sfx.click();
    activeModal.selectedId = b.dataset.tradePick;
    renderTradeModal();
  }));
  const copyInputs = {
    link: '#trade-link-input', code: '#trade-code-input',
    'return-link': '#trade-return-link-input', 'return-code': '#trade-return-code-input',
  };
  const copyLabels = {
    link: 'Trade link', code: 'Trade code', 'return-link': 'Return link', 'return-code': 'Return code',
  };
  $$('[data-trade-copy]', backdrop).forEach((b) => b.addEventListener('click', () => {
    const which = b.dataset.tradeCopy;
    const input = $(copyInputs[which] || '', els.modalRoot);
    if (input) copyDuelText(input.value, copyLabels[which] || 'Code', input);
  }));
  $$('[data-trade-copy-dyn]', backdrop).forEach((b) => b.addEventListener('click', () => {
    const input = $(`#${b.dataset.tradeCopyDyn}`, els.modalRoot);
    if (input) copyDuelText(input.value, b.dataset.tradeCopyLabel || 'Code', input);
  }));
  $$('[data-trade-dismiss]', backdrop).forEach((b) => b.addEventListener('click', () => {
    const idx = Number(b.dataset.tradeDismiss);
    const rec = Array.isArray(state.tradeReturns) ? state.tradeReturns[idx] : null;
    if (!rec) return;
    if (b.dataset.confirm !== '1') {
      sfx.click();
      b.dataset.confirm = '1';
      b.classList.add('armed');
      b.textContent = 'Click again to dismiss';
      return;
    }
    sfx.click();
    dismissTradeReturn(rec.code);
    showToast('Saved return code dismissed.', '', '🔁');
    renderTradeModal();
  }));
  const pasteForm = $('#trade-paste-form', backdrop);
  if (pasteForm) {
    pasteForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!activeModal || activeModal.type !== 'trade') return;
      const input = $('#trade-paste-input', pasteForm);
      const raw = input?.value || '';
      activeModal.inputCode = raw;
      const decoded = decodeTradeCode(raw);
      if (!decoded) {
        activeModal.pasteError = 'That trade code or link could not be read — check it was copied completely.';
        renderTradeModal();
        return;
      }
      sfx.click();
      activeModal.incoming = decoded;
      activeModal.selectedId = null;
      activeModal.tab = 'incoming';
      activeModal.pasteError = '';
      activeModal.inputCode = '';
      activeModal.result = null;
      renderTradeModal();
    });
  }
  $('#trade-accept-offer-btn', backdrop)?.addEventListener('click', acceptTradeOffer);
  $('#trade-complete-btn', backdrop)?.addEventListener('click', completeTradeReturn);
}

function openAviary(tab = 'aviary') {
  if (activeModal || activeBattle || !started) return;
  closePopover(true);
  hidePrompt();
  world.setInputEnabled(false);
  world.pause();
  sfx.open();
  activeModal = { type: 'aviary', tab, loop: null };
  renderAviary(false);
}

function buildAviaryCard(bf, inDock, isOut) {
  const sp = getSpecies(bf), rarity = getRarity(bf), stats = getStats(bf), xp = xpInfo(bf);
  const full = bf.energy >= 100, noNectar = state.nectar < FEED_COST;
  const feedDisabled = full || noNectar;
  const feedTitle = full ? 'Already full of energy' : noNectar ? 'Not enough nectar' : `Restores 30 energy, +${feedXp(state.dimension)} XP and +5 bond`;
  const goldenDisabled = state.goldenNectar <= 0;
  const goldenXp = goldenNectarXp(state.dimension);
  const goldenTitle = state.goldenNectar <= 0
    ? 'No Golden Nectar — greet honeybees or dragonflies in the meadow to collect some'
    : `Grants +${goldenXp} XP and +${GOLDEN_NECTAR_BOND} bond`;
  let dockBtn;
  if (inDock) dockBtn = `<button class="btn btn-ghost" type="button" data-avi-action="dock" data-id="${bf.id}">To Aviary</button>`;
  else dockBtn = `<button class="btn btn-secondary" type="button" data-avi-action="dock" data-id="${bf.id}" ${state.dock.length >= DOCK_MAX ? 'disabled title="Your dock is full"' : ''}>${state.dock.length >= DOCK_MAX ? 'Dock full' : 'Move to Dock'}</button>`;
  return `<article class="avi-card rarity-${bf.rarity}">
    <div class="avi-top">
      <div class="avi-portrait"><canvas data-avi-portrait="${bf.id}"></canvas></div>
      <div class="avi-info">
        <div class="avi-name">${sp.name}</div>
        <div class="avi-latin">${sp.latin}</div>
        <div class="avi-badges">
          <span class="rarity-badge rarity-${bf.rarity}">${rarity.name}</span>
          <span class="lv-chip">Lv. ${bf.level}</span>
          <span class="avi-tag kind-tag">${KIND_LABEL[sp.kind]}</span>
          ${inDock ? '<span class="avi-tag">In dock</span>' : '<span class="avi-tag reserve">Aviary</span>'}
          ${isOut ? '<span class="avi-tag out">Set out</span>' : ''}
        </div>
      </div>
    </div>
    <div class="avi-bars">
      ${energyBarHTML(bf)}
      <div class="pop-bar-row"><span class="pop-bar-label">✦ XP</span><div class="bar-track"><div class="bar-fill xp" style="width:${xp.pct}%"></div></div><span class="pop-bar-val">${xp.xp} / ${xp.need}</span></div>
      <div class="pop-bar-row"><span class="pop-bar-label"><span class="pop-heart">♥</span> Bond</span><div class="bar-track"><div class="bar-fill bond" style="width:${bf.bond}%"></div></div><span class="pop-bar-val">${bf.bond} / 100</span></div>
    </div>
    <div class="guide-meta-row">
      <span class="mini-stat">Vigor ${stats.hp}</span><span class="mini-stat">Attack ${stats.atk}</span><span class="mini-stat">Guard ${stats.def}</span><span class="mini-stat">Swift ${stats.spd}</span><span class="mini-stat">Evasion ${stats.evasion}</span>
    </div>
    <div class="avi-actions">
      <button class="btn btn-gold" type="button" data-avi-action="feed" data-id="${bf.id}" ${feedDisabled ? 'disabled' : ''} title="${feedTitle}">🍯 ${full ? 'Full' : `Feed · ${FEED_COST}`}</button>
      <button class="btn btn-golden" type="button" data-avi-action="golden-feed" data-id="${bf.id}" ${goldenDisabled ? 'disabled' : ''} title="${goldenTitle}">✨ Golden · ${state.goldenNectar}</button>
      ${inDock ? `<button class="btn btn-secondary" type="button" data-avi-action="companion" data-id="${bf.id}">${isOut ? 'Call Back' : 'Set Out'}</button>` : ''}
      ${dockBtn}
      <button class="btn btn-release" type="button" data-avi-action="release" data-id="${bf.id}" title="Set ${sp.name} free to make room in the ${COLLECTION_MAX}-critter collection">Release</button>
    </div>
  </article>`;
}

function guideSeed(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 900000) + 1000;
}

function buildGuideCard(sp) {
  const rarity = RARITIES[sp.rarity];
  const entry = state.dex[sp.id] || { caught: 0, seen: 0 };
  const seen = entry.seen > 0 || entry.caught > 0;
  const caught = entry.caught > 0;
  if (!seen) {
    return `<article class="guide-card locked rarity-${sp.rarity}">
      <div class="guide-top">
        <div class="guide-portrait"><canvas data-guide-portrait="${sp.id}" data-locked="1"></canvas></div>
        <div class="guide-info">
          <div class="guide-name">? ? ?</div>
          <div class="guide-latin">Undiscovered species</div>
          <div class="guide-badges"><span class="rarity-badge rarity-${sp.rarity}">${rarity.name}</span></div>
        </div>
      </div>
      <p class="guide-desc">${GUIDE_HINTS[sp.rarity]}</p>
    </article>`;
  }
  const stats = getStats({ speciesId: sp.id, level: RARITIES[sp.rarity].levels[0], variance: 1 });
  return `<article class="guide-card rarity-${sp.rarity}">
    <div class="guide-top">
      <div class="guide-portrait"><canvas data-guide-portrait="${sp.id}"></canvas></div>
      <div class="guide-info">
        <div class="guide-name">${sp.name}</div>
        <div class="guide-latin">${sp.latin}</div>
        <div class="guide-badges">
          <span class="rarity-badge rarity-${sp.rarity}">${rarity.name}</span>
          <span class="avi-tag kind-tag">${KIND_LABEL[sp.kind]}</span>
          ${caught ? `<span class="avi-tag">Caught ×${entry.caught}</span>` : '<span class="avi-tag reserve">Seen only</span>'}
        </div>
      </div>
    </div>
    <p class="guide-desc">${sp.desc}</p>
    <p class="guide-desc guide-host">${sp.hasCaterpillar ? `🐛 Caterpillar food: ${sp.host}` : `🏞️ Habitat: ${sp.host} · Catch wild in the meadow`}</p>
    <div class="guide-meta-row">
      <span class="guide-count">Base stats (Lv. ${RARITIES[sp.rarity].levels[0]}):</span>
      <span class="mini-stat">Vigor ${stats.hp}</span><span class="mini-stat">Attack ${stats.atk}</span><span class="mini-stat">Guard ${stats.def}</span><span class="mini-stat">Swift ${stats.spd}</span><span class="mini-stat">Evasion ${stats.evasion}</span>
    </div>
    <p class="guide-desc" style="font-size:11.5px;font-style:italic;opacity:.8">✦ ${sp.fact}</p>
  </article>`;
}

function buildNurseryCard(item) {
  const sp = SPECIES_BY_ID[item.speciesId], rarity = RARITIES[sp.rarity];
  const pupa = sp.kind === 'moth' ? 'cocoon' : 'chrysalis';
  const isChrys = item.stage === 'chrysalis';
  const canFeed = state.leaves >= FEED_LEAVES_COST;
  const atCap = state.collection.length >= COLLECTION_MAX;
  const remaining = Math.max(0, FEEDS_TO_PUPATE - item.feeds);
  const itemDim = clampDimension(item.dimension ?? 1);
  const [lo, hi] = wildLevelRange(sp.rarity, itemDim);
  const bottom = isChrys
    ? `<div class="nursery-progress">
         <span class="np-label">${sp.kind === 'moth' ? 'Cocoon' : 'Chrysalis'}</span>
         <div class="bar-track"><div class="bar-fill xp" style="width:100%"></div></div>
         <b class="np-count" data-countdown="${item.id}">…</b>
       </div>
       <div class="nursery-actions"><span class="nursery-emerging">✨ Emerging as a ${KIND_LABEL[sp.kind].toLowerCase()} · Lv. ${lo}–${hi}${itemDim > 1 ? ` · Dim. ${itemDim}` : ''}</span></div>
       <p class="nursery-note">${atCap ? `Collection full (${COLLECTION_MAX}/${COLLECTION_MAX}) — release a critter from the Aviary and this ${pupa} will open right away.` : 'It will open on its own — feel free to keep exploring while it pupates.'}</p>`
    : `<div class="nursery-progress">
         <span class="np-label">Munch progress</span>
         <span class="feed-pips" aria-hidden="true">${Array.from({ length: FEEDS_TO_PUPATE }, (_, i) => `<i class="${i < item.feeds ? 'on' : ''}"></i>`).join('')}</span>
         <b>${item.feeds} / ${FEEDS_TO_PUPATE} feeds</b>
       </div>
       <div class="nursery-actions">
         <button class="btn btn-gold" type="button" data-avi-action="nursery-feed" data-id="${item.id}" ${canFeed ? '' : 'disabled'} title="${canFeed ? `Feed ${sp.host}` : 'Not enough leaves yet'}">🍃 Feed leaves <span style="opacity:.65">· ${FEED_LEAVES_COST}</span></button>
       </div>
       <p class="nursery-note">${remaining === 1 ? `One more leafy meal and it will spin its ${pupa}!` : `Feed ${remaining} more times to form a ${pupa}. Leaves regrow over time.`}</p>`;
  return `<article class="nursery-card rarity-${sp.rarity} ${isChrys ? 'is-chrysalis' : ''}" data-nursery-id="${item.id}">
    <div class="nursery-top">
      <div class="nursery-portrait ${isChrys ? 'chrysalis' : 'larva'}"><canvas data-nursery-portrait="${item.id}"></canvas></div>
      <div class="nursery-info">
        <div class="nursery-name">${sp.name}</div>
        <div class="nursery-latin">${sp.latin}</div>
        <div class="nursery-badges"><span class="rarity-badge rarity-${sp.rarity}">${rarity.name}</span><span class="avi-tag kind-tag">${KIND_LABEL[sp.kind]}</span>${item.found ? '<span class="avi-tag reserve">Found hidden</span>' : ''}</div>
        <div class="nursery-host">🌿 Eats ${sp.host}</div>
      </div>
    </div>
    ${bottom}
  </article>`;
}

function updateNurseryCountdowns() {
  if (!activeModal || activeModal.type !== 'aviary' || activeModal.tab !== 'nursery') return;
  const nodes = $$('[data-countdown]', els.modalRoot);
  if (!nodes.length) return;
  const now = Date.now();
  nodes.forEach((el) => {
    const item = getNurseryItem(el.dataset.countdown);
    if (!item) return;
    const ms = item.readyAt - now;
    if (ms <= 0) {
      el.textContent = state.collection.length >= COLLECTION_MAX ? 'Make room' : 'Opening…';
      el.classList.toggle('waiting-room', state.collection.length >= COLLECTION_MAX);
      return;
    }
    el.classList.remove('waiting-room');
    const s = Math.ceil(ms / 1000);
    el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });
}

function renderAviary(preserveScroll = false) {
  if (!activeModal || activeModal.type !== 'aviary') return;
  const m = activeModal;
  const prevBody = $('.aviary-body', els.modalRoot);
  const prevScroll = preserveScroll && prevBody ? prevBody.scrollTop : 0;
  const dock = getDock(), reserve = getReserve(), counts = nurseryCounts();
  const isGuide = m.tab === 'guide';
  const isNursery = m.tab === 'nursery';
  let bodyHTML;
  if (isGuide) {
    bodyHTML = `<div class="guide-grid">${SPECIES.map(buildGuideCard).join('')}</div>`;
  } else if (isNursery) {
    if (!state.nursery.length) {
      bodyHTML = `<div class="empty-state">
        <span class="empty-emoji">🐛</span>
        <h3>Nothing pupating in the nursery yet</h3>
        <p>Look for wiggly caterpillars on leafy stalks near the flower drifts (lime dots on the map) and press <kbd style="background:rgba(44,36,51,.08);color:#2c2433;border-color:rgba(44,36,51,.14)">E</kbd> to pick one up. Also check for a glint tucked under trees, flower drifts or leafy nooks — hidden chrysalises and cocoons can be brought here too!</p>
        <button class="btn btn-primary" type="button" data-close-modal>Back to the meadow</button>
      </div>`;
    } else {
      bodyHTML = `<div class="nursery-care">
        <div class="leaf-stock"><span class="leaf-ico">🍃</span><div><small>Leaves</small><strong>${state.leaves}<span> / ${LEAVES_CAP}</span></strong></div></div>
        <p>Feed each caterpillar <b>${FEEDS_TO_PUPATE}</b> leafy meals (<b>${FEED_LEAVES_COST} leaves</b> each) to turn it into a chrysalis or cocoon. It then emerges on its own as a <b>${'butterfly or moth'}</b> of its species at a random level — about <b>${Math.round(CHRYSALIS_MS / 1000)}s</b> after pupating. Leaves regrow every ${Math.round(LEAVES_REGEN_MS / 1000)}s, up to ${LEAVES_CAP}.</p>
      </div>
      <div class="nursery-grid">${state.nursery.map(buildNurseryCard).join('')}</div>`;
    }
  } else if (!state.collection.length) {
    bodyHTML = `<div class="empty-state">
      <span class="empty-emoji">🦋</span>
      <h3>Your aviary is waiting</h3>
      <p>No critters yet! Glide into the meadow, find a wild butterfly, moth, special bee, snail or dragonfly, and press <kbd style="background:rgba(44,36,51,.08);color:#2c2433;border-color:rgba(44,36,51,.14)">E</kbd> (or click it) when you're close. Catch one and it will move straight into your dock.</p>
      <button class="btn btn-primary" type="button" data-close-modal>Back to the meadow</button>
    </div>`;
  } else {
    bodyHTML = '';
    if (dock.length) {
      bodyHTML += `<div class="section-title">In your dock · ${dock.length} / ${DOCK_MAX}</div><div class="aviary-grid">${dock.map((bf) => buildAviaryCard(bf, true, state.companionId === bf.id)).join('')}</div>`;
    }
    if (reserve.length) {
      bodyHTML += `<div class="section-title">In the aviary · ${reserve.length} resting</div><div class="aviary-grid">${reserve.map((bf) => buildAviaryCard(bf, false, false)).join('')}</div>`;
    }
  }
  const footLeft = isNursery
    ? `Leaves regrow every ${Math.round(LEAVES_REGEN_MS / 1000)}s · chrysalises &amp; cocoons hatch on their own.`
    : isGuide
      ? 'Every butterfly & moth has a caterpillar — special bees, snails & dragonflies live wild in the meadow.'
      : `Dock ${dock.length} of ${DOCK_MAX} · new catches go to the aviary when the dock is full.`;
  const footRight = isNursery
    ? `Raised ${state.stats.raised || 0} · Pupating now: ${counts.chrysalises}`
    : `Seen ${seenCount()} of ${TOTAL_SPECIES} species`;
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal aviary-modal" role="dialog" aria-modal="true" aria-label="Aviary, nursery and field guide">
        <button class="modal-close" type="button" aria-label="Close collection" data-close-modal>×</button>
        <header class="aviary-head">
          <div>
            <div class="eyebrow">Your collection</div>
            <h2>Aviary, Nursery &amp; Field Guide</h2>
          </div>
          <div class="aviary-summary">
            <span class="summary-pill${state.collection.length >= COLLECTION_MAX ? ' is-full' : ''}">🦋 Collection <strong>${state.collection.length}/${COLLECTION_MAX}</strong></span>
            <span class="summary-pill">📖 Species <strong>${discoveredCount()}/${TOTAL_SPECIES}</strong></span>
            <span class="summary-pill">🍯 Nectar <strong>${state.nectar}</strong></span>
            <span class="summary-pill">✨ Golden <strong>${state.goldenNectar}</strong></span>
            <span class="summary-pill">🍬 Bait <strong>${state.bait}</strong></span>
            <span class="summary-pill">🍃 Leaves <strong>${state.leaves}</strong></span>
          </div>
        </header>
        <div class="tabs" role="tablist">
          <button class="tab-btn ${!isGuide && !isNursery ? 'active' : ''}" type="button" role="tab" aria-selected="${!isGuide && !isNursery}" data-tab="aviary">🦋 Aviary <span>${state.collection.length}</span></button>
          <button class="tab-btn ${isNursery ? 'active' : ''}" type="button" role="tab" aria-selected="${isNursery}" data-tab="nursery">🐛 Nursery <span>${counts.total}</span></button>
          <button class="tab-btn ${isGuide ? 'active' : ''}" type="button" role="tab" aria-selected="${isGuide}" data-tab="guide">📖 Field Guide <span>${discoveredCount()} / ${TOTAL_SPECIES}</span></button>
        </div>
        <div class="aviary-body">${bodyHTML}</div>
        <footer class="aviary-foot">
          <span>${footLeft}</span>
          <span>${footRight}</span>
        </footer>
      </div>
    </div>`;
  // portraits (adults, caterpillars, chrysalises, field guide)
  $$('[data-avi-portrait]', els.modalRoot).forEach((c, i) => {
    const bf = getButterfly(c.dataset.aviPortrait);
    if (!bf) return;
    const r = getRarity(bf);
    renderPortrait(c, bf, { fill: 0.92, offsetY: -2, sparkles: r.sparkle > 0 ? r.sparkle * 4 : 0, time: 0.9 + i * 0.37 });
  });
  $$('[data-nursery-portrait]', els.modalRoot).forEach((c, i) => {
    const item = getNurseryItem(c.dataset.nurseryPortrait);
    if (!item) return;
    const rect = c.getBoundingClientRect();
    const w = Math.round(rect.width || 112), h = Math.round(rect.height || 98);
    if (item.stage === 'chrysalis') renderChrysalisPortrait(c, item, { width: w, height: h, fill: 0.95, time: 0.9 + i * 0.4 });
    else renderCaterpillarPortrait(c, item, { width: w, height: h, fill: 0.98, time: 0.9 + i * 0.4 });
  });
  $$('[data-guide-portrait]', els.modalRoot).forEach((c, i) => {
    const sp = SPECIES_BY_ID[c.dataset.guidePortrait];
    if (!sp) return;
    renderPortrait(c, { speciesId: sp.id, seed: guideSeed(sp.id) }, {
      fill: 0.92, offsetY: -2, sparkles: c.dataset.locked ? 0 : RARITIES[sp.rarity].sparkle * 4, time: 0.9 + i * 0.31, glow: false,
    });
  });
  const body = $('.aviary-body', els.modalRoot);
  if (body && prevScroll) body.scrollTop = prevScroll;
  updateNurseryCountdowns();

  const backdrop = $('[data-backdrop]', els.modalRoot);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
  $$('[data-close-modal]', backdrop).forEach((b) => b.addEventListener('click', () => { sfx.click(); closeModal(); }));
  $$('.tab-btn', backdrop).forEach((b) => b.addEventListener('click', () => {
    if (!activeModal || activeModal.type !== 'aviary') return;
    sfx.click();
    activeModal.tab = b.dataset.tab;
    renderAviary(false);
  }));
  body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-avi-action]');
    if (!btn || btn.disabled) return;
    const id = btn.dataset.id, action = btn.dataset.aviAction;
    if (action === 'nursery-feed') {
      const res = feedCaterpillar(id);
      if (!res.ok) {
        showToast(res.reason === 'leaves' ? `Not enough leaves — they regrow every ${Math.round(LEAVES_REGEN_MS / 1000)}s.` : 'This one is already pupating!', 'warn', '🍃');
        return;
      }
      const sp = SPECIES_BY_ID[res.item.speciesId];
      if (res.pupated) {
        sfx.pupate();
        showToast(`${sp.kind === 'moth' ? 'Cocoon' : 'Chrysalis'} formed! ${sp.name} will emerge in ${Math.round(CHRYSALIS_MS / 1000)}s.`, 'gold', '✨');
      } else {
        sfx.munch();
        showToast(`Munch munch! ${sp.name} grew a little (${res.item.feeds}/${FEEDS_TO_PUPATE}).`, 'good', '🍃');
      }
      return;
    }
    const bf = getButterfly(id);
    if (!bf) return;
    const sp = getSpecies(bf);
    if (action === 'release') {
      if (btn.dataset.confirm !== '1') {
        btn.dataset.confirm = '1';
        btn.classList.add('armed');
        btn.textContent = 'Release?';
        return;
      }
      const res = releaseButterfly(id);
      if (res.ok) {
        sfx.release();
        const backLine = sp.kind === 'snail' ? 'crawled back into the meadow' : sp.kind === 'dragonfly' ? 'darted back into the meadow' : sp.kind === 'bee' ? 'buzzed back into the meadow' : 'fluttered back into the meadow';
        showToast(`${sp.name} ${backLine}. Collection ${state.collection.length}/${COLLECTION_MAX}.`, '', '🕊️');
      }
      return;
    }
    if (action === 'feed') {
      const res = feedButterfly(id);
      if (!res.ok) {
        showToast(res.reason === 'nectar' ? 'Not enough nectar! Win a duel or catch a wild critter to earn more.' : `${sp.name} is already full of nectar.`, 'warn', '🍯');
        return;
      }
      sfx.feed();
      showToast(`${sp.name}: +${res.energyGained} energy · +${res.xpGain} XP · +${FEED_BOND_DISPLAY} bond`, 'good', '🍯');
      if (res.levelUps > 0) { sfx.levelUp(); showToast(`Level up! ${sp.name} reached Lv. ${res.newLevel}.`, 'gold', '✨'); }
    } else if (action === 'golden-feed') {
      const res = feedGoldenNectar(id);
      if (!res.ok) {
        if (res.reason === 'none') showToast('No Golden Nectar! Greet honeybees or dragonflies in the meadow to collect some.', 'warn', '✨');
        return;
      }
      sfx.feed();
      showToast(`${sp.name}: Golden Nectar · +${res.xpGain} XP · +${res.bondGain} bond`, 'good', '✨');
      if (res.levelUps > 0) { sfx.levelUp(); showToast(`Level up! ${sp.name} reached Lv. ${res.newLevel}.`, 'gold', '✨'); }
    } else if (action === 'dock') {
      const res = toggleDock(id);
      if (!res.ok) { showToast('Your dock is full (5/5). Send one critter to the aviary first.', 'warn', '🪹'); return; }
      sfx.click();
      showToast(res.inDock ? `${sp.name} moved into your dock.` : `${sp.name} moved to your aviary.`, '', res.inDock ? sp.art.icon : '🏡');
    } else if (action === 'companion') {
      const out = toggleCompanion(id);
      if (out) {
        sfx.setOut();
        const outLine = sp.kind === 'snail' ? 'crawls out beside you!' : sp.kind === 'dragonfly' ? 'zips out beside you!' : sp.kind === 'bee' ? 'buzzes out beside you!' : 'flutters out beside you!';
        showToast(`${sp.name} ${outLine}`, 'good', sp.art.icon);
      }
      else { sfx.recall(); showToast(`${sp.name} settled back into the dock.`, '', '🏡'); }
    }
  });
}

// ===========================================================================
// Nursery ticker & emergence celebrations
// ===========================================================================
function graphicsStatusText() {
  const info = world?.getPerfInfo ? world.getPerfInfo() : null;
  if (!info) return '';
  const tierLabel = { high: 'High', balanced: 'Balanced', low: 'Performance' }[info.tier] || info.tier;
  if (info.graphicsMode === 'auto') return `Auto — currently ${tierLabel} · ${Math.round(info.fps)} fps`;
  return `${tierLabel} (fixed) · ${Math.round(info.fps)} fps`;
}

function refreshGraphicsUI() {
  if (!activeModal || activeModal.type !== 'help') return;
  const status = $('#gfx-status', els.modalRoot);
  if (status) status.textContent = graphicsStatusText();
  $$('.gfx-btn', els.modalRoot).forEach((b) => b.classList.toggle('active', b.dataset.gfx === state.graphicsMode));
}

function onTickerTick() {
  if (!world) return;
  // Leaves slowly regrow (works offline using saved timestamps).
  regenLeaves();
  refreshGraphicsUI();
  if (!started) return;
  updateNurseryCountdowns();
  // Any chrysalis / cocoon whose timer is done emerges automatically while there's room.
  const due = processEmergence();
  if (due.length) {
    for (const res of due) emergenceQueue.push(res);
    sfx.emerge();
    flushEmergenceCelebrations();
  }
  // At 100/100, ready pupae wait safely — nudge the player once and refresh the Nursery card.
  const nowMs = Date.now();
  const readyWaiting = state.nursery.some((n) => n.stage === 'chrysalis' && n.readyAt <= nowMs);
  const capFull = state.collection.length >= COLLECTION_MAX;
  if (readyWaiting && capFull) {
    if (!blockedPupaNotified) {
      blockedPupaNotified = true;
      showToast(`A pupa is ready to open, but your collection is full (${COLLECTION_MAX}/${COLLECTION_MAX}). Release a critter from the Aviary to make room.`, 'warn', '✨');
      if (activeModal?.type === 'aviary') renderAviary(true);
    }
  } else if (!capFull) {
    blockedPupaNotified = false;
  }
  // Randomly regenerate wild butterflies/moths, caterpillars and hidden pupae.
  manageWildlife(performance.now());
}

function flushEmergenceCelebrations() {
  if (!started || activeModal || activeBattle || !emergenceQueue.length) return;
  const res = emergenceQueue.shift();
  if (!res) return;
  // Make sure no stale tutorial UI blocks the celebration.
  hidePrompt();
  closePopover(true);
  world.setInputEnabled(false);
  world.pause();
  activeModal = { type: 'emergence', loop: null };
  const sp = res.species, bf = res.butterfly, rarity = RARITIES[bf.rarity];
  const pupa = sp.kind === 'moth' ? 'cocoon' : 'chrysalis';
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal result-modal rarity-${bf.rarity}" role="dialog" aria-modal="true" aria-label="${sp.name} emerged">
        <div class="result-badge">✦ Emerged!</div>
        <canvas class="result-portrait" id="emergence-portrait"></canvas>
        <h2>${sp.name} emerged!</h2>
        <p>Your ${pupa} opened and a beautiful ${KIND_LABEL[sp.kind].toLowerCase()} fluttered out${res.isNewSpecies ? ' — a brand-new species for your field guide!' : '!'} ${res.inDock ? 'It fluttered straight into your dock.' : 'Your dock is full, so it settled into your aviary.'}</p>
        <div class="result-chips">
          <span class="result-chip">${KIND_LABEL[sp.kind]}</span>
          <span class="result-chip">${rarity.name}</span>
          <span class="result-chip">Level<b>${bf.level}</b></span>
          <span class="result-chip">Energy<b>${bf.energy}</b></span>
        </div>
        <div class="result-actions">
          <button class="btn btn-primary" type="button" data-emerge-close>Lovely!</button>
          ${res.inDock ? `<button class="btn btn-gold" type="button" id="emerge-feed-btn">🍯 Feed ${sp.name}</button>` : ''}
        </div>
      </div>
    </div>`;
  const c = $('#emergence-portrait');
  if (c) renderPortrait(c, bf, { width: 260, height: 210, fill: 0.9, sparkles: rarity.sparkle > 0 ? rarity.sparkle * 5 : 0, time: 1.4, glow: rarity.sparkle > 0 });
  const backdrop = $('[data-backdrop]', els.modalRoot);
  const done = (openFeed) => {
    sfx.click();
    closeModal(true);
    if (openFeed) openPopover(bf.id);
    setTimeout(flushEmergenceCelebrations, 380);
  };
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(false); });
  $('[data-emerge-close]', backdrop)?.addEventListener('click', () => done(false));
  $('#emerge-feed-btn', backdrop)?.addEventListener('click', () => done(true));
}

// ===========================================================================
// Help modal
// ===========================================================================
function openHelp() {
  if (activeModal || activeBattle) return;
  closePopover(true);
  hidePrompt();
  if (started) world.setInputEnabled(false);
  world.pause();
  sfx.unlock(); sfx.open();
  activeModal = { type: 'help', loop: null, aboveStart: !started };
  helpResetArmed = false;
  renderHelp();
}

function renderHelp() {
  if (!activeModal || activeModal.type !== 'help') return;
  const isAbove = Boolean(activeModal.aboveStart);
  const raritySteps = RARITY_ORDER.map((r) => {
    const rr = RARITIES[r];
    return `<div class="rarity-step rarity-${r}"><strong>${rr.name}</strong><small>×${rr.mult.toFixed(2)} strength · ${rr.sparkle > 0 ? 'sparkles' : 'no sparkle'}</small></div>`;
  }).join('');
  const gfxLabels = { auto: 'Auto', high: 'High', balanced: 'Balanced', low: 'Performance' };
  const gfxTitles = {
    auto: 'Automatically adapts to hold 60 fps (at least 30)',
    high: 'Full quality: higher resolution, bloom, 2048 shadows, 14k grass',
    balanced: 'Great visuals with lighter shadows and grass',
    low: 'Fastest: no bloom or shadows, lighter resolution and 4.5k grass',
  };
  const gfxBtns = GRAPHICS_MODES.map((mode) => `<button type="button" class="gfx-btn${state.graphicsMode === mode ? ' active' : ''}" data-gfx="${mode}" title="${gfxTitles[mode]}">${gfxLabels[mode]}</button>`).join('');
  els.modalRoot.innerHTML = `
    <div class="modal-backdrop${isAbove ? ' above-start' : ''}" data-backdrop>
      <div class="modal help-modal" role="dialog" aria-modal="true" aria-label="How to play">
        <button class="modal-close" type="button" aria-label="Close help" data-close-modal>×</button>
        <div class="help-head">
          <div class="eyebrow">Field notes</div>
          <h2>How to play Flutterfield</h2>
          <p>A pocket guide to gliding, catching, raising caterpillars and friendly duels — ${SPECIES_BY_KIND.butterfly.length} butterflies, ${SPECIES_BY_KIND.moth.length} moths, plus ${SPECIES_BY_KIND.bee.length} special bees, ${SPECIES_BY_KIND.snail.length} snails &amp; ${SPECIES_BY_KIND.dragonfly.length} dragonflies.</p>
        </div>
        <div class="help-grid">
          <div class="help-card"><span class="help-ico">🧭</span><div><h3>Glide around the meadow</h3><p><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> or arrow keys to glide, <kbd>Shift</kbd> to dash. Drag to look around and scroll to zoom. Click the <b>Meadow Map</b> to fly there. Wild butterflies, moths, caterpillars and hidden pupae keep regenerating around the meadow — and snails, bees &amp; dragonflies are friendly locals you can say hello to: look for their peach, gold and teal markers on the map. Rare <b>special bees, snails and dragonflies</b> shimmer in the meadow as diamond gems and can be approached and caught too!</p></div></div>
          <div class="help-card"><span class="help-ico">🦋</span><div><h3>Approach &amp; catch</h3><p>Get close to a wild butterfly, moth, special bee, snail or dragonfly — when a glowing ring appears, press <kbd>E</kbd>, click it, or use the approach prompt. Catch odds depend on rarity; a failed swing lets it escape for a while. Your collection is capped at <b>${COLLECTION_MAX}</b> adults, so release critters you don't need to make room.<br><br><b>Sweet Bait 🍬</b> — in an encounter, press <b>Scatter Sweet Bait</b> before swinging to sharply raise catch chance (to at least <b>${Math.round(BAIT_MIN_CHANCE * 100)}%</b>, up to 97%) without needing to win a duel. You start with ${BAIT_START}; garden snails share more.</p></div></div>
          <div class="help-card"><span class="help-ico">⚔️</span><div><h3>Send out a critter to duel</h3><p>In an encounter, choose <b>Send Out</b> instead of catching. Pick a fighter from your dock and duel side-by-side. Dueling costs ${BATTLE_ENERGY} energy; winning earns nectar, XP and calms the wild critter, boosting its catch chance by up to +34%.<br><br><b>Stats:</b> Vigor (HP), Attack, Guard (damage reduction), Swift (turn order) and <b>Evasion</b> — a chance to dodge an incoming attack outright, pitting the defender's Evasion against the attacker's Swift.</p></div></div>
          <div class="help-card"><span class="help-ico">🍯</span><div><h3>Feed your dock</h3><p>Tap a critter in your dock, then <b>Feed Nectar</b> (${FEED_COST} nectar): +${FEED_ENERGY} energy, +${feedXp()} XP and +${FEED_BOND} bond in every dimension. Tired critters (under ${BATTLE_ENERGY} energy) can't duel until fed. Feeding can trigger a level-up!<br><br><b>Golden Nectar ✨</b> is a special honey from <b>honeybees and dragonflies</b> — feed a drop to any critter for <b>+${goldenNectarXp(state.dimension)} XP</b> and +${GOLDEN_NECTAR_BOND} bond in Dimension ${clampDimension(state.dimension)}. Golden Nectar gives <b>20% more XP in every new dimension</b> (+${goldenNectarXp(1)} in D1, +${goldenNectarXp(2)} in D2, +${goldenNectarXp(3)} in D3, ...). Regular feed XP and duel XP stay the same. It costs no regular nectar, works even at full energy, and critters have <b>no level cap (${formatLevelCap()})</b>.</p></div></div>
          <div class="help-card"><span class="help-ico">🌌</span><div><h3>Endless dimensions</h3><p>When any critter reaches <b>Lv. ${DIMENSION_LEVEL_STEP}</b>, <b>Dimension 2</b> unlocks. Reach <b>Lv. ${DIMENSION_LEVEL_STEP * 2}</b> with any critter to unlock Dimension 3, then Lv. ${DIMENSION_LEVEL_STEP * 3}, and so on forever. Every dimension has its own colour palette and wild critters <b>+${DIMENSION_LEVEL_STEP} levels</b> stronger; wild levels stay fixed per dimension. Golden Nectar gives <b>20% more XP each new dimension</b>, while critters can keep levelling forever with <b>no level cap (${formatLevelCap()})</b>. Travel any time from the <b>Dimension</b> button in the HUD.</p></div></div>
          <div class="help-card"><span class="help-ico">⚔️</span><div><h3>Friend Duels</h3><p>Open the <b>⚔️</b> button in the HUD for two modes. <b>Share a Challenge / Battle a Friend</b> sends a link or code so anyone can battle an AI copy of your docked critter anytime. <b>🟢 Live Duel</b> creates a 6-character room code — your friend joins with the code and you fight in real time over WebRTC, each controlling your own critter and picking a move every turn. Live duels need both players online with internet access; both modes cost ${BATTLE_ENERGY} energy and wins earn nectar, XP and bond.</p></div></div>
          <div class="help-card"><span class="help-ico">🌍</span><div><h3>Meadow Visits (co-op)</h3><p>Open the <b>🌍</b> button in the HUD to hang out in a friend's live meadow! <b>Open My Meadow</b> creates a 6-character room code; your friend opens the same panel, enters the code and joins you. You'll see each other's keeper and set-out companion moving around in real time — glide together, explore and say hi. The guest sees the host's meadow dimension and wildlife, while both keep their own critters, collection, rewards and save. Live visits need both players online with internet access; click the visit pill at the top or open 🌍 to leave.</p></div></div>
          <div class="help-card"><span class="help-ico">🔁</span><div><h3>Friend Trades</h3><p>Open the <b>🔁</b> button in the HUD to trade critters with friends. Offer any docked critter and share the trade link/code; your friend opens it, picks one of their docked critters to give in return, and receives yours right away. They then get a return code — saved under the <b>📤 Returns</b> tab so it can't be lost — and you open it to hand over your offered critter, receive theirs and complete the swap. High-level traded critters immediately unlock matching dimensions. Trades preserve species, level, stats seed, XP, bond and energy, work at the ${COLLECTION_MAX}-critter cap, and need no server.</p></div></div>
          <div class="help-card"><span class="help-ico">🏡</span><div><h3>Dock of five, 100 collection &amp; Release</h3><p>Your dock holds five adults; extra catches wait in the aviary. The whole collection (dock + aviary) is capped at <b>${COLLECTION_MAX}</b> critters — catches and emergences pause at ${COLLECTION_MAX}/${COLLECTION_MAX} until you <b>Release</b> one from a card or dock popover. Released critters head back into the meadow and free a slot; releasing a full collection lets waiting chrysalises open right away.</p></div></div>
          <div class="help-card"><span class="help-ico">✨</span><div><h3>Set out a companion</h3><p>Use <b>Set Out</b> on a docked critter to have it flutter or crawl beside you in the meadow. Rare, Epic and Legendary species really do sparkle — the rarer they are, the stronger and sparklier.</p></div></div>
          <div class="help-card wide"><span class="help-ico">🐛</span><div><h3>Caterpillars, hidden chrysalises &amp; meadow friends</h3><p>Every butterfly and moth starts life as a caterpillar! Pick up wiggly caterpillars near flower drifts (lime dots on the map), then feed them leaves in the <b>Nursery</b> — ${FEED_LEAVES_COST} leaves per meal, ${FEEDS_TO_PUPATE} meals to pupate into a jade chrysalis or silken cocoon. They open on their own about ${Math.round(CHRYSALIS_MS / 1000)}s later at a random level. Leaves regrow every ${Math.round(LEAVES_REGEN_MS / 1000)}s, up to ${LEAVES_CAP}. Special bees, snails &amp; dragonflies (diamond gems on the map) don't pass through a nursery — catch them wild!<br><br><b>Hidden pupae:</b> keep an eye out for a glint tucked under a tree, flower drift or leafy nook — a wild chrysalis or cocoon you can investigate with <kbd>E</kbd> and take to the Nursery (it's already pupated and emerges in roughly 15–25s).<br><br><b>Meadow friends:</b> get close to an ordinary garden snail 🐌, honeybee 🐝 or dragonfly 🐉 and press <kbd>E</kbd> to say hello. A snail shares a leaf and a pinch of <b>Sweet Bait</b> (+1 🍃 &amp; +1 🍬), a honeybee shares a drop of <b>Golden Nectar</b> (+1 ✨ — feed it to a critter for bonus XP), and a dragonfly brings nectar, a leaf and a drop of <b>Golden Nectar</b> (+1 🍯 &amp; +1 🍃 &amp; +1 ✨) — then each needs a short rest before another greeting.</p></div></div>
        </div>
        <div class="help-rarity">
          <h3>Rarity &amp; strength</h3>
          <div class="rarity-scale">${raritySteps}</div>
        </div>
        <div class="help-graphics">
          <div class="hg-row">
            <div><h3>Graphics quality</h3><p id="gfx-status">${graphicsStatusText()}</p></div>
            <div class="gfx-options" role="group" aria-label="Graphics quality mode">${gfxBtns}</div>
          </div>
          <p class="hg-note">Auto mode watches your frame-rate: it trims resolution, bloom, shadows and grass first to protect 30 fps, and steps up to High once your machine holds a smooth 60. Duels pause the 3D meadow completely.</p>
        </div>
        <div class="help-stats">
          <span class="summary-pill">🦋 Caught <strong>${state.stats.caught}</strong></span>
          <span class="summary-pill">🕊️ Released <strong>${state.stats.released || 0}</strong></span>
          <span class="summary-pill">🏆 Duels won <strong>${state.stats.battlesWon}</strong></span>
          <span class="summary-pill">🍯 Feeds <strong>${state.stats.fed}</strong></span>
          <span class="summary-pill">✨ Golden Nectar fed <strong>${state.stats.goldenNectarFed || 0}</strong></span>
          <span class="summary-pill">🔁 Trades <strong>${state.stats.traded || 0}</strong></span>
          <span class="summary-pill">🍬 Bait used <strong>${state.stats.baitUsed || 0}</strong></span>
          <span class="summary-pill">🐛 Raised <strong>${state.stats.raised || 0}</strong></span>
          <span class="summary-pill">✨ Hidden finds <strong>${state.stats.foundChrysalises || 0}</strong></span>
          <span class="summary-pill">👋 Friends greeted <strong>${state.stats.friendsGreeted || 0}</strong></span>
          <span class="summary-pill">📖 Species <strong>${discoveredCount()}/${TOTAL_SPECIES}</strong></span>
          <span class="summary-pill">${dimensionIcon(state.dimension)} Dimension <strong>${state.dimension} · ${dimensionName(state.dimension)}</strong></span>
        </div>
        <div class="help-save-note">Playing as <b id="help-player-name"></b> — your meadow is saved under this keeper name. Resetting erases only this name's save.</div>
        <div class="help-actions">
          <button class="reset-btn" type="button" id="reset-btn">Reset meadow progress</button>
          <button class="btn btn-primary" type="button" data-close-modal>Back to the ${isAbove ? 'title' : 'meadow'}</button>
        </div>
      </div>
    </div>`;
  const helpName = $('#help-player-name', els.modalRoot);
  if (helpName) helpName.textContent = playerName || 'this keeper';
  const backdrop = $('[data-backdrop]', els.modalRoot);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
  $$('[data-close-modal]', backdrop).forEach((b) => b.addEventListener('click', () => { sfx.click(); closeModal(); }));
  $$('.gfx-btn', backdrop).forEach((b) => b.addEventListener('click', () => {
    const mode = b.dataset.gfx;
    if (!GRAPHICS_MODES.includes(mode)) return;
    sfx.click();
    setGraphicsMode(mode);
    world.setGraphicsMode(mode);
    refreshGraphicsUI();
  }));
  const resetBtn = $('#reset-btn', backdrop);
  resetBtn.addEventListener('click', () => {
    if (!helpResetArmed) {
      helpResetArmed = true;
      resetBtn.classList.add('armed');
      resetBtn.textContent = 'Click again to erase everything';
      return;
    }
    helpResetArmed = false;
    if (coop) endCoop('', '', '');
    resetGame();
    applyDimensionTheme();
    resetWildPopulation();
    emergenceQueue = [];
    if (getCompanion()) world.setCompanion(null);
    closeModal(true);
    showToast('A fresh meadow! Pick a new starter butterfly.', 'good', '🌱');
    setTimeout(() => window.location.reload(), 700);
  });
}

// ===========================================================================
// Minimap
// ===========================================================================
function drawMinimap() {
  const canvas = els.mapCanvas;
  if (!canvas || !world) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const size = Math.round(MAP_SIZE * dpr);
  if (canvas.width !== size || canvas.height !== size) { canvas.width = size; canvas.height = size; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, MAP_SIZE, MAP_SIZE);
  const C = MAP_C, R = MAP_R, sc = MAP_SCALE;
  const snap = world.getSnapshots();
  const t = performance.now() / 1000;

  ctx.save();
  ctx.beginPath(); ctx.arc(C, C, R, 0, Math.PI * 2); ctx.clip();
  let g = ctx.createRadialGradient(C - 18, C - 22, 6, C, C, R);
  g.addColorStop(0, '#a4c680'); g.addColorStop(0.55, '#7aa563'); g.addColorStop(1, '#4b7a50');
  ctx.fillStyle = g; ctx.fillRect(0, 0, MAP_SIZE, MAP_SIZE);

  // soft meadow rings
  ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 1;
  for (const rr of [0.38, 0.68]) { ctx.beginPath(); ctx.arc(C, C, R * rr, 0, Math.PI * 2); ctx.stroke(); }

  // flower drifts
  for (const c of world.clusters) {
    const x = C + c.x * sc, y = C + c.z * sc;
    ctx.globalAlpha = 0.5; ctx.fillStyle = c.color;
    ctx.beginPath(); ctx.arc(x, y, Math.max(2.2, c.radius * sc * 0.9), 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // trees (just the nearby landmarks)
  for (const tr of world.treeSpecs.slice(0, 8)) {
    const x = C + tr.x * sc, y = C + tr.z * sc;
    ctx.fillStyle = tr.type === 'blossom' ? 'rgba(240,160,185,.85)' : (tr.type === 'oak' ? 'rgba(44,86,52,.92)' : 'rgba(66,112,70,.85)');
    ctx.beginPath(); ctx.arc(x, y, tr.type === 'oak' ? 4.6 : 3.4, 0, Math.PI * 2); ctx.fill();
  }

  // pond
  const px = C + POND.x * sc, py = C + POND.z * sc;
  g = ctx.createRadialGradient(px - 2, py - 2, 1, px, py, 8.1 * sc);
  g.addColorStop(0, '#b6e2ee'); g.addColorStop(1, '#4b94b5');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(px, py, 8.1 * sc, 5.9 * sc, -0.15, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1; ctx.stroke();

  // view wedge + focus
  const fx = C + snap.focusX * sc, fy = C + snap.focusZ * sc;
  const fwdAng = Math.atan2(-Math.cos(snap.yaw), -Math.sin(snap.yaw));
  const wg = ctx.createRadialGradient(fx, fy, 2, fx, fy, 36);
  wg.addColorStop(0, 'rgba(255,255,255,.4)'); wg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = wg;
  ctx.beginPath(); ctx.moveTo(fx, fy); ctx.arc(fx, fy, 36, fwdAng - 0.5, fwdAng + 0.5); ctx.closePath(); ctx.fill();

  // butterflies
  for (const w of snap.wilds) {
    const x = C + w.x * sc, y = C + w.z * sc;
    const rr = RARITIES[w.rarity];
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.2 + w.x * 0.7 + w.z * 0.4);
    if (rr.sparkle > 0) {
      ctx.globalAlpha = 0.22 + 0.32 * pulse; ctx.fillStyle = rr.border;
      ctx.beginPath(); ctx.arc(x, y, 5.2 + rr.sparkle * 1.6 + pulse * 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = rr.color;
    ctx.beginPath(); ctx.arc(x, y, rr.sparkle > 0 ? 3.9 : 3.1, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = 1.2; ctx.stroke();
    if (w.calmed) {
      ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(x, y, 6.4, 0, Math.PI * 2); ctx.stroke();
    }
  }
  // special catchable bees, snails and dragonflies — diamond gems
  for (const s of snap.specials || []) {
    const x = C + s.x * sc, y = C + s.z * sc;
    const rr = RARITIES[s.rarity];
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.4 + s.x * 0.6 + s.z * 0.5);
    if (rr.sparkle > 0) {
      ctx.globalAlpha = 0.2 + 0.3 * pulse; ctx.fillStyle = rr.border;
      ctx.beginPath(); ctx.arc(x, y, 5.4 + rr.sparkle * 1.5 + pulse * 1.4, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = rr.color;
    ctx.fillRect(-3.2, -3.2, 6.4, 6.4);
    ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.2; ctx.strokeRect(-3.2, -3.2, 6.4, 6.4);
    ctx.restore();
  }
  // wild caterpillars — bright lime "inchworm" dots
  for (const cr of snap.caterpillars || []) {
    const x = C + cr.x * sc, y = C + cr.z * sc;
    const wig = Math.sin(t * 5 + cr.x * 0.8 + cr.z * 0.5) * 1.3;
    for (let k = -1; k <= 1; k += 1) {
      ctx.fillStyle = k === 1 ? '#2f5336' : '#b8f27a';
      ctx.beginPath(); ctx.arc(x + wig + k * 2.2, y + k * 0.5, k === 0 ? 2.5 : 1.7, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(30,56,36,.8)'; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.arc(x + wig, y, 3.5, 0, Math.PI * 2); ctx.stroke();
  }
  // friendly meadow locals — honeybee (gold hexagon), snail (peach spiral) and dragonfly (teal wings)
  for (const fr of snap.friends || []) {
    const x = C + fr.x * sc, y = C + fr.z * sc;
    const bob = fr.happy ? Math.sin(t * 8 + fr.x) * 0.8 : 0;
    if (fr.kind === 'bee') {
      ctx.save(); ctx.translate(x, y + bob);
      ctx.fillStyle = 'rgba(255,255,255,.88)';
      ctx.beginPath(); ctx.ellipse(-3.3, -2.4, 2.5, 1.3, -0.55, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(3.3, -2.4, 2.5, 1.3, 0.55, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffd34d'; ctx.strokeStyle = 'rgba(86,56,8,.9)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < 6; i += 1) {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        const hx = Math.cos(a) * 3.3, hy = Math.sin(a) * 3.3;
        if (i === 0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    } else if (fr.kind === 'snail') {
      ctx.fillStyle = '#f29b6b'; ctx.strokeStyle = 'rgba(92,45,20,.9)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,247,232,.9)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(x, y, 1.6, 0, Math.PI * 1.6); ctx.stroke();
    } else {
      ctx.save(); ctx.translate(x, y + bob);
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.beginPath(); ctx.ellipse(-3.3, -1.8, 3.0, 1.25, -0.45, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(3.3, -1.8, 3.0, 1.25, 0.45, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#62cfe8'; ctx.strokeStyle = 'rgba(16,72,90,.9)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(0, 0.4, 1.5, 3.7, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }
  // companion marker
  if (snap.companion) {
    const x = C + snap.companion.x * sc, y = C + snap.companion.z * sc;
    ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#fff7e2'; ctx.strokeStyle = '#2b4a36'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.rect(-3.6, -3.6, 7.2, 7.2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  // remote visitor marker
  if (snap.remote) {
    const x = C + snap.remote.x * sc, y = C + snap.remote.z * sc;
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, 6.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(47, 91, 68, 0.94)'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#ffe08a'; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 2.3, 0, Math.PI * 2);
    ctx.fillStyle = '#ffe9ae'; ctx.fill();
    ctx.restore();
  }

  // focus marker
  ctx.beginPath(); ctx.arc(fx, fy, 7.5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fill();
  ctx.beginPath(); ctx.arc(fx, fy, 4.3, 0, Math.PI * 2); ctx.fillStyle = '#fffdf5'; ctx.fill();
  ctx.strokeStyle = '#2b4a36'; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();

  // outer ring + north marker
  ctx.beginPath(); ctx.arc(C, C, R, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(43,74,54,.4)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.arc(C, 9.5, 8, 0, Math.PI * 2); ctx.fillStyle = 'rgba(27,46,34,.88)'; ctx.fill();
  ctx.fillStyle = '#fff6e4'; ctx.font = '700 8.5px "Outfit Variable", Outfit, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('N', C, 10);
}

// ===========================================================================
// Static event wiring
// ===========================================================================
function bindStaticEvents() {
  $('#enter-btn').addEventListener('click', enterMeadow);
  if (els.playerForm) {
    els.playerForm.addEventListener('submit', (e) => { e.preventDefault(); enterMeadow(); });
  }
  if (els.playerName) {
    els.playerName.addEventListener('input', refreshPlayerPreview);
  }
  $('#start-help-btn').addEventListener('click', () => { sfx.unlock(); openHelp(); });
  $('#aviary-btn').addEventListener('click', () => { if (!started || activeModal || activeBattle) return; openAviary('aviary'); });
  $('#nursery-btn').addEventListener('click', () => { if (!started || activeModal || activeBattle) return; openAviary('nursery'); });
  $('#dimension-btn').addEventListener('click', () => { if (!started || activeModal || activeBattle) return; openDimensions(); });
  $$('[data-open-duel]').forEach((b) => b.addEventListener('click', () => {
    if (!started || activeModal || activeBattle) return;
    openDuelModal();
  }));
  $$('[data-open-trade]').forEach((b) => b.addEventListener('click', () => {
    if (!started || activeModal || activeBattle) return;
    openTradeModal();
  }));
  $$('[data-open-coop]').forEach((b) => b.addEventListener('click', () => {
    if (!started || activeModal || activeBattle) return;
    openCoopModal();
  }));
  $('#coop-pill')?.addEventListener('click', () => {
    if (!started || activeModal || activeBattle) return;
    openCoopModal();
  });
  $('#help-btn').addEventListener('click', () => { if (!started || activeModal || activeBattle) return; openHelp(); });
  $('#sound-btn').addEventListener('click', () => {
    sfx.unlock();
    setSound(!state.sound);
    sfx.setEnabled(state.sound);
    updateSoundUI();
    if (state.sound) sfx.click();
    showToast(state.sound ? 'Sound on' : 'Sound off', '', state.sound ? '🔊' : '🔇');
  });

  els.dockSlots.addEventListener('click', (e) => {
    if (!started) return;
    const slot = e.target.closest('.dock-slot');
    if (!slot) return;
    if (slot.dataset.empty) {
      sfx.click();
      showToast('Empty slot! Find a wild critter, glide up close and press E to catch it — or raise a butterfly/moth in the Nursery.', '', '🦋');
      return;
    }
    if (activeModal || activeBattle) return;
    openPopover(slot.dataset.id);
  });

  els.popover.addEventListener('click', (e) => {
    if (e.target.closest('[data-pop-close]')) { closePopover(); return; }
    const btn = e.target.closest('[data-pop-action]');
    if (!btn || btn.disabled || !popoverId) return;
    handlePopAction(btn.dataset.popAction, popoverId, btn);
  });

  els.mapCanvas.addEventListener('click', (e) => {
    if (!started || activeModal || activeBattle) return;
    const rect = els.mapCanvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * MAP_SIZE;
    const py = ((e.clientY - rect.top) / rect.height) * MAP_SIZE;
    if (Math.hypot(px - MAP_C, py - MAP_C) > MAP_R) return;
    const x = (px - MAP_C) / MAP_SCALE, z = (py - MAP_C) / MAP_SCALE;
    if (Math.hypot(x, z) > BOUNDS_RADIUS + 3) return;
    world.focusOn(x, z);
    sfx.click();
    closePopover(true);
  });

  window.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (e.code === 'KeyE' && started && !activeModal && !activeBattle && !e.repeat) {
      const nearest = world.getNearestTarget();
      if (nearest) {
        e.preventDefault();
        if (nearest.kind === 'wild') openEncounter(nearest.agent.wild.id);
        else if (nearest.kind === 'caterpillar') pickupCaterpillar(nearest.agent.critter.id);
        else if (nearest.kind === 'pupa') collectHiddenPupa(nearest.agent.pupa.id);
        else if (nearest.kind === 'friend') greetFriend(nearest.agent.id);
      }
    } else if (e.code === 'Escape') {
      if (activeBattle) return;
      if (activeModal) {
        if (activeModal.type === 'encounter' && activeModal.catching) return;
        if (['help', 'aviary', 'result', 'encounter', 'caterpillar-result', 'pupa-result', 'emergence', 'dimensions', 'duel', 'trade', 'coop'].includes(activeModal.type)) closeModal();
      } else if (popoverId) {
        closePopover();
      }
    }
  });

  window.addEventListener('resize', () => { positionPopover(); updateDockOffset(); });
  window.addEventListener('hashchange', () => { consumeDuelLinkFromLocation(); consumeTradeLinkFromLocation(); });

  // Clicking outside the popover / dock closes the popover.
  document.addEventListener('pointerdown', (e) => {
    if (!popoverId) return;
    if (e.target.closest('#bf-popover') || e.target.closest('#dock')) return;
    closePopover(true);
  }, true);

  bus.addEventListener('state:changed', () => {
    updateHUD();
    renderDock();
    if (activeModal?.type === 'aviary') renderAviary(true);
  });
  bus.addEventListener('companion:changed', (e) => {
    world.setCompanion(e.detail.butterfly || null);
    if (coop?.connected) sendCoopMove();
  });
  bus.addEventListener('dimension:unlocked', (e) => {
    const { unlocked, firstNew } = e.detail || {};
    dimensionAlert = true;
    updateHUD();
    if (activeModal?.type === 'dimensions') renderDimensions();
    const from = clampDimension(firstNew || unlocked || 2);
    const to = clampDimension(unlocked || from);
    const dim = to;
    const th = dimensionTheme(dim);
    const [lo] = wildLevelRange('common', dim);
    const [, hi] = wildLevelRange('legendary', dim);
    setTimeout(() => {
      sfx.levelUp();
      if (activeModal?.type !== 'dimensions') {
        const message = to > from
          ? `Dimensions ${from}–${to} unlocked! Wild critters are Lv. ${lo}–${hi} in Dimension ${to}. Open the Dimension button to travel.`
          : `Dimension ${dim} unlocked — ${th.name}! Wild critters are Lv. ${lo}–${hi}. Open the Dimension button to travel.`;
        showToast(message, 'gold', th.icon);
      }
    }, 420);
  });
}

function refreshPlayerPreview() {
  const raw = els.playerName ? els.playerName.value : '';
  playerPreview = lookupPlayer(raw);
  starterNeeded = playerPreview.needsStarter;
  updatePlayerStatus();
  renderStarterPicker();
}

function updatePlayerStatus(message = '') {
  const status = els.playerStatus;
  if (!status) return;
  status.classList.remove('is-returning', 'is-new', 'is-error');
  const name = playerPreview.name;
  if (message) {
    status.textContent = message;
    status.classList.add('is-error');
    return;
  }
  if (!name) {
    status.textContent = 'Type your keeper name. Returning keepers get their saved meadow back; new names start fresh.';
    return;
  }
  if (playerPreview.exists && playerPreview.migrated) {
    status.textContent = `Welcome back! Your old meadow will be saved under “${name}”.`;
    status.classList.add('is-returning');
  } else if (playerPreview.exists) {
    status.textContent = playerPreview.needsStarter
      ? `Welcome back, ${name}! Pick a starter butterfly to begin.`
      : `Welcome back, ${name} — we recognised your name and found your save.`;
    status.classList.add('is-returning');
  } else {
    status.textContent = `New keeper “${name}” — no save found, so you’ll start a fresh meadow.`;
    status.classList.add('is-new');
  }
}

function renderStarterPicker(force = false) {
  const wrap = els.starterPicker;
  if (!wrap) return;
  const show = starterNeeded;
  const rendered = show ? '1' : '0';
  if (!force && wrap.dataset.rendered === rendered) { wrap.hidden = !show; return; }
  wrap.dataset.rendered = rendered;
  wrap.hidden = !show;
  if (!show) { wrap.innerHTML = ''; return; }
  if (!STARTER_SPECIES.some((sp) => sp.id === selectedStarterId)) selectedStarterId = STARTER_SPECIES[0]?.id || null;
  wrap.innerHTML = `
    <div class="starter-head">
      <div class="starter-eyebrow">Choose your starter</div>
      <p>Pick one rare butterfly to join your dock at <b>Lv. ${STARTER_LEVEL}</b> — ready to feed, set out and duel right away.</p>
    </div>
    <div class="starter-grid" role="radiogroup" aria-label="Choose a starter butterfly">
      ${STARTER_SPECIES.map((sp) => {
        const active = sp.id === selectedStarterId;
        const stats = getStats({ speciesId: sp.id, level: STARTER_LEVEL, variance: 1.03 });
        return `<button class="starter-card rarity-${sp.rarity}${active ? ' selected' : ''}" type="button" role="radio" aria-checked="${active}" data-starter="${sp.id}">
          <span class="starter-check" aria-hidden="true">${active ? '✓' : ''}</span>
          <canvas class="starter-portrait" width="128" height="84" data-starter-portrait="${sp.id}"></canvas>
          <span class="starter-name">${sp.name}</span>
          <span class="starter-meta">${sp.art.icon} Rare · Lv. ${STARTER_LEVEL}</span>
          <span class="starter-stats">${sp.signature.name} · ${stats.hp} HP</span>
        </button>`;
      }).join('')}
    </div>`;
  $$('[data-starter-portrait]', wrap).forEach((c, i) => {
    const sp = SPECIES_BY_ID[c.dataset.starterPortrait];
    if (!sp) return;
    renderPortrait(c, { speciesId: sp.id, seed: 1000 + i }, {
      fill: 0.92, offsetY: -2, sparkles: RARITIES[sp.rarity].sparkle * 4, time: 1.0 + i * 0.4,
    });
  });
  $$('.starter-card', wrap).forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedStarterId = btn.dataset.starter;
      sfx.unlock();
      sfx.click();
      renderStarterPicker(true);
    });
  });
}

function enterMeadow() {
  if (started) return;
  sfx.unlock();
  const name = cleanPlayerName(els.playerName ? els.playerName.value : '');
  if (!name) {
    sfx.click();
    updatePlayerStatus('Please enter a keeper name before entering the meadow.');
    if (els.playerForm) {
      els.playerForm.classList.remove('shake');
      void els.playerForm.offsetWidth;
      els.playerForm.classList.add('shake');
    }
    els.playerName?.focus();
    return;
  }
  const selection = selectPlayer(name);
  if (!selection.ok) {
    updatePlayerStatus('That name cannot be used — try a different keeper name.');
    return;
  }
  sfx.click();
  sfx.setEnabled(state.sound);
  updateSoundUI();
  world.setGraphicsMode(state.graphicsMode || 'auto');
  refreshGraphicsUI();
  let newStarter = null;
  if (canChooseStarter()) {
    const chosen = STARTER_SPECIES.find((sp) => sp.id === selectedStarterId) || STARTER_SPECIES[0];
    if (chosen) {
      const res = grantStarterButterfly(chosen.id);
      if (res.ok) newStarter = res.butterfly;
    }
  }
  started = true;
  applyDimensionTheme();
  resetWildPopulation();
  els.startScreen.classList.add('leaving');
  setTimeout(() => { els.startScreen.style.display = 'none'; }, 850);
  [els.hud, els.minimap, els.dock, els.hints].forEach((el) => el.classList.remove('is-hidden'));
  world.setAttract(false);
  world.setInputEnabled(true);
  if (getCompanion()) world.setCompanion(getCompanion());
  updateHUD();
  renderDock();
  updateDockOffset();
  // A pre-dimensions save (or one loaded with unlocked dimensions) gets a
  // nudge toward the next available dimension once per session.
  if (state.unlockedDimension > state.dimension) {
    const highest = highestOwnedLevel();
    const nextDim = Math.min(state.dimension + 1, state.unlockedDimension);
    const unlockLv = unlockLevelForDimension(nextDim);
    if (highest >= unlockLv) {
      const th = dimensionTheme(nextDim);
      const promptKey = `ff-dim-${nextDim}-prompted:${cleanPlayerName(playerName).toLowerCase()}`;
      let alreadyPrompted = false;
      try { alreadyPrompted = sessionStorage.getItem(promptKey) === '1'; } catch (err) { /* ignore */ }
      if (!alreadyPrompted) {
        try { sessionStorage.setItem(promptKey, '1'); } catch (err) { /* ignore */ }
      }
      dimensionAlert = true;
      updateHUD();
      setTimeout(() => {
        if (!started || activeBattle) return;
        sfx.levelUp();
        showToast(`Dimension ${nextDim} — ${th.name} is unlocked! Your highest critter is Lv. ${highest}. Open the Dimension button to travel.`, 'gold', th.icon);
      }, 1400);
      if (!alreadyPrompted) {
        setTimeout(() => {
          if (!started || activeModal || activeBattle) return;
          openDimensions();
          dimensionAlert = true;
          updateHUD();
        }, 1900);
      }
    }
  }
  if (pendingDuelChallenge) {
    const incoming = pendingDuelChallenge;
    pendingDuelChallenge = null;
    setTimeout(() => {
      if (!started || activeModal || activeBattle) return;
      clearDuelLinkFromAddress();
      showToast(`Friend Duel challenge from ${incoming.name || 'A friend'}!`, 'gold', '⚔️');
      openDuelModal('challenge', incoming);
    }, 1300);
  } else if (pendingDuelError) {
    pendingDuelError = false;
    setTimeout(() => {
      if (started) showToast('That Friend Duel link was incomplete or damaged.', 'warn', '⚔️');
    }, 1500);
  }
  if (pendingTradeLink) {
    const incoming = pendingTradeLink;
    pendingTradeLink = null;
    setTimeout(() => {
      if (!started || activeModal || activeBattle) return;
      clearTradeLinkFromAddress();
      showToast(`Friend Trade ${incoming.kind === 'return' ? 'completion' : 'offer'} from ${incoming.name || 'a friend'}!`, 'gold', '🔁');
      openTradeModal('incoming', incoming);
    }, 1300);
  } else if (pendingTradeError) {
    pendingTradeError = false;
    setTimeout(() => {
      if (started) showToast('That Friend Trade link was incomplete or damaged.', 'warn', '🔁');
    }, 1500);
  }
  setTimeout(() => {
    if (newStarter) {
      const sp = SPECIES_BY_ID[newStarter.speciesId];
      showToast(`${sp.name} fluttered into your dock! Rare · Lv. ${newStarter.level} — tap it to feed or set it out.`, 'gold', sp.art.icon);
    } else if (selection.migrated) {
      showToast(`Welcome back, ${name}! Your old meadow is now saved under your name.`, 'good', '🌸');
    } else if (selection.exists && (state.collection.length > 0 || state.nursery.length > 0)) {
      showToast(`Welcome back, ${name}! Your critters are glad to see you.`, 'good', '🌸');
    } else showToast('Glide to a wild critter and press E to get a closer look — or find a caterpillar!', 'good', '🦋');
  }, 800);
  setTimeout(() => {
    if (!state.collection.length && !state.nursery.length && !activeModal && !activeBattle) {
      showToast('Tip: Send Out a caught critter to duel — or pick up a wiggly caterpillar for the Nursery.', '', '🐛');
    }
  }, 9000);
}

// Kick everything off.
init();
