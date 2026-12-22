// ---------------------------------------------------------------------------
// Flutterfield — creatures, rarities and battle maths
// ---------------------------------------------------------------------------
import { dimensionLevelOffset } from './dimensions.js';

export const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

export const RARITIES = {
  common: {
    id: 'common', name: 'Common', rank: 0, color: '#7f9b7a', soft: '#e7efe1', dark: '#4f6a4c',
    mult: 1.0, catch: 0.9, calmBonus: 0.06, levels: [2, 4], xpBase: 28, nectar: 8,
    sparkle: 0, levelsOfSparkle: 0, border: '#b9cdb1',
  },
  uncommon: {
    id: 'uncommon', name: 'Uncommon', rank: 1, color: '#279b8b', soft: '#dff4ef', dark: '#176d62',
    mult: 1.18, catch: 0.78, calmBonus: 0.14, levels: [4, 6], xpBase: 36, nectar: 10,
    sparkle: 0, border: '#8ed8cc',
  },
  rare: {
    id: 'rare', name: 'Rare', rank: 2, color: '#2f7fe0', soft: '#e1eeff', dark: '#1b58ab',
    mult: 1.42, catch: 0.56, calmBonus: 0.3, levels: [6, 9], xpBase: 50, nectar: 14,
    sparkle: 1, border: '#9ec6ff',
  },
  epic: {
    id: 'epic', name: 'Epic', rank: 3, color: '#8d54e6', soft: '#efe4ff', dark: '#6532b8',
    mult: 1.72, catch: 0.39, calmBonus: 0.32, levels: [9, 12], xpBase: 66, nectar: 18,
    sparkle: 2, border: '#c9adff',
  },
  legendary: {
    id: 'legendary', name: 'Legendary', rank: 4, color: '#e09a16', soft: '#fff2d4', dark: '#a66a05',
    mult: 2.15, catch: 0.22, calmBonus: 0.34, levels: [12, 15], xpBase: 86, nectar: 24,
    sparkle: 3, border: '#ffd77a',
  },
};

export const STAT_LABELS = {
  hp: 'Vigor',
  atk: 'Attack',
  def: 'Guard',
  spd: 'Swift',
  evasion: 'Evasion',
};

export const SPECIES = [
  // ------------------------------------------------------------- COMMON
  {
    id: 'cabbage-white',
    name: 'Cabbage White',
    latin: 'Pieris rapae',
    rarity: 'common',
    base: { hp: 46, atk: 42, def: 38, spd: 48, evasion: 48 },
    signature: { name: 'Cabbage Tumble', power: 52, acc: 0.97, desc: 'A surprise somersault with a brassica aftertaste.' },
    desc: 'A pint-sized optimist with ink-dipped wingtips. Will trade battle tips for anything in the cabbage family.',
    fact: 'One of the most widespread butterflies on Earth.',
    art: {
      shape: 'classic', pattern: 'white', scale: 0.92, icon: '🥬',
      palette: { base1: '#fffdf2', base2: '#f1edcc', accent: '#343b36', dark: '#222925', light: '#ffffff', spot: '#3b423d', glow: '#e7f0c6' },
    },
  },
  {
    id: 'orange-sulphur',
    name: 'Orange Sulphur',
    latin: 'Colias eurytheme',
    rarity: 'common',
    base: { hp: 44, atk: 44, def: 36, spd: 52, evasion: 52 },
    signature: { name: 'Sulphur Puff', power: 53, acc: 0.97, desc: 'A puff of golden scales that stings more than it looks.' },
    desc: 'A flying pat of butter with somewhere important to be. Alfalfa farmers know it well.',
    fact: 'Its orange flush is brightest in autumn.',
    art: {
      shape: 'classic', pattern: 'sulphur', scale: 0.9, icon: '🧈',
      palette: { base1: '#ffe067', base2: '#ff9f2f', accent: '#7a4a1d', dark: '#5a3212', light: '#fff3b0', spot: '#6b3c15', glow: '#ffd27a' },
    },
  },
  {
    id: 'meadow-brown',
    name: 'Meadow Brown',
    latin: 'Maniola jurtina',
    rarity: 'common',
    base: { hp: 50, atk: 42, def: 42, spd: 40, evasion: 40 },
    signature: { name: 'Meadow Scuffle', power: 51, acc: 0.98, desc: 'A low, grassy tackle. Surprisingly scrappy.' },
    desc: 'Prefers lounging in long grass with one lazy eye open. Its tiny eyespot is watching you.',
    fact: 'Often sits with its wings closed to blend into dry grass.',
    art: {
      shape: 'classic', pattern: 'meadow', scale: 0.94, icon: '🌾',
      palette: { base1: '#a57650', base2: '#5d3d2a', accent: '#eb9531', dark: '#2b1c14', light: '#f6dbaa', spot: '#1d130e', glow: '#ffb85c' },
    },
  },

  // ----------------------------------------------------------- UNCOMMON
  {
    id: 'painted-lady',
    name: 'Painted Lady',
    latin: 'Vanessa cardui',
    rarity: 'uncommon',
    base: { hp: 50, atk: 50, def: 44, spd: 56, evasion: 56 },
    signature: { name: 'Painted Flurry', power: 57, acc: 0.96, desc: 'A whirl of painted wings and questionable art critique.' },
    desc: 'A globetrotting artist with kaleidoscope wings. Has flown further than your passport.',
    fact: 'Migrations can cover 9,000 miles from Europe to Africa.',
    art: {
      shape: 'classic', pattern: 'paintedlady', scale: 1.0, icon: '🎨',
      palette: { base1: '#ffb35e', base2: '#e56b3b', accent: '#2a1c1a', dark: '#1f1513', light: '#fff0d0', spot: '#3a6fc4', glow: '#ffc07a' },
    },
  },
  {
    id: 'red-admiral',
    name: 'Red Admiral',
    latin: 'Vanessa atalanta',
    rarity: 'uncommon',
    base: { hp: 52, atk: 54, def: 42, spd: 55, evasion: 55 },
    signature: { name: "Admiral's Charge", power: 60, acc: 0.95, desc: 'A full-sail red sash charge. Very commanding.' },
    desc: 'Dashing, dramatic, and partial to nettles. The red sash is not negotiable.',
    fact: 'Some fly south in autumn like feathered tourists.',
    art: {
      shape: 'classic', pattern: 'redadmiral', scale: 1.0, icon: '🎖️',
      palette: { base1: '#2b2220', base2: '#141010', accent: '#ff5a36', dark: '#0c0909', light: '#fff6e8', spot: '#55aaff', glow: '#ff7a4a' },
    },
  },
  {
    id: 'viceroy',
    name: 'Viceroy',
    latin: 'Limenitis archippus',
    rarity: 'uncommon',
    base: { hp: 54, atk: 52, def: 48, spd: 48, evasion: 48 },
    signature: { name: 'Copycat Cross', power: 58, acc: 0.96, desc: 'Mimics the last move it saw — plus a sneaky black stripe.' },
    desc: 'A clever understudy to the monarch. That extra black stripe across its hindwing is its signature move.',
    fact: 'A classic example of mimicry in nature.',
    art: {
      shape: 'classic', pattern: 'viceroy', scale: 1.04, icon: '🎭',
      palette: { base1: '#ffa63e', base2: '#ef791f', accent: '#1c1410', dark: '#130d0b', light: '#fff5dd', spot: '#ffffff', glow: '#ffb25e' },
    },
  },
  {
    id: 'common-blue',
    name: 'Common Blue',
    latin: 'Polyommatus icarus',
    rarity: 'uncommon',
    base: { hp: 46, atk: 48, def: 40, spd: 60, evasion: 60 },
    signature: { name: 'Blue Blitz', power: 56, acc: 0.97, desc: 'A blink-and-miss-it azure dart.' },
    desc: 'Small wings, huge main-character energy. The silver fringe is its best party trick.',
    fact: 'Males are violet-blue; females are often mostly brown.',
    art: {
      shape: 'classic', pattern: 'blue', scale: 0.8, icon: '💠',
      palette: { base1: '#67aaff', base2: '#785ee8', accent: '#1f2336', dark: '#141827', light: '#f2f6ff', spot: '#dbe8ff', glow: '#8cc8ff' },
    },
  },

  // --------------------------------------------------------------- RARE
  {
    id: 'monarch',
    name: 'Monarch',
    latin: 'Danaus plexippus',
    rarity: 'rare',
    base: { hp: 60, atk: 60, def: 52, spd: 54, evasion: 54 },
    signature: { name: "Migrator's Rush", power: 64, acc: 0.95, desc: 'A long-haul headbutt powered by thousands of miles.' },
    desc: 'Royalty of the meadow and veteran of very long flights. Tastes awful to birds — and knows it.',
    fact: 'Monarchs can travel up to 3,000 miles to their winter forests.',
    art: {
      shape: 'classic', pattern: 'monarch', scale: 1.1, icon: '👑',
      palette: { base1: '#ffb234', base2: '#ff7c0c', accent: '#1a120c', dark: '#110b07', light: '#fff8e8', spot: '#ffffff', glow: '#ffbf55' },
    },
  },
  {
    id: 'tiger-swallowtail',
    name: 'Eastern Tiger Swallowtail',
    latin: 'Papilio glaucus',
    rarity: 'rare',
    base: { hp: 58, atk: 62, def: 50, spd: 58, evasion: 58 },
    signature: { name: 'Tiger Gale', power: 64, acc: 0.94, desc: 'Striped wings whip up a roaring gust.' },
    desc: 'Golden wings in tiger stripes and a tailcoat to match. Glides like it owns the place.',
    fact: 'Females can be either yellow-and-black or smoky dark.',
    art: {
      shape: 'swallowtail', pattern: 'tiger', scale: 1.12, icon: '🐅',
      palette: { base1: '#ffe463', base2: '#ffc425', accent: '#1b1710', dark: '#110e09', light: '#fff6c8', spot: '#4a7fe0', glow: '#ffe680' },
    },
  },
  {
    id: 'blue-morpho',
    name: 'Blue Morpho',
    latin: 'Morpho menelaus',
    rarity: 'rare',
    base: { hp: 56, atk: 58, def: 48, spd: 64, evasion: 64 },
    signature: { name: 'Azure Flash', power: 63, acc: 0.96, desc: "A blinding blue flash. It's a structural colour thing." },
    desc: "Not actually blue — it's a trick of the light. Blink and you'll still see electric azure.",
    fact: 'Microscopic wing scales scatter light to create the blue.',
    art: {
      shape: 'classic', pattern: 'morpho', scale: 1.1, icon: '🌊',
      palette: { base1: '#3ad8ff', base2: '#1556ff', accent: '#0d1528', dark: '#070c17', light: '#eafcff', spot: '#ffffff', glow: '#56e2ff' },
    },
  },

  // --------------------------------------------------------------- EPIC
  {
    id: 'purple-emperor',
    name: 'Purple Emperor',
    latin: 'Apatura iris',
    rarity: 'epic',
    base: { hp: 64, atk: 68, def: 56, spd: 62, evasion: 62 },
    signature: { name: 'Imperial Dive', power: 68, acc: 0.93, desc: 'Drops from above with aristocratic disdain.' },
    desc: 'A reclusive aristocrat with a taste for tree sap and the odd stinky cheese. Iridescent violet when the light is right.',
    fact: 'Males patrol high in oak treetops, chasing anything that moves.',
    art: {
      shape: 'classic', pattern: 'emperor', scale: 1.12, icon: '🔮',
      palette: { base1: '#3c294b', base2: '#221628', accent: '#9874ff', dark: '#150d19', light: '#fffaf2', spot: '#f3a23c', glow: '#b99cff' },
    },
  },
  {
    id: 'peacock',
    name: 'Peacock Butterfly',
    latin: 'Aglais io',
    rarity: 'epic',
    base: { hp: 66, atk: 66, def: 60, spd: 56, evasion: 56 },
    signature: { name: 'Peacock Gaze', power: 66, acc: 0.94, desc: 'Four eyespots stare down the foe. Deeply unsettling.' },
    desc: 'Wears four enormous eyespots to startle anybody rude enough to interrupt. Also enjoys a good nettle.',
    fact: 'It can hiss by rubbing its wings together when startled.',
    art: {
      shape: 'classic', pattern: 'peacock', scale: 1.08, icon: '🦚',
      palette: { base1: '#e4632c', base2: '#9b3220', accent: '#291611', dark: '#190d0a', light: '#f3d7a3', spot: '#4d8dff', glow: '#ff9366' },
    },
  },
  {
    id: 'rajah-brooke',
    name: "Rajah Brooke's Birdwing",
    latin: 'Trogonoptera brookiana',
    rarity: 'epic',
    base: { hp: 66, atk: 72, def: 54, spd: 64, evasion: 64 },
    signature: { name: 'Emerald Swoop', power: 70, acc: 0.93, desc: 'A velvet-and-emerald dive bomb.' },
    desc: 'Velvet-black with an emerald sash. The national butterfly of Malaysia and a seriously glamorous flyer.',
    fact: 'Often gathers in crowds beside forest streams to sip minerals.',
    art: {
      shape: 'birdwing', pattern: 'rajah', scale: 1.16, icon: '💚',
      palette: { base1: '#1b2826', base2: '#0c1312', accent: '#1cf2a2', dark: '#060a09', light: '#c9ffe8', spot: '#5affc5', glow: '#2dffb0' },
    },
  },

  // ---------------------------------------------------------- LEGENDARY
  {
    id: 'kaiser-i-hind',
    name: 'Kaiser-i-Hind',
    latin: 'Teinopalpus imperialis',
    rarity: 'legendary',
    base: { hp: 74, atk: 82, def: 64, spd: 76, evasion: 76 },
    signature: { name: 'Emerald Storm', power: 73, acc: 0.92, desc: 'An iridescent squall from the high Himalayas.' },
    desc: 'A jewel of the eastern Himalayas. Emerald, gold, and a little splash of rosy pink near the tails.',
    fact: 'Lives in misty mountain forests at 6,000–10,000 feet.',
    art: {
      shape: 'swallowtail', pattern: 'kaiser', scale: 1.16, icon: '💎',
      palette: { base1: '#54d671', base2: '#0f9b6a', accent: '#f6cf52', dark: '#093a2d', light: '#f5ffd9', spot: '#ff5b9a', glow: '#c6f26b' },
    },
  },
  {
    id: 'queen-alexandra',
    name: "Queen Alexandra's Birdwing",
    latin: 'Ornithoptera alexandrae',
    rarity: 'legendary',
    base: { hp: 82, atk: 84, def: 68, spd: 64, evasion: 64 },
    signature: { name: "Queen's Command", power: 76, acc: 0.91, desc: 'A wingbeat of pure royal authority. Duck.' },
    desc: 'The largest butterfly on Earth, with a wingspan that means business. Cream bands, teal sheen, zero modesty.',
    fact: 'Females can reach a wingspan of nearly 11 inches.',
    art: {
      shape: 'birdwing', pattern: 'queen', scale: 1.3, icon: '🏆',
      palette: { base1: '#163030', base2: '#0a1616', accent: '#27ddb6', dark: '#040a0a', light: '#ffefb0', spot: '#ffd45c', glow: '#4af0d0' },
    },
  },

  // =====================================================================
  // MOTHS — ten real-life night-shift flutterers (and day-flying show-offs)
  // =====================================================================
  {
    id: 'white-ermine',
    name: 'White Ermine',
    latin: 'Spilosoma lubricipeda',
    kind: 'moth', rarity: 'common',
    base: { hp: 48, atk: 42, def: 44, spd: 44, evasion: 35 },
    signature: { name: 'Ermine Flurry', power: 52, acc: 0.97, desc: 'A snow-white flurry with a surprising amount of fluff behind it.' },
    desc: 'A snow-white charmer in a coat of black polka dots. Looks like a tiny ermine stole that learned to fly.',
    fact: 'Its famously furry caterpillars feed on docks and nettles.',
    art: {
      shape: 'classic', pattern: 'ermine', scale: 1.04, icon: '🤍', fuzzy: true, antenna: 'feather',
      palette: { base1: '#fffdf6', base2: '#f1ede0', accent: '#3b3b41', dark: '#25252b', light: '#ffffff', spot: '#2d2d33', glow: '#fff2d0' },
    },
  },
  {
    id: 'common-quaker',
    name: 'Common Quaker',
    latin: 'Orthosia cerasi',
    kind: 'moth', rarity: 'common',
    base: { hp: 46, atk: 44, def: 40, spd: 46, evasion: 37 },
    signature: { name: 'Quaker Shake', power: 52, acc: 0.98, desc: 'A gentle, Quakerly shimmy that somehow knocks the foe sideways.' },
    desc: 'A sober, soft-winged moth in toast-and-cocoa tones. Early in the year it shrugs off frost like it is nothing.',
    fact: 'One of the first moths to emerge in late winter, flying on mild nights.',
    art: {
      shape: 'classic', pattern: 'quaker', scale: 1.02, icon: '🪵', fuzzy: true, antenna: 'feather',
      palette: { base1: '#bfa47f', base2: '#806649', accent: '#4a392a', dark: '#2e231a', light: '#f1e3c6', spot: '#d6b98d', glow: '#d8b689' },
    },
  },
  {
    id: 'rosy-maple',
    name: 'Rosy Maple Moth',
    latin: 'Dryocampa rubicunda',
    kind: 'moth', rarity: 'uncommon',
    base: { hp: 52, atk: 50, def: 48, spd: 48, evasion: 38 },
    signature: { name: 'Rosy Ruffle', power: 58, acc: 0.96, desc: 'A puff of candy-floss pink that leaves the foe oddly charmed.' },
    desc: 'The fluffy sweetheart of the moth world: raspberry-pink and butter-yellow from antennae to wingtips. Too cute to resist.',
    fact: 'In its green-striped caterpillar stage it is known as the mapleworm, and it munches maple leaves.',
    art: {
      shape: 'classic', pattern: 'rosymaple', scale: 1.02, icon: '🌸', fuzzy: true, antenna: 'feather',
      palette: { base1: '#ffd35c', base2: '#ffc43d', accent: '#f06a9a', dark: '#6b2d40', light: '#fff1f6', spot: '#ff8fb6', glow: '#ffd1dd' },
    },
  },
  {
    id: 'garden-tiger',
    name: 'Garden Tiger Moth',
    latin: 'Arctia caja',
    kind: 'moth', rarity: 'uncommon',
    base: { hp: 56, atk: 52, def: 46, spd: 46, evasion: 37 },
    signature: { name: 'Tiger Tantrum', power: 59, acc: 0.95, desc: 'Flashes scarlet hindwings, then delivers a startlingly fluffy headbutt.' },
    desc: "Chocolate forewings marbled in cream, with scarlet-and-blue flashy knickers underneath. A walking 'do not eat me' sign.",
    fact: 'When startled it flashes its bright hindwings and can even make a squeaking hiss.',
    art: {
      shape: 'classic', pattern: 'gardentiger', scale: 1.08, icon: '🧸', fuzzy: true, antenna: 'feather',
      palette: { base1: '#5b3d2e', base2: '#34221a', accent: '#f0e2c4', dark: '#1c110d', light: '#fff5e1', spot: '#e0502f', glow: '#ff9966' },
    },
  },
  {
    id: 'luna-moth',
    name: 'Luna Moth',
    latin: 'Actias luna',
    kind: 'moth', rarity: 'rare',
    base: { hp: 56, atk: 58, def: 48, spd: 60, evasion: 48 },
    signature: { name: 'Luna Drift', power: 63, acc: 0.96, desc: 'Glides on moonlit wings and bonks the foe with improbable grace.' },
    desc: 'A ghostly lime-green night flyer with sweeping tails and golden eyespots. Adults live only about a week — all the more reason to treasure one.',
    fact: 'Its long hindwing tails spin as it flies, confusing bat echolocation.',
    art: {
      shape: 'swallowtail', pattern: 'luna', scale: 1.16, icon: '🌙', fuzzy: true, antenna: 'feather',
      palette: { base1: '#b9f18c', base2: '#6dce7b', accent: '#3d8f5e', dark: '#1e4a3a', light: '#f7ffd9', spot: '#f2d15b', glow: '#b6ff9c' },
    },
  },
  {
    id: 'deaths-head',
    name: "Death's-head Hawkmoth",
    latin: 'Acherontia atropos',
    kind: 'moth', rarity: 'rare',
    base: { hp: 60, atk: 62, def: 50, spd: 52, evasion: 42 },
    signature: { name: 'Skull Knock', power: 65, acc: 0.94, desc: 'A heavyweight hawkmoth headbutt with a skull-shaped thud.' },
    desc: "Europe's largest hawkmoth, dressed in mottled mahogany and mustard. The skull marking on its thorax is theatrical — and it also raids beehives for honey.",
    fact: 'It can squeak audibly when handled and sneaks into honeybee nests to steal honey.',
    art: {
      shape: 'hawk', pattern: 'deathshead', scale: 1.14, icon: '💀', fuzzy: true, antenna: 'feather', bodyMark: 'skull',
      palette: { base1: '#7b5a3c', base2: '#3d2a1c', accent: '#e7b94c', dark: '#1a110b', light: '#f6e4bd', spot: '#f0c553', glow: '#e8b25a' },
    },
  },
  {
    id: 'sunset-moth',
    name: 'Madagascan Sunset Moth',
    latin: 'Chrysiridia rhipheus',
    kind: 'moth', rarity: 'epic',
    base: { hp: 64, atk: 68, def: 56, spd: 64, evasion: 51 },
    signature: { name: 'Prism Parade', power: 69, acc: 0.94, desc: "A dazzling rainbow sweep that leaves sparkles in the foe's eyes." },
    desc: 'Not a butterfly, despite the daytime habits and outrageous wardrobe. Its wing scales bend light into every colour of a sunset — a living stained-glass window.',
    fact: 'Its caterpillar spins a silk cocoon and hangs from a thread like a tiny lantern before emerging.',
    art: {
      shape: 'swallowtail', pattern: 'sunset', scale: 1.2, icon: '🌈', fuzzy: true, antenna: 'feather',
      palette: { base1: '#1ed7a0', base2: '#0e8f8a', accent: '#ffb02e', dark: '#0b1c20', light: '#fff2b8', spot: '#ff4d6d', glow: '#ffcf5c' },
    },
  },
  {
    id: 'comet-moth',
    name: 'Comet Moth',
    latin: 'Argema mittrei',
    kind: 'moth', rarity: 'epic',
    base: { hp: 66, atk: 66, def: 58, spd: 62, evasion: 50 },
    signature: { name: 'Comet Tail', power: 69, acc: 0.93, desc: 'Sweeps in trailing streamers of gold and leaves a comet-shaped bruise.' },
    desc: 'A huge Madagascan moon moth in marmalade-orange and rose, trailing long ribbon tails like a comet that forgot to stop glowing. Males can span nearly a foot.',
    fact: 'Adults cannot feed, so they live only a few days — entirely devoted to finding a mate.',
    art: {
      shape: 'swallowtail', pattern: 'comet', scale: 1.22, icon: '☄️', fuzzy: true, antenna: 'feather',
      palette: { base1: '#ffc94a', base2: '#f58b3e', accent: '#f0627e', dark: '#5a2418', light: '#fff4d6', spot: '#ef4d6c', glow: '#ffd67a' },
    },
  },
  {
    id: 'atlas-moth',
    name: 'Atlas Moth',
    latin: 'Attacus atlas',
    kind: 'moth', rarity: 'legendary',
    base: { hp: 82, atk: 80, def: 70, spd: 60, evasion: 48 },
    signature: { name: 'Atlas Avalanche', power: 76, acc: 0.92, desc: 'A wing-wide slam with the weight of a whole atlas behind it.' },
    desc: 'One of the largest moths on Earth, with a wingspan to make birds think twice. Its wingtips wear a pair of snake heads to scare off trouble.',
    fact: 'In Taiwan its strong silk cocoons are used as tiny purses; the adult moth has no mouth and lives only to breed.',
    art: {
      shape: 'birdwing', pattern: 'atlas', scale: 1.28, icon: '🐍', fuzzy: true, antenna: 'feather',
      palette: { base1: '#b95b2e', base2: '#6e2d1c', accent: '#f1dfb9', dark: '#23110c', light: '#fff1d6', spot: '#f7e8c8', glow: '#ff9d5c' },
    },
  },
  {
    id: 'white-witch',
    name: 'White Witch Moth',
    latin: 'Thysania agrippina',
    kind: 'moth', rarity: 'legendary',
    base: { hp: 78, atk: 82, def: 64, spd: 68, evasion: 54 },
    signature: { name: 'Witchlight Hex', power: 75, acc: 0.92, desc: 'A pale flicker, a whispered hex, and a wallop like a moonlit paper aeroplane.' },
    desc: "The largest wingspan of any moth — up to a foot across — drifting through the night like a scrap of enchanted parchment. Its zigzag markings are said to ward off hexes.",
    fact: 'Also called the ghost moth or Mexican white witch; its caterpillars feed on legume trees.',
    art: {
      shape: 'classic', pattern: 'whitewitch', scale: 1.3, icon: '🕯️', fuzzy: true, antenna: 'feather',
      palette: { base1: '#fbf7ee', base2: '#ded5c4', accent: '#2d2a35', dark: '#17151d', light: '#ffffff', spot: '#d9c18e', glow: '#fff1d0' },
    },
  },

  // ------------------------------------------------- SPECIAL MEADOW SNAILS
  {
    id: 'amber-snail',
    name: 'Amber Snail',
    latin: 'Succinea putris',
    kind: 'snail', rarity: 'common',
    base: { hp: 52, atk: 38, def: 48, spd: 30, evasion: 12 },
    signature: { name: 'Amber Cling', power: 50, acc: 0.99, desc: 'A sticky shell-hug that is surprisingly hard to shake off.' },
    desc: 'A glossy little wanderer with a shell like a drop of warm honey. It leaves a shining trail through the damp grass and is delighted to meet you.',
    fact: 'Amber snails often shelter on waterside plants and reeds.',
    art: {
      shape: 'snail', pattern: 'amber', scale: 1.0, icon: '🐌',
      palette: { base1: '#f2b45e', base2: '#b9712e', accent: '#6b3d19', dark: '#3a2412', light: '#fff0cf', spot: '#ffd58a', glow: '#ffc46b' },
    },
  },
  {
    id: 'grove-snail',
    name: 'Grove Snail',
    latin: 'Cepaea nemoralis',
    kind: 'snail', rarity: 'uncommon',
    base: { hp: 58, atk: 44, def: 52, spd: 32, evasion: 13 },
    signature: { name: 'Shell Slam', power: 57, acc: 0.96, desc: 'A confident bonk with a banded spiral shell.' },
    desc: 'No two Grove Snails wear quite the same stripes. This one has a sunny shell and a fondness for shady hedgerows.',
    fact: 'Their banding patterns are inherited and vary wildly between neighbours.',
    art: {
      shape: 'snail', pattern: 'grove', scale: 1.0, icon: '🐌',
      palette: { base1: '#f0d060', base2: '#8d5a2f', accent: '#d8a43d', dark: '#24170d', light: '#fff4c9', spot: '#5d3b20', glow: '#ffe27a' },
    },
  },
  {
    id: 'violet-globe-snail',
    name: 'Violet Globe Snail',
    latin: 'Helix lucorum',
    kind: 'snail', rarity: 'rare',
    base: { hp: 66, atk: 50, def: 60, spd: 34, evasion: 14 },
    signature: { name: 'Violet Whorl', power: 64, acc: 0.94, desc: 'A dizzying spiral spin that leaves foes seeing purple.' },
    desc: 'A plump, glossy snail with a deep violet sheen. On cool mornings it emerges to trace slow spirals in the dew.',
    fact: 'Its thick shell helps it wait out dry spells in a sealed summer sleep.',
    art: {
      shape: 'snail', pattern: 'violet', scale: 1.05, icon: '🐌',
      palette: { base1: '#8b62d6', base2: '#4d2d86', accent: '#2c1748', dark: '#180d2b', light: '#efe2ff', spot: '#c7a6ff', glow: '#b491ff' },
    },
  },
  {
    id: 'opalescent-tree-snail',
    name: 'Opalescent Tree Snail',
    latin: 'Samoana attenuata',
    kind: 'snail', rarity: 'epic',
    base: { hp: 72, atk: 60, def: 62, spd: 42, evasion: 17 },
    signature: { name: 'Pearl Glide', power: 68, acc: 0.93, desc: 'A shimmering slide that dazzles before it bonks.' },
    desc: 'A jewel of the treetops, its shell flashes pearl, mint and rose as it turns. It descends only for the freshest leaves.',
    fact: 'Tree snails are slow-growing and some live for many years.',
    art: {
      shape: 'snail', pattern: 'opalescent', scale: 1.08, icon: '🐌',
      palette: { base1: '#a8f0e2', base2: '#7c8ff0', accent: '#d88ecf', dark: '#2c2450', light: '#f2fffc', spot: '#ffd1ec', glow: '#b8f6ff' },
    },
  },
  {
    id: 'golden-emperor-snail',
    name: 'Golden Emperor Snail',
    latin: 'Achatina aurea',
    kind: 'snail', rarity: 'legendary',
    base: { hp: 84, atk: 66, def: 74, spd: 38, evasion: 15 },
    signature: { name: 'Imperial Shell', power: 74, acc: 0.92, desc: 'A stately, gleaming ram that echoes like a struck bell.' },
    desc: 'A rare giant said to guard the oldest flower banks. Its polished golden shell catches every sunbeam and its eyestalks regard you with calm majesty.',
    fact: 'Ancient shell relics of great land snails can last for thousands of years.',
    art: {
      shape: 'snail', pattern: 'golden', scale: 1.15, icon: '🐌',
      palette: { base1: '#ffd66b', base2: '#b77a16', accent: '#fff0b0', dark: '#3e2908', light: '#fff9df', spot: '#ffffff', glow: '#ffe08a' },
    },
  },

  // --------------------------------------------- SPECIAL MEADOW DRAGONFLIES
  {
    id: 'scarlet-darter',
    name: 'Scarlet Darter',
    latin: 'Crocothemis erythraea',
    kind: 'dragonfly', rarity: 'common',
    base: { hp: 46, atk: 50, def: 36, spd: 62, evasion: 65 },
    signature: { name: 'Scarlet Dart', power: 52, acc: 0.97, desc: 'A bright red zip across the pond.' },
    desc: 'A fiery little acrobat that skims the water in short, snappy dashes. Its scarlet glow is easy to spot on a sunny afternoon.',
    fact: 'Dragonflies can hover and even fly backwards.',
    art: {
      shape: 'dragonfly', pattern: 'scarlet', scale: 1.0, icon: '🪰',
      palette: { base1: '#ff5a3c', base2: '#b5261b', accent: '#ffb17a', dark: '#36100b', light: '#fff0e4', spot: '#ffd18a', glow: '#ff8a5c' },
    },
  },
  {
    id: 'blue-dasher',
    name: 'Blue Dasher',
    latin: 'Pachydiplax longipennis',
    kind: 'dragonfly', rarity: 'uncommon',
    base: { hp: 50, atk: 54, def: 38, spd: 66, evasion: 69 },
    signature: { name: 'Blue Bolt', power: 58, acc: 0.96, desc: 'A powder-blue blur with a sharp turnaround.' },
    desc: 'A sky-blue daredevil with pale, glassy wings. It loves to perch on the tallest reed and watch the whole pond.',
    fact: 'Males develop a dusty blue bloom on their bodies as they mature.',
    art: {
      shape: 'dragonfly', pattern: 'blue', scale: 1.02, icon: '🪰',
      palette: { base1: '#58b7ff', base2: '#2456c9', accent: '#bde8ff', dark: '#0e1c42', light: '#f0faff', spot: '#ffffff', glow: '#7dd0ff' },
    },
  },
  {
    id: 'green-darner',
    name: 'Green Darner',
    latin: 'Anax junius',
    kind: 'dragonfly', rarity: 'rare',
    base: { hp: 58, atk: 62, def: 44, spd: 70, evasion: 74 },
    signature: { name: 'Darner Dash', power: 64, acc: 0.94, desc: 'A powerful, patrolling rush that feels like a green gust.' },
    desc: 'A big, bold dragonfly with a bright green thorax and a long, mosaic tail. It patrols the pond like a tiny emerald helicopter.',
    fact: 'Green darners are strong migrators and travel huge distances.',
    art: {
      shape: 'dragonfly', pattern: 'green', scale: 1.06, icon: '🪰',
      palette: { base1: '#5edb8a', base2: '#1d8f5a', accent: '#c8ff9e', dark: '#0b2c1d', light: '#effff2', spot: '#ffe66e', glow: '#8affb0' },
    },
  },
  {
    id: 'roseate-skimmer',
    name: 'Roseate Skimmer',
    latin: 'Orthemis ferruginea',
    kind: 'dragonfly', rarity: 'epic',
    base: { hp: 64, atk: 68, def: 48, spd: 72, evasion: 76 },
    signature: { name: 'Rose Rush', power: 69, acc: 0.93, desc: 'A sweeping petal-pink strike from above.' },
    desc: 'A stunning rosy dragonfly whose body shifts from magenta to copper in the light. It cruises the flower banks with effortless grace.',
    fact: 'Skimmers are among the most colourful dragonflies in the Americas.',
    art: {
      shape: 'dragonfly', pattern: 'roseate', scale: 1.08, icon: '🪰',
      palette: { base1: '#ff7fbf', base2: '#c23380', accent: '#ffd0e6', dark: '#3d1230', light: '#fff2f9', spot: '#ffe28a', glow: '#ff9ed0' },
    },
  },
  {
    id: 'golden-ringed-dragonfly',
    name: 'Golden-ringed Dragonfly',
    latin: 'Cordulegaster boltonii',
    kind: 'dragonfly', rarity: 'legendary',
    base: { hp: 76, atk: 76, def: 54, spd: 78, evasion: 82 },
    signature: { name: 'Golden Ring', power: 75, acc: 0.92, desc: 'A looping golden strike that gleams like a falling crown.' },
    desc: 'A magnificent dark dragonfly banded in bright gold, said to appear only over the clearest streams. Its huge green eyes miss nothing.',
    fact: 'Golden-ringed dragonflies are powerful flyers that patrol stream corridors.',
    art: {
      shape: 'dragonfly', pattern: 'goldenring', scale: 1.12, icon: '🪰',
      palette: { base1: '#2c333b', base2: '#14181d', accent: '#ffd24a', dark: '#0a0d10', light: '#fff6cf', spot: '#ffe98a', glow: '#ffdf6e' },
    },
  },

  // --------------------------------------------- SPECIAL MEADOW BEES
  {
    id: 'buff-bumblebee',
    name: 'Buff-tailed Bumblebee',
    latin: 'Bombus terrestris',
    kind: 'bee', rarity: 'common',
    base: { hp: 52, atk: 44, def: 42, spd: 42, evasion: 34 },
    signature: { name: 'Buff Buzz', power: 51, acc: 0.98, desc: 'A cosy, booming headbutt wrapped in tawny fuzz.' },
    desc: 'A round, velvety pollinator with tawny bands and a warm buff tail. Catchable bumblebees are a little bolder than the meadow honeybees and love to inspect every bright flower.',
    fact: 'Buff-tailed bumblebees are early risers and can forage on cool mornings.',
    art: {
      shape: 'bee', pattern: 'buff', scale: 1.0, icon: '🐝',
      palette: { base1: '#f4c44e', base2: '#3a2b1c', accent: '#fff0b8', dark: '#1f160d', light: '#fff8e0', spot: '#ffe28a', glow: '#ffd56e' },
    },
  },
  {
    id: 'blue-banded-bee',
    name: 'Blue-banded Bee',
    latin: 'Amegilla cingulata',
    kind: 'bee', rarity: 'uncommon',
    base: { hp: 54, atk: 48, def: 42, spd: 50, evasion: 40 },
    signature: { name: 'Azure Drum', power: 56, acc: 0.96, desc: 'A rapid, buzzing shimmer of electric-blue bands.' },
    desc: 'A streamlined native bee wearing vivid metallic-blue stripes across a dark abdomen. It darts between blossoms so fast its wings blur into little clouds.',
    fact: 'Blue-banded bees are solitary and famously fast fliers.',
    art: {
      shape: 'bee', pattern: 'blueband', scale: 1.02, icon: '🐝',
      palette: { base1: '#3e8ee8', base2: '#16233f', accent: '#9fdcff', dark: '#0a142b', light: '#eef8ff', spot: '#b9e8ff', glow: '#6db8ff' },
    },
  },
  {
    id: 'violet-carpenter-bee',
    name: 'Violet Carpenter Bee',
    latin: 'Xylocopa violacea',
    kind: 'bee', rarity: 'rare',
    base: { hp: 60, atk: 58, def: 48, spd: 54, evasion: 43 },
    signature: { name: 'Violet Drill', power: 64, acc: 0.94, desc: 'A glossy violet charge that buzzes like a tiny drill.' },
    desc: 'A big, glossy black bee whose body and wings flash deep violet in the sun. It nests in old wood and patrols the flower banks with a low, resonant hum.',
    fact: 'Carpenter bees are named for their habit of tunnelling into dead wood.',
    art: {
      shape: 'bee', pattern: 'violet', scale: 1.06, icon: '🐝',
      palette: { base1: '#5a3fc0', base2: '#1b1238', accent: '#a98bff', dark: '#0b071c', light: '#f0e9ff', spot: '#c7b2ff', glow: '#9a7bff' },
    },
  },
  {
    id: 'neon-cuckoo-bee',
    name: 'Neon Cuckoo Bee',
    latin: 'Thyreus nitidulus',
    kind: 'bee', rarity: 'epic',
    base: { hp: 66, atk: 64, def: 50, spd: 60, evasion: 48 },
    signature: { name: 'Neon Pulse', power: 69, acc: 0.93, desc: 'A dazzling electric-blue flash that stuns the senses.' },
    desc: 'A jewel-like cuckoo bee patterned in electric blue and black. It slips quietly into other bees\u2019 nests and is as cunning as it is stunning.',
    fact: 'Cuckoo bees lay their eggs in the nests of other bee species.',
    art: {
      shape: 'bee', pattern: 'neon', scale: 1.08, icon: '🐝',
      palette: { base1: '#32c7ff', base2: '#0b1b2e', accent: '#9ff1ff', dark: '#051019', light: '#e8fcff', spot: '#ffffff', glow: '#5fe0ff' },
    },
  },
  {
    id: 'wallaces-giant-bee',
    name: "Wallace's Giant Bee",
    latin: 'Megachile pluto',
    kind: 'bee', rarity: 'legendary',
    base: { hp: 80, atk: 74, def: 62, spd: 54, evasion: 43 },
    signature: { name: 'Giant Mandible', power: 76, acc: 0.92, desc: 'A formidable pinch from jaws like polished antlers.' },
    desc: 'The largest bee on Earth: a jet-black titan with huge deer-like mandibles and bold cream-gold bands. Seeing one in the meadow is a once-in-a-lifetime event.',
    fact: 'Wallace\u2019s giant bees were thought lost for decades before being rediscovered.',
    art: {
      shape: 'bee', pattern: 'giant', scale: 1.16, icon: '🐝',
      palette: { base1: '#2a211c', base2: '#120e0b', accent: '#f2b544', dark: '#080605', light: '#fff4d6', spot: '#ffe08a', glow: '#ffca5e' },
    },
  },
];

// ---------------------------------------------------------------------------
// Caterpillar nursery recipes + host plants, one for every species
// ---------------------------------------------------------------------------
const CATERPILLAR_INFO = {
  'cabbage-white': { host: 'Cabbage leaves', cat: { body: '#8fc85a', band: '#f2df68', accent: '#4d7a34', style: 'spotted' } },
  'orange-sulphur': { host: 'Clover and alfalfa', cat: { body: '#7ac15c', band: '#efd260', accent: '#3f7a3f', style: 'striped' } },
  'meadow-brown': { host: 'Meadow grasses', cat: { body: '#b8a46a', band: '#7c6b44', accent: '#e8d8a5', style: 'striped' } },
  'painted-lady': { host: 'Thistles and nettles', cat: { body: '#5c564e', band: '#f0cc5c', accent: '#cfd3c0', style: 'striped' } },
  'red-admiral': { host: 'Stinging nettles', cat: { body: '#403a36', band: '#f0d78a', accent: '#d9c27a', style: 'spotted' } },
  'viceroy': { host: 'Willow and poplar', cat: { body: '#c9c3a8', band: '#6a6455', accent: '#f4f0dd', style: 'horned' } },
  'common-blue': { host: "Bird's-foot trefoil", cat: { body: '#8fcf6a', band: '#e5f0a8', accent: '#f08a9a', style: 'smooth' } },
  'monarch': { host: 'Milkweed', cat: { body: '#f4e36a', band: '#1f1d1a', accent: '#fff6d8', style: 'banded' } },
  'tiger-swallowtail': { host: 'Magnolia and cherry', cat: { body: '#7fc456', band: '#1f2a1a', accent: '#f2a541', style: 'eyespot' } },
  'blue-morpho': { host: 'Inga and pea family', cat: { body: '#c98d6c', band: '#7a4a38', accent: '#f2d6a2', style: 'fuzzy' } },
  'purple-emperor': { host: 'Willow and sallow', cat: { body: '#8fc86c', band: '#e8d58c', accent: '#e0a1b0', style: 'horned' } },
  'peacock': { host: 'Nettles and hops', cat: { body: '#2b2a2d', band: '#f4f0e4', accent: '#e8c34e', style: 'spotted' } },
  'rajah-brooke': { host: 'Aristolochia pipevine', cat: { body: '#6d4a3a', band: '#e9dec5', accent: '#ce9a62', style: 'spotted' } },
  'kaiser-i-hind': { host: 'Magnolia leaves', cat: { body: '#8fcf6a', band: '#e9efb0', accent: '#f2c64d', style: 'smooth' } },
  'queen-alexandra': { host: 'Aristolochia pipevine', cat: { body: '#6b4a3d', band: '#e8d9b8', accent: '#caa06a', style: 'banded' } },
  'white-ermine': { host: 'Dock and nettles', cat: { body: '#6a5848', band: '#3a2f27', accent: '#f7efe0', style: 'fuzzy' } },
  'common-quaker': { host: 'Oak and willow', cat: { body: '#8bb35a', band: '#c9dd8f', accent: '#5c7f3a', style: 'striped' } },
  'rosy-maple': { host: 'Maple leaves', cat: { body: '#9fcd6a', band: '#ef7fa4', accent: '#27351f', style: 'spotted' } },
  'garden-tiger': { host: 'Dandelion and dock', cat: { body: '#4a3b31', band: '#d3b48c', accent: '#f3e8d8', style: 'fuzzy' } },
  'luna-moth': { host: 'Walnut and birch', cat: { body: '#8bd066', band: '#f0d16b', accent: '#e7534f', style: 'spotted' } },
  'deaths-head': { host: 'Potato and nightshade', cat: { body: '#d9cf62', band: '#7a5b35', accent: '#4b3a22', style: 'horned' } },
  'sunset-moth': { host: 'Omphalea leaves', cat: { body: '#f2e9d8', band: '#2e2b2f', accent: '#e5b43c', style: 'banded' } },
  'comet-moth': { host: 'Eugenia and tapia', cat: { body: '#7bd36b', band: '#ffe27a', accent: '#ef5e72', style: 'spotted' } },
  'atlas-moth': { host: 'Cinnamon and citrus', cat: { body: '#a6d47a', band: '#f0f5e3', accent: '#dbe8cf', style: 'spotted' } },
  'white-witch': { host: 'Senna and Cassia', cat: { body: '#e9e1d0', band: '#33313a', accent: '#bca879', style: 'banded' } },
};

for (const s of SPECIES) {
  s.kind = s.kind || 'butterfly';
  const isLepidopteran = s.kind === 'butterfly' || s.kind === 'moth';
  const info = isLepidopteran
    ? (CATERPILLAR_INFO[s.id] || { host: 'Meadow leaves', cat: { body: '#9ccf6e', band: '#f0dd80', accent: '#4e7a41', style: 'striped' } })
    : { host: s.kind === 'snail' ? 'Pond banks & damp leaves' : s.kind === 'bee' ? 'Flower drifts & blossom' : 'Pond margins & reeds' };
  s.host = info.host;
  if (info.cat) s.caterpillar = info.cat;
  s.hasCaterpillar = isLepidopteran;
}

export const SPECIES_BY_ID = Object.fromEntries(SPECIES.map((s) => [s.id, s]));

export const SPECIES_BY_RARITY = RARITY_ORDER.reduce((acc, r) => {
  acc[r] = SPECIES.filter((s) => s.rarity === r);
  return acc;
}, {});

export const SPECIES_BY_KIND = {
  butterfly: SPECIES.filter((s) => s.kind === 'butterfly'),
  moth: SPECIES.filter((s) => s.kind === 'moth'),
  bee: SPECIES.filter((s) => s.kind === 'bee'),
  snail: SPECIES.filter((s) => s.kind === 'snail'),
  dragonfly: SPECIES.filter((s) => s.kind === 'dragonfly'),
};
export const KIND_LABEL = { butterfly: 'Butterfly', moth: 'Moth', bee: 'Bee', snail: 'Snail', dragonfly: 'Dragonfly' };
export const SPECIAL_KINDS = ['bee', 'snail', 'dragonfly'];
export const TOTAL_SPECIES = SPECIES.length;

// New keepers choose one of three rare butterflies to start with.
export const STARTER_SPECIES_IDS = ['monarch', 'tiger-swallowtail', 'blue-morpho'];
export const STARTER_LEVEL = 9;
export const STARTER_SPECIES = STARTER_SPECIES_IDS.map((id) => SPECIES_BY_ID[id]);

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------
let uidCounter = 0;
export function uid(prefix = 'id') {
  uidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${uidCounter.toString(36)}_${Math.floor(Math.random() * 46656).toString(36)}`;
}

export function rand(min, max) { return min + Math.random() * (max - min); }
export function randInt(min, max) { return Math.floor(rand(min, max + 1)); }
export function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
export function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Deterministic PRNG for repeatable wing art per individual. */
export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Butterflies: stats, levelling, wild generation
// ---------------------------------------------------------------------------
export function xpNeeded(level) {
  return Math.round(30 + level * 16 + level * level * 0.6);
}

export function calcStats(speciesId, level, variance = 1) {
  const species = SPECIES_BY_ID[speciesId];
  const r = RARITIES[species.rarity];
  const lvl = 1 + 0.085 * (level - 1);
  return {
    hp: Math.round((species.base.hp * 1.8 + 10) * r.mult * (1 + 0.075 * (level - 1)) * variance),
    atk: Math.round(species.base.atk * r.mult * lvl * variance),
    def: Math.round(species.base.def * r.mult * lvl * variance),
    spd: Math.round(species.base.spd * r.mult * lvl * variance),
    evasion: Math.round((species.base.evasion ?? species.base.spd * 0.8) * r.mult * lvl * variance),
  };
}

export function getStats(bf) {
  return calcStats(bf.speciesId, bf.level, bf.variance ?? 1);
}

export function getSpecies(bfOrId) {
  const id = typeof bfOrId === 'string' ? bfOrId : bfOrId.speciesId;
  return SPECIES_BY_ID[id];
}

export function getRarity(bfOrRarity) {
  const id = typeof bfOrRarity === 'string' ? bfOrRarity : bfOrRarity.rarity;
  return RARITIES[id] ?? RARITIES.common;
}

/** Level range wild critters of a rarity spawn at in a given dimension. */
export function wildLevelRange(rarityId, dimension = 1) {
  const r = RARITIES[rarityId] ?? RARITIES.common;
  const offset = dimensionLevelOffset(dimension);
  return [r.levels[0] + offset, r.levels[1] + offset];
}

export function createWild(speciesId, opts = {}) {
  const species = SPECIES_BY_ID[speciesId];
  const r = RARITIES[species.rarity];
  const dimension = Math.max(1, Math.floor(Number(opts.dimension) || 1));
  const [lo, hi] = wildLevelRange(species.rarity, dimension);
  const level = opts.level ?? randInt(lo, hi);
  const variance = opts.variance ?? Number(rand(0.97, 1.03).toFixed(3));
  const seed = opts.seed ?? randInt(1, 9999999);
  const stats = calcStats(speciesId, level, variance);
  return {
    id: opts.id ?? uid('w'),
    speciesId, rarity: species.rarity, level, variance, seed, stats,
    hp: stats.maxHp, calmed: false, baited: false, initial: Boolean(opts.initial), tierIndex: opts.tierIndex ?? 0,
    dimension,
  };
}

/** Weighted rarity for respawns. */
export function rollRarity() {
  const table = [
    ['common', 0.45], ['uncommon', 0.29], ['rare', 0.15], ['epic', 0.075], ['legendary', 0.035],
  ];
  let roll = Math.random();
  for (const [rarity, weight] of table) {
    roll -= weight;
    if (roll <= 0) return rarity;
  }
  return 'common';
}

export function createCaught(wild) {
  const species = SPECIES_BY_ID[wild.speciesId];
  return {
    id: uid('b'),
    speciesId: wild.speciesId,
    rarity: species.rarity,
    level: wild.level,
    xp: 0,
    energy: randInt(78, 96),
    bond: 5,
    variance: wild.variance ?? 1,
    seed: wild.seed ?? randInt(1, 9999999),
    fed: 0,
    caughtAt: Date.now(),
  };
}

export const CATCH_MAX_CHANCE = 0.97;
export const BAIT_CATCH_BONUS = 0.6;
export const BAIT_MIN_CHANCE = 0.9;

export function catchChance(wild, calmed = false, baited = Boolean(wild && wild.baited)) {
  const r = RARITIES[wild.rarity];
  let chance = r.catch + (calmed ? r.calmBonus : 0);
  if (baited) chance = Math.max(chance + BAIT_CATCH_BONUS, BAIT_MIN_CHANCE);
  return Math.min(CATCH_MAX_CHANCE, Math.round(chance * 100) / 100);
}

// ---------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------
export function getMoves(bf) {
  const species = SPECIES_BY_ID[bf.speciesId];
  return [
    {
      id: 'signature', name: species.signature.name, power: species.signature.power,
      acc: species.signature.acc, kind: 'attack', icon: species.art.icon,
      desc: species.signature.desc,
    },
    {
      id: 'bash', name: 'Flutter Bash', power: 40, acc: 0.98, kind: 'attack', icon: '💥',
      desc: 'A dependable flying shoulder-barge.',
    },
    {
      id: 'dazzle', name: 'Dazzle Dust', power: 0, acc: 0.9, kind: 'status', icon: '✨',
      desc: "A puff of glittering scales. Lowers the foe's Attack by one stage.",
    },
    {
      id: 'sip', name: 'Nectar Sip', power: 0, acc: 1, kind: 'heal', heal: 0.34, once: true, icon: '🍯',
      desc: 'A restorative slurp. Restores 34% HP, once per duel.',
    },
  ];
}

export function stageMultiplier(stage) {
  return 1 + 0.2 * clamp(stage, -2, 2);
}

export const EVASION_SWIFT_FACTOR = 3.5;
export const MAX_DODGE_CHANCE = 0.42;

/** Chance an attack is slipped outright, pitting defender Evasion vs attacker Swift. */
export function evasionChance(attackerStats, defenderStats) {
  const evasion = Math.max(0, Number(defenderStats?.evasion) || 0);
  const swift = Math.max(1, Number(attackerStats?.spd) || 1);
  return clamp(evasion / (evasion + swift * EVASION_SWIFT_FACTOR), 0, MAX_DODGE_CHANCE);
}

/**
 * Resolve an attack. Returns { damage, crit, missed, dodged }.
 * Accuracy is rolled first; a hit can then be dodged using the defender's
 * Evasion against the attacker's Swift. Higher rarity & level raise stats, so
 * rarer critters hit harder, dodge more and last longer.
 */
export function computeDamage(attacker, defender, move, attackerMods, defenderMods, rng = Math.random) {
  if (rng() > move.acc) return { damage: 0, missed: true, dodged: false, crit: false };
  const aStats = getStats(attacker);
  const dStats = getStats(defender);
  if (rng() < evasionChance(aStats, dStats)) {
    return { damage: 0, missed: true, dodged: true, crit: false };
  }
  const atk = aStats.atk * stageMultiplier(attackerMods.atk);
  const def = dStats.def * stageMultiplier(defenderMods.def);
  const rMult = getRarity(attacker).rank;
  const critChance = 0.06 + rMult * 0.025;
  const crit = rng() < critChance;
  const roll = 0.88 + rng() * 0.2;
  const levelGrowth = 1 + 0.075 * (attacker.level - 1);
  let damage = move.power * 0.5 * (atk / def) * levelGrowth * roll;
  if (crit) damage *= 1.45;
  return { damage: Math.max(1, Math.round(damage)), crit, missed: false, dodged: false };
}

// ---------------------------------------------------------------------------
// Endless supply of witty battle commentary
// ---------------------------------------------------------------------------
export const QUIPS = {
  hit: [
    '{a} lands {move} right on the antennae!',
    '{move} connects! {d} did not see that coming.',
    'A solid hit! {d} spins like a sycamore seed.',
    '{a} delivers {move} with tremendous flutter.',
    'Direct hit! Somewhere, a flower loses a petal.',
  ],
  crit: [
    'A critical hit! {move} was absolutely personal.',
    'Ooh, a weak spot! {a} found it with {move}.',
    'CRITICAL! {d} will be feeling that at breakfast.',
  ],
  miss: [
    '{a} misses! {d} politely steps aside.',
    '{move} sails past. Awkward.',
    'A gust at the wrong moment — {a} whiffs completely.',
  ],
  dodge: [
    '{d} reads the move and slips aside — Evasion!',
    '{move} cuts through empty air as {d} darts clear.',
    '{d} is just too evasive! {move} sails harmlessly by.',
  ],
  status: [
    '{a} shakes out a cloud of Dazzle Dust. {d} is seeing stars!',
    'Dazzle Dust! {d} cannot stop squinting.',
    '{d} is dazzled. Its Attack drops like a stone.',
  ],
  statusFail: [
    '{a} shakes out Dazzle Dust — but {d} is already as dazzled as it can be.',
    'More sparkles? {d} just shrugs them off.',
  ],
  heal: [
    '{a} sips deep from the nectar cup. Much better!',
    '{a} takes a restorative slurp. Ahh, floral.',
    'Nectar Sip! {a} looks positively refreshed.',
  ],
  healFull: [
    '{a} tries to sip nectar, but is already completely full.',
    '{a} is too stuffed for another drop.',
  ],
  healUsed: [
    '{a} is out of nectar sips for this duel!',
    'The nectar cup is empty. Should have sipped earlier.',
  ],
  win: [
    'Victory! The wild flutterer is worn out and calmed.',
    'A flutteringly fine win!',
    'The meadow erupts in tiny, silent applause.',
  ],
  lose: [
    'Oh, wings! Your critter needs a rest.',
    'Defeat — but every flier learns from a tumble.',
    'The wild flutterer prevails. Time for a snack and a rematch.',
  ],
  start: [
    'A wild {d} flutters into the ring!',
    'Go, {a}! The meadow is watching.',
    'Wings at dawn! {a} versus {d}.',
    '{d} looks ready for a scrap. {a}, take the stage!',
  ],
};

export function formatQuip(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? '');
}
