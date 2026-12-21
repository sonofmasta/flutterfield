// ---------------------------------------------------------------------------
// Flutterfield — endless level-gated dimensions
// ---------------------------------------------------------------------------
// Every dimension adds +20 to wild-critter levels and raises the level cap by
// 20. Reaching the cap (Lv. 20 in Dimension 1, Lv. 40 in Dimension 2, ...)
// unlocks the next dimension. Palettes are generated from a per-dimension hue
// so the meadow keeps getting a fresh colour forever.

export const DIMENSION_LEVEL_STEP = 20;
export const MAX_CRITTER_LEVEL = 9999;

const DIMENSION_DEFS = [
  { name: 'Golden Meadow', hue: 34, icon: '🌼', blurb: 'The original sun-dappled meadow.' },
  { name: 'Amethyst Dusk', hue: 272, icon: '🔮', blurb: 'Violet twilight over shimmering flowers.' },
  { name: 'Lagoon Gloaming', hue: 186, icon: '🌊', blurb: 'Cool teal light and glassy skies.' },
  { name: 'Rosewood Sunset', hue: 332, icon: '🌺', blurb: 'Crimson and rose-gold horizons.' },
  { name: 'Azure Expanse', hue: 214, icon: '☁️', blurb: 'High blue skies and brisk breezes.' },
  { name: 'Emerald Canopy', hue: 104, icon: '🌿', blurb: 'Deep verdant glades and bright lime light.' },
  { name: 'Saffron Horizon', hue: 48, icon: '🌅', blurb: 'Amber warmth and long golden rays.' },
  { name: 'Twilight Hollow', hue: 300, icon: '🌌', blurb: 'Orchid dusk and glowing motes.' },
];

const HUE_BANDS = [
  [15, 'Rose'], [45, 'Amber'], [75, 'Citrine'], [105, 'Verdant'],
  [135, 'Jade'], [165, 'Lagoon'], [195, 'Aqua'], [225, 'Azure'],
  [255, 'Indigo'], [285, 'Amethyst'], [315, 'Orchid'], [345, 'Rosewood'], [360, 'Rose'],
];

const themeCache = new Map();
const hueCache = new Map();
const MIN_HUE_SEPARATION = 22;

export function clampDimension(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.floor(n));
}

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

/** Highest level a critter can reach while exploring a given dimension. */
export function dimensionLevelCap(dimension) {
  return clampDimension(dimension) * DIMENSION_LEVEL_STEP;
}

/** Dimension unlocked by owning a critter at this level (Lv20 -> 2, Lv40 -> 3...). */
export function dimensionForLevel(level) {
  const lv = Number.isFinite(Number(level)) ? Math.floor(Number(level)) : 0;
  return lv >= DIMENSION_LEVEL_STEP ? 1 + Math.floor(lv / DIMENSION_LEVEL_STEP) : 1;
}

/** Critter level required in the previous dimension to unlock this one. */
export function unlockLevelForDimension(dimension) {
  const dim = clampDimension(dimension);
  return dim <= 1 ? 0 : (dim - 1) * DIMENSION_LEVEL_STEP;
}

/** Added to every wild critter's base level in this dimension. */
export function dimensionLevelOffset(dimension) {
  return (clampDimension(dimension) - 1) * DIMENSION_LEVEL_STEP;
}

function rawDimensionHue(dimension) {
  const dim = clampDimension(dimension);
  if (dim <= DIMENSION_DEFS.length) return DIMENSION_DEFS[dim - 1].hue;
  // Golden-angle spread keeps every later dimension a distinct colour.
  return (dim * 137.508) % 360;
}

export function dimensionHue(dimension) {
  const dim = clampDimension(dimension);
  if (hueCache.has(dim)) return hueCache.get(dim);
  if (dim <= DIMENSION_DEFS.length) {
    const hue = DIMENSION_DEFS[dim - 1].hue;
    hueCache.set(dim, hue);
    return hue;
  }
  // Walk the golden-angle sequence until we find a hue that stays clearly
  // apart from every curated and recent dimension. If the hue circle gets
  // crowded (only after ~16 dimensions), pick the most distinct candidate.
  const previous = DIMENSION_DEFS.map((d) => d.hue);
  if (dim <= 20) {
    for (let d = DIMENSION_DEFS.length + 1; d < dim; d += 1) previous.push(dimensionHue(d));
  } else {
    for (let d = dim - 12; d < dim; d += 1) previous.push(dimensionHue(d));
  }
  const base = rawDimensionHue(dim);
  let best = base;
  let bestDistance = -1;
  for (let i = 0; i < 48; i += 1) {
    const candidate = (base + i * 137.508) % 360;
    let minDistance = 180;
    for (const h of previous) {
      const dist = hueDistance(candidate, h);
      if (dist < minDistance) minDistance = dist;
    }
    if (minDistance >= MIN_HUE_SEPARATION) {
      hueCache.set(dim, candidate);
      return candidate;
    }
    if (minDistance > bestDistance) {
      bestDistance = minDistance;
      best = candidate;
    }
  }
  hueCache.set(dim, best);
  return best;
}

function hueBand(hue) {
  const h = ((hue % 360) + 360) % 360;
  for (const [end, name] of HUE_BANDS) if (h < end) return name;
  return 'Rose';
}

export function dimensionName(dimension) {
  const dim = clampDimension(dimension);
  if (dim <= DIMENSION_DEFS.length) return DIMENSION_DEFS[dim - 1].name;
  return `${hueBand(dimensionHue(dim))} Reach ${dim}`;
}

export function dimensionIcon(dimension) {
  const dim = clampDimension(dimension);
  return dim <= DIMENSION_DEFS.length ? DIMENSION_DEFS[dim - 1].icon : '✨';
}

export function dimensionBlurb(dimension) {
  const dim = clampDimension(dimension);
  if (dim <= DIMENSION_DEFS.length) return DIMENSION_DEFS[dim - 1].blurb;
  return `A ${hueBand(dimensionHue(dim)).toLowerCase()}-tinted meadow with fiercer wild critters.`;
}

function hslToHex(h, s, l) {
  const hue = (((h % 360) + 360) % 360) / 360;
  const sat = Math.max(0, Math.min(1, s / 100));
  const lig = Math.max(0, Math.min(1, l / 100));
  if (sat === 0) {
    const v = Math.round(lig * 255);
    return `#${v.toString(16).padStart(2, '0').repeat(3)}`;
  }
  const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat;
  const p = 2 * lig - q;
  const channel = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const toHex = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${toHex(channel(hue + 1 / 3))}${toHex(channel(hue))}${toHex(channel(hue - 1 / 3))}`;
}

/** Complete colour palette for a dimension (scene + interface accents). */
export function dimensionTheme(dimension) {
  const dim = clampDimension(dimension);
  if (themeCache.has(dim)) return themeCache.get(dim);

  const meta = {
    dimension: dim,
    name: dimensionName(dim),
    icon: dimensionIcon(dim),
    blurb: dimensionBlurb(dim),
    hue: dimensionHue(dim),
  };

  let theme;
  if (dim === 1) {
    theme = {
      ...meta,
      skyTop: '#2a7cd9', skyMid: '#72b9ec', skyHorizon: '#ffc890', skySun: '#fff0cd',
      cloud: '#fff3e6', cloudShade: '#ffc7ad', cloudLight: '#fff7ed', sunSprite: '#ffffff',
      fog: '#f7d6b4',
      hemiSky: '#d9ecff', hemiGround: '#71905a', sunLight: '#ffe2b8', fillLight: '#ffd9b0',
      pollen: '#fff0c8',
      terrainTint: '#ffffff', treeTint: '#ffffff', ropeTint: '#ffffff', flowerTint: '#ffffff',
      padTint: '#ffffff', lotusTint: '#ffffff', stoneTint: '#ffffff', grassTint: '#ffffff', waterTint: '#ffffff',
      exposure: 1.06,
      accent: '#2b6b45', accentDeep: '#1d3527', accentSoft: '#e7f0e4', accentGlow: '#f2b84b',
      brandA: '#33573f', brandB: '#223d2c',
      vignette: 'rgba(16, 30, 20, 0.34)', vignetteEdge: 'rgba(14, 30, 21, 0.3)',
      swatch: 'linear-gradient(135deg, #72b9ec, #ffc890 55%, #f2b84b)',
    };
  } else {
    const h = meta.hue;
    const h2 = (h + 28) % 360;
    const h3 = (h + 45) % 360;
    const accent = hslToHex(h, 62, 44);
    const accentDeep = hslToHex(h, 58, 26);
    const accentSoft = hslToHex(h, 68, 93);
    const accentGlow = hslToHex(h3, 88, 68);
    theme = {
      ...meta,
      skyTop: hslToHex(h, 58, 34),
      skyMid: hslToHex(h, 62, 62),
      skyHorizon: hslToHex(h2, 82, 78),
      skySun: hslToHex((h + 50) % 360, 100, 90),
      cloud: hslToHex(h, 35, 95),
      cloudShade: hslToHex(h2, 65, 78),
      cloudLight: hslToHex(h, 45, 97),
      sunSprite: hslToHex(h3, 95, 88),
      fog: hslToHex(h2, 55, 80),
      hemiSky: hslToHex(h, 65, 86),
      hemiGround: hslToHex(h2, 28, 48),
      sunLight: hslToHex((h + 40) % 360, 85, 88),
      fillLight: hslToHex(h2, 70, 82),
      pollen: hslToHex(h3, 100, 84),
      terrainTint: hslToHex(h, 52, 82),
      treeTint: hslToHex((h + 12) % 360, 48, 84),
      ropeTint: hslToHex(h, 30, 82),
      flowerTint: hslToHex(h, 35, 90),
      padTint: hslToHex(h, 40, 84),
      lotusTint: hslToHex(h, 40, 90),
      stoneTint: hslToHex(h, 25, 86),
      grassTint: hslToHex(h, 48, 84),
      waterTint: hslToHex(h, 50, 86),
      exposure: 1.07,
      accent, accentDeep, accentSoft, accentGlow,
      brandA: hslToHex(h, 45, 32),
      brandB: hslToHex(h, 48, 22),
      vignette: `hsla(${Math.round(h)}, 55%, 12%, 0.38)`,
      vignetteEdge: `hsla(${Math.round(h)}, 55%, 12%, 0.34)`,
      swatch: `linear-gradient(135deg, ${hslToHex(h, 62, 62)}, ${hslToHex(h2, 82, 78)} 55%, ${accentGlow})`,
    };
  }
  themeCache.set(dim, theme);
  return theme;
}
