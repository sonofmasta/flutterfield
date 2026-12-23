# Flutterfield 🦋

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

**Play online:** https://sonofmasta.github.io/flutterfield/

A cozy 3D critter-collecting game built with **Three.js** and vanilla JavaScript.

Glide over a sun-dappled meadow, track down **40 real-life species** — 15 butterflies, 10 moths, plus 15 rare catchable bees, snails and dragonflies — pick up wiggly caterpillars and raise them through chrysalis/cocoon stages, spot hidden chrysalises tucked under trees and flowers, and say hello to snail, bee and dragonfly neighbours. Fill your **100-critter collection**, release extras to make room, feed your favourites (including **Golden Nectar** gifted by honeybees and dragonflies for bonus XP), scatter **Sweet Bait** to catch skittish bugs without a duel, set one out beside you — send your dock of five into gleeful side-by-side duels, visit a friend's live meadow together as keepers with your companions, or challenge and trade with friends anywhere via **Friend Duel**, **Meadow Visits** and **Friend Trade** links — and unlock **endless higher-level dimensions** as your critters grow. Wild butterflies, moths, specials, caterpillars and hidden pupae keep regenerating, so the meadow never runs empty.

## Run it

```bash
npm install
npm run dev
```

Then open the printed local URL (defaults to `http://127.0.0.1:5173`).

```bash
npm run build     # production build in dist/
npm run preview   # serve the production build
```

The core meadow has no external assets and needs no runtime network calls: fonts are bundled, the critter models are custom-authored in Blender and baked into the JS bundle, and every wing painting, flower, tree, texture and sound is generated in code. The optional **Live Duel** and **Meadow Visits** modes are the exception — they use WebRTC with PeerJS's public signaling server so two browsers can meet and hang out or battle in real time.

### Critter models (Blender)

The 3D critters are original low-poly models built with **Blender 5.3** by `tools/blender/build_critters.py`:

- **Butterflies & moths** — sculpted thorax/abdomen/head, compound eyes, curled proboscis, six jointed legs, clubbed antennae (butterflies) or feathery bipectinate antennae (moths), soft fur collars, and gently cambered 3D wing grids. Our 25 species wing paintings are UV-mapped onto the curved wings, and bodies are tinted per species from palette-region tags.
- **Meadow friends & specials** — garden snail with a ridged parametric spiral shell and eye stalks, honeybee with fuzzy thorax, golden-banded abdomen, jointed legs and pollen baskets, plus two dragonfly colour variants with segmented abdomens and large compound eyes. Bee and dragonfly wings are Blender wing blades mapped with runtime-painted translucent venation textures. The 15 catchable special bees, snails and dragonflies re-use these sculpted meshes with species-tinted materials and a rarity aura.
- **Preview scene** — `tools/blender/flutterfield_critters.blend` opens in Blender with every generated mesh arranged and vertex-coloured.

To regenerate after editing the Blender script:

```bash
blender --background --factory-startup --python tools/blender/build_critters.py
npm run models:pack     # tools/blender/models.json -> src/models.generated.js
```

`src/models.generated.js` is auto-generated (quantised base64 geometry) and committed so the game builds without Blender. `src/models.js` decodes it synchronously with no runtime loader or network requests.

## How to play

Flutterfield asks for your **keeper name** on the title screen. If it recognises the name (ignoring capitalisation and extra spaces), it restores that keeper's saved meadow; an unfamiliar name starts a brand-new meadow without touching anyone else's save. A pre-names single save is adopted by the first name entered.

New keepers choose one of three rare starter butterflies — **Monarch**, **Eastern Tiger Swallowtail** or **Blue Morpho** — to begin with at Lv. 9. Your starter joins the dock with full energy, ready to feed, set out or duel right away.

### Endless dimensions

The meadow begins in **Dimension 1 · Golden Meadow**. As soon as any owned critter reaches **Lv. 20**, **Dimension 2** unlocks. Reach **Lv. 40** with any critter to unlock Dimension 3, then Lv. 60 for Dimension 4, and so on forever — each dimension adds another **+20** to the unlock level. There is **no level cap** (∞): critters can keep levelling forever in any dimension.

Every dimension has its own generated colour palette (sky, clouds, fog, lights, foliage, water and HUD accents) and wild critters **+20 levels** stronger than the previous one; wild levels stay fixed per dimension. **Golden Nectar is the one reward with special dimension scaling: it grows by 20% in each new dimension instead of doubling** — **+60 XP** in Dimension 1, **+72** in Dimension 2, **+86** in Dimension 3, **+104** in Dimension 4, **+124** in Dimension 5, and so on. Regular Feed Nectar (+16 XP) and duel victory XP are unchanged in every dimension. Caterpillars and hidden pupae remember the dimension where you found them and emerge at that dimension's level range. Open the **Dimension** button in the HUD to see your progress, preview locked dimensions and travel between unlocked ones; travelling respawns the meadow's wildlife at the new dimension's levels. Dimensions, unlocks and the current dimension are saved with the rest of your keeper's progress.

### Friend Duels

Open the **⚔️** button in the HUD to share a champion from your dock with anyone in the world. Pick a docked critter — a butterfly, moth, special bee, snail or dragonfly — and **Friend Duels** generates a compact **challenge link** (`#duel=…`) and short **challenge code** carrying only your keeper name and that critter's species, level, variance and seed. Send the link or code through any chat or forum; whoever opens it can enter their own keeper name, pick a fighter from their dock and duel an AI-controlled copy of your champion in the side-by-side battle theatre. A recipient already playing gets the challenge automatically after entering the meadow, or can paste a link/code under **⚔️ → Battle a Friend**. Friendly duels cost 15 energy and wins earn nectar, XP and bond; no critter is caught or calmed and no server, account or simultaneous online session is required. It works entirely from GitHub Pages, so it also supports fighting against people anywhere in the world who share their strong critters.

**Live Duels:** for a real-time battle against a friend, open **⚔️ Friend Duels → 🟢 Live Duel**. One keeper creates a 6-character room code; the friend enters the code, both pick a rested docked fighter and join. The two browsers connect directly over WebRTC (PeerJS's public server is used only for signaling). Each player chooses their own move each turn behind the scenes, the host resolves the turn with a shared deterministic roll, and both clients see the same attacks, misses, Evasion dodges, HP and result at the same time. Live duels cost 15 energy; the winner earns nectar, XP and bond, and fleeing or a dropped connection ends the match cleanly. Both players need internet access; CPU challenge links remain available for anytime battles.

### Meadow Visits (live co-op)

Open the **🌍** button in the HUD (or **🌍 Visit** in the dock header on mobile) to hang out in a friend's live meadow. **Open My Meadow** creates a 6-character room code; your friend opens the same panel, enters the code and joins. The two browsers connect directly over WebRTC (PeerJS's public signaling server is used only for signaling). You'll see each other's keeper and set-out companion moving around the meadow in real time — glide together, explore and wave hello. The guest sees the host's current dimension theme and wildlife while visiting (the guest's own dimension, rewards, critters, collection and save stay unchanged), and follows along if the host travels to another unlocked dimension. Companion changes sync live, the visitor appears on the minimap, and the visit pill at the top shows who you're with. Click the pill or open **🌍** to leave/end the visit cleanly; no critters are traded, spent or lost. Both players need internet access and the visit works from static GitHub Pages.

### Friend Trades

Open the **🔁** button in the HUD to swap critters with friends anywhere. Pick any critter in your dock — a butterfly, moth, special bee, snail or dragonfly — and **Friend Trades** generates a compact **trade link** (`#trade=…`) and short code carrying only your keeper name and that critter's species, level, variance, stats seed, XP, bond and energy. Send it to a friend; under **🔁 → Incoming Trade** they open the link, see your critter, pick one of their own docked critters to give in return and accept. They immediately receive yours and get a **return link/code** containing their critter plus a reference to yours. Send that back; when you open it, your offered critter is handed over and you receive theirs, completing the swap. Return codes are saved in the accepter's game under **📤 Returns** so they can be copied again any time until dismissed, even after closing or reloading. Trades preserve species, level, stats, XP, bond and energy, work even when a collection is at the 100-critter cap (give one, receive one), immediately unlock any dimensions a received high-level critter qualifies for, and need no server, accounts or simultaneous online session. As with duels, codes are stateless — use each offer code with one friend; your critter stays yours until you open their return code.

| Action | Control |
| --- | --- |
| Glide around the meadow | `W` `A` `S` `D` or arrow keys |
| Dash | hold `Shift` |
| Orbit / tilt the camera | click + drag (or right-drag) |
| Zoom in / out | mouse wheel |
| Jump the camera to a spot | click the **Meadow Map** |
| Approach a butterfly/moth/special bee, snail or dragonfly, or pick up a caterpillar | get close, then press `E`, click it, or click the prompt |
| Investigate a hidden chrysalis / cocoon, or greet a meadow friend | get close, then press `E` or click the prompt |
| Release an adult to free a collection slot | **Release** on its Aviary card or dock popover (click twice to confirm) |
| Open a docked critter | click its slot in the bottom dock |
| Close panels | `Esc` |
| Duel moves | click, or `1`–`4` |

### The loop

1. **Explore** — 22 wild butterflies and moths flutter, hover and perch around the meadow, 15 special bees, snails and dragonflies shimmer in flower drifts, grass and pond edges, and 5 wild caterpillars inch around flower drifts. Rarer species and specials live further out; the minimap shows adults as rarity-coloured dots, specials as diamond gems, caterpillars as lime inchworms, and friendly locals as gold hexagons (honeybees), peach spirals (snails) and teal wings (dragonflies). Removed wildlife and caught/escaped specials wander back in over time to keep the meadow stocked — fresh arrivals scale in away from you and never pop in behind a modal or duel.
2. **Hidden pupae** — three wild chrysalises or cocoons hide at a time under leafy nooks, flower drifts or trees, marked by a soft golden glint. Press `E` to investigate: the already-pupated find goes straight to the Nursery and opens in **15–25 seconds**. Removed pupae respawn elsewhere after a short delay, and the prompt calls moths' finds cocoons.
3. **Meadow friends & specials** — three garden snails, four honeybees and two dragonflies are friendly, non-collectable locals (shown on the minimap as peach snail, gold bee and teal dragonfly markers; not stored in your collection). Greet them with `E` for a tiny gift and a happy wiggle: snails share **+1 leaf & +1 Sweet Bait 🍬** (40 s cooldown), honeybees share **+1 Golden Nectar ✨** (35 s), and dragonflies bring **+1 nectar, +1 leaf & +1 Golden Nectar ✨** (30 s). The 15 **special** species (5 bees, 5 snails, 5 dragonflies, one per rarity) are catchable instead: approach them to open a wild encounter, catch them into your dock, or send them out as companions. They have no caterpillars — catch them in the wild and they respawn after a cooldown.
4. **Catch & release** — each species/rarity has a base catch chance. A failed swing lets it flutter away, and a replacement wanders in later. Before swinging, you can scatter **Sweet Bait 🍬** (start with 3; garden snails share more) to make the critter much easier to catch without winning a duel: it adds +60 percentage points and guarantees at least a **90%** catch chance (capped at 97%), so even a legendary 22% rises to 90%. Bait is spent on use and persists on the wild critter if you leave and return. Your adult collection (dock + Aviary) is capped at **100**; at 100/100 catches and duels pause on a friendly "Aviary full" notice (the wild critter stays put and calmed). **Release** unwanted adults from an Aviary card or dock popover to free a slot.
5. **Send out & duel** — instead of catching, choose **Send Out** and pick a docked critter. Duels are a 2D side-by-side theatre with four moves, stat stages, critical hits, healing, commentary and a results card. Dueling costs 15 energy; winning earns nectar, XP and calms the wild critter, adding up to **+34%** to its catch chance. Rarer species have bigger stat multipliers (Common ×1.00 → Legendary ×2.15) and rare+ critters sparkle in both 3D and 2D. Every critter has five stats: **Vigor** (HP), **Attack**, **Guard** (damage reduction), **Swift** (who moves first) and **Evasion** — a chance to slip an incoming attack outright, based on the defender's Evasion against the attacker's Swift (capped at 42%). Dragonflies and butterflies are the nimblest dodgers, while snails rely on Guard instead.
6. **Feed your dock** — nectar (5 per feed) restores 30 energy, grants 16 XP and +5 bond in every dimension, and can trigger a level-up. Critters under 15 energy can't duel until fed. **Golden Nectar ✨** is a special nectar gifted by honeybees and dragonflies: it grants **+2 bond**, and its XP **grows by 20% in each new dimension** instead of doubling — **+60 XP** in Dimension 1, **+72** in Dimension 2, **+86** in Dimension 3, **+104** in Dimension 4, **+124** in Dimension 5, and so on. It needs no regular nectar, works even at full energy, and critters have **no level cap** (∞).
7. **Caterpillar nursery** — press `E` near a caterpillar to pick it up and store it in the **Nursery**. Feed it leaves (2 leaves per meal, **3 meals** to pupate). Butterflies form a jade chrysalis; moths spin a silk cocoon. About **45 seconds** later it opens on its own into an adult of that species at a **random level** for its rarity, joining your dock (or aviary if the dock is full). Found hidden pupae arrive already pupated and are tagged **Found hidden**. At 100/100 a ready pupa waits safely ("Make room") and hatches as soon as you release someone. Leaves regrow by 1 every **8 seconds** up to 36, even while you're away. Every species has its own caterpillar recipe and host-plant note in the Field Guide.
8. **Dock of five & Aviary** — caught/raised adults fill empty dock slots, then overflow to the Aviary. Swap them freely, feed them, **Release** them, or **Set Out** one as a 3D companion that flutters beside you (releasing a companion clears it).
9. **Field Guide** — tracks seen/caught counts across all 40 species; discovering a species via its caterpillar, hidden pupa or wild special encounter reveals its adult card too.
10. **Endless dimensions** — feed, duel and raise critters to level up. Hitting Lv. 20 with any critter unlocks Dimension 2, Lv. 40 unlocks Dimension 3, and every +20 levels unlocks another. There is **no level cap** (∞) — keep levelling forever in any dimension. Each dimension recolours the whole meadow, raises wild critter levels by +20 (fixed per dimension, unchanged by your own level), and increases **Golden Nectar XP by 20%** versus the previous dimension (regular feed and duel XP do not change). Travel any time from the HUD **Dimension** button.
11. **Friend Duels** — press **⚔️** in the HUD for two modes. **Share a Challenge / Battle a Friend** swaps compact challenge links/codes so anyone can battle an AI copy of your champion anytime. **🟢 Live Duel** creates or joins a 6-character room code for a real-time WebRTC battle where both keepers control their own critters and choose a move each turn; wins earn nectar, XP and bond. Both modes cost 15 energy and work from static GitHub Pages.
12. **Friend Trades** — press **🔁** in the HUD to offer a docked critter as a trade link/code. A friend opens it under **Incoming Trade**, picks one of their own docked critters to give back, receives yours and gets a return link/code (automatically saved under **📤 Returns** so it can be re-copied later); open that to give your offered critter and receive theirs. Trades preserve level, stats, XP, bond and energy, work at the 100-critter cap, update the Field Guide, immediately unlock dimensions qualified for by a received critter's level, and need no server.
13. **Meadow Visits (co-op)** — press **🌍** in the HUD (or **🌍 Visit** in the mobile dock header). **Open My Meadow** gives you a 6-character code; a friend enters it under **Visit a friend's meadow** and joins your live meadow. You'll see each other's keeper and set-out companion moving in real time, and the guest sees the host's current dimension and wildlife while keeping their own critters, dimension and save. Click the visit pill to manage or leave; no critters or resources change hands.

Progress (collection, dock, companion, nursery, leaves, nectar, Golden Nectar, Sweet Bait, field guide, current and unlocked dimensions, stats including released/hidden finds/friends greeted, friendly duels, trades, sound, graphics mode) is saved automatically in `localStorage` under your keeper name. Reset from **? → Reset meadow progress** (click twice to confirm) erases only that keeper's save, so the next visit with that name starts fresh and can pick a new starter butterfly.

## The cast

| Rarity | Multiplier | Butterflies | Moths |
| --- | --- | --- | --- |
| Common | ×1.00 | Cabbage White, Orange Sulphur, Meadow Brown | White Ermine, Common Quaker |
| Uncommon | ×1.18 | Painted Lady, Red Admiral, Viceroy, Common Blue | Rosy Maple Moth, Garden Tiger Moth |
| Rare ✦ | ×1.42 | Monarch, Eastern Tiger Swallowtail, Blue Morpho | Luna Moth, Death's-head Hawkmoth |
| Epic ✦ | ×1.72 | Purple Emperor, Peacock Butterfly, Rajah Brooke's Birdwing | Madagascan Sunset Moth, Comet Moth |
| Legendary ✦ | ×2.15 | Kaiser-i-Hind, Queen Alexandra's Birdwing | Atlas Moth, White Witch Moth |

### Catchable specials (wild only — no caterpillars)

| Rarity | Bees | Snails | Dragonflies |
| --- | --- | --- | --- |
| Common | Buff-tailed Bumblebee | Amber Snail | Scarlet Darter |
| Uncommon | Blue-banded Bee | Grove Snail | Blue Dasher |
| Rare ✦ | Violet Carpenter Bee | Violet Globe Snail | Green Darner |
| Epic ✦ | Neon Cuckoo Bee | Opalescent Tree Snail | Roseate Skimmer |
| Legendary ✦ | Wallace's Giant Bee | Golden Emperor Snail | Golden-ringed Dragonfly |

## Performance

Built to stay responsive on integrated graphics such as a **Beelink SER5 MAX** (Ryzen 7 5800H / Radeon Vega 8):

- **Adaptive quality tiers** — starts on Balanced and watches the frame-rate. It steps down to **Performance** (no bloom, no shadows, 0.8 pixel-ratio cap, 4.5k grass blades) if it can't hold 52 fps, and climbs to **High** (1.5 pixel-ratio cap, 2048 shadow map, 14k grass, bloom) once the machine sustains ~60. Hysteresis locks prevent rapid flapping. The goal is 60 fps with a hard 30 fps floor.
- **Manual override** — **? → Graphics quality** offers Auto / High / Balanced / Performance; the choice is saved and the live tier + fps are shown.
- **Batching & culling** — each butterfly/moth is 3 draw calls: one Blender body mesh (legs, antennae, fur included) plus two curved wing meshes sharing one cached geometry and material. Friend bodies share cached Blender geometries (snail 2 meshes, bee/dragonfly 3). Each tree is merged into a single vertex-coloured mesh (26 tree draw calls instead of ~230); pond stones, lily pads and lotus blossoms are merged; grass and flowers are instanced.
- **No live backdrop blur** — backdrop-filter was removed from HUD/dock/minimap layers because it forces costly compositing over an animating WebGL canvas every frame.
- **Pause when hidden** — while any modal is open, and for the entire duel screen, the 3D meadow's render loop is paused; battle mode only renders its 2D canvas. Auto-quality sampling ignores paused time and background tabs.
- **Cheaper shadows & bloom** — Balanced updates dynamic shadows every other frame at 1024²; Performance renders directly without composer/bloom/shadows; High runs the bloom pass at half resolution. Composer tiers skip double tone mapping so the sky stays vivid instead of hazing white.
- **Debug info** — in dev, `window.__ff.world.getPerfInfo()` reports tier, fps, pixel ratio, draw calls, triangles and grass count.

Measured on the dev machine at 1200×877 (fps capped near 75 Hz by the display):

| Tier | Draw calls | Triangles/frame | Grass | Shadows | Bloom | Observed FPS |
| --- | --- | --- | --- | --- | --- | --- |
| High | ~120–190 | ~390–400k | 14,000 | 2048 | yes | ~75 |
| Balanced | ~60–175 | ~300–355k | 8,500 | 1024, every 2nd frame | yes | ~75 |
| Performance | ~45–100 | ~250–266k | 4,500 | off | off | ~75 |

Draw calls and triangles vary with how many wild critters, pupae, friends and flowers are in view. The Blender art pass raised geometry counts by roughly 60–70k triangles over the earlier procedural critters while keeping draw calls flat; the Performance tier remains the 30 fps floor on integrated GPUs.

## Project map

```
index.html            page shell + start screen
src/main.js           game flow, HUD, dock/popover, encounters, nursery, aviary, guide, minimap, help
src/scene.js          Three.js meadow, adaptive quality, batching, wild critters, hidden pupae, meadow friends, companion, camera
src/models.js          synchronous decoder for Blender-authored meshes + per-species body tinting
src/models.generated.js  auto-generated quantised mesh data (do not edit by hand)
src/art.js            procedural wing painter + caterpillar/chrysalis art (3D textures & 2D portraits)
src/battle.js         2D duel theatre: canvas stage, animations, particles, turn logic, overlays
src/duelLinks.js      Friend Duel challenge link/code encoding, decoding and HTML escaping
src/liveDuel.js       PeerJS/WebRTC live room transport for real-time Friend Duels and Meadow Visits
src/tradeLinks.js     Friend Trade offer/return encoding, decoding and keeper/critter matching
src/data.js           species, rarities, moves, caterpillar recipes, stat/damage formulas, quips
src/dimensions.js     endless dimension thresholds, level cap ∞ (no cap), Golden Nectar dimension growth, and generated colour palettes
src/state.js          save/load, 100-critter collection, release, dock, nursery, hidden finds, leaves, emergence, feeding, rewards, dimension unlocks
src/audio.js          tiny Web Audio synthesised sound effects
src/style.css         UI styling, rarity themes, animations, responsive layout
tools/blender/build_critters.py  Blender 5.3 critter mesh builder/exporter
tools/blender/flutterfield_critters.blend  editable Blender preview scene
tools/build-models.mjs  packs tools/blender/models.json into src/models.generated.js
.github/workflows/    GitHub Pages deployment
```

## License

Flutterfield's original work is source-available under the [MIT + NO CLAUDE License (MITNC-1.0)](https://github.com/the-shop/mitnc) — see [`LICENSE`](LICENSE) for the full terms. It grants MIT-style permission to copy, modify, distribute and sell the work to everyone **except Anthropic, PBC and its affiliates**, and reserves all text-and-data-mining rights against them. This is a custom source-available license, not OSI open source. Third-party dependencies keep their own licenses.

