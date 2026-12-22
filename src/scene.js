// ---------------------------------------------------------------------------
// Flutterfield — the living 3D meadow (Three.js)
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  SPECIES_BY_ID, RARITIES, calcStats, clamp, rand, randInt, mulberry32, wildLevelRange,
} from './data.js';
import { clampDimension } from './dimensions.js';
import { getWingCanvas } from './art.js';
import { getBlenderGeometry, getTaggedGeometry } from './models.js';

// ---------------------------------------------------------------------------
// Terrain maths
// ---------------------------------------------------------------------------
export const POND = { x: -19, z: -10 };
export const APPROACH_RADIUS = 5.6;
export const CATERPILLAR_RADIUS = 4.4;
export const HIDDEN_PUPA_RADIUS = 4.1;
export const FRIEND_RADIUS = 3.6;
export const BOUNDS_RADIUS = 43;
const _tmpVec = new THREE.Vector3();
const _tmpAnchor = new THREE.Vector3();

const FRIEND_LABELS = {
  snail: { name: 'Garden Snail', emoji: '🐌', sub: 'Meadow friend' },
  bee: { name: 'Honeybee', emoji: '🐝', sub: 'Pollinator' },
  dragonfly: { name: 'Dragonfly', emoji: '🐉', sub: 'Pond acrobat' },
};
const SPOT_LABELS = { plant: 'leafy plant', flower: 'flower drift', tree: 'tree' };
const SPECIAL_SPECIES = Object.values(SPECIES_BY_ID).filter((s) => s.kind === 'snail' || s.kind === 'dragonfly' || s.kind === 'bee');
const WORLD_SCALE = 1.24;

// Adaptive quality tiers. `auto` starts on balanced and climbs/drops between
// these to protect frame-rate on integrated GPUs (e.g. Beelink SER5 MAX).
const QUALITY_TIERS = {
  high: {
    pixelRatio: 1.5, bloom: true, bloomStrength: 0.42, bloomScale: 0.5,
    shadows: true, shadowSize: 2048, shadowEvery: 1, grass: 14000, sparkleEvery: 1,
  },
  balanced: {
    pixelRatio: 1.1, bloom: true, bloomStrength: 0.32, bloomScale: 0.4,
    shadows: true, shadowSize: 1024, shadowEvery: 2, grass: 8500, sparkleEvery: 2,
  },
  low: {
    pixelRatio: 0.8, bloom: false, bloomStrength: 0, bloomScale: 0.25,
    shadows: false, shadowSize: 0, shadowEvery: 0, grass: 4500, sparkleEvery: 3,
  },
};
export const QUALITY_NAMES = Object.keys(QUALITY_TIERS);

function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function hash2(ix, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z) {
  return valueNoise(x, z) * 0.55 + valueNoise(x * 2.07 + 11, z * 2.07 - 4) * 0.3 + valueNoise(x * 4.1 - 7, z * 4.1 + 3) * 0.15;
}
function pondD(x, z) {
  return Math.hypot((x - POND.x) / 8.7, (z - POND.z) / 6.4);
}
function baseHeight(x, z) {
  const r = Math.hypot(x, z);
  const und = Math.sin(x * 0.085 + 0.4) * 0.55 + Math.cos(z * 0.1 - 0.7) * 0.45 + Math.sin((x + z) * 0.15 + 0.8) * 0.24;
  const calm = smoothstep(4, 22, r);
  let h = und * (0.28 + 0.72 * calm) - 0.08;
  const outer = Math.max(0, r - 36);
  const ang = Math.atan2(z, x);
  h += (1 - Math.exp(-outer / 30)) * 6.0 * (0.6 + 0.4 * Math.sin(ang * 2.4 + 0.9));
  h += smoothstep(70, 155, r) * 4.2 * (0.6 + 0.4 * Math.sin(ang * 3.1 + 1.7));
  return h;
}
const POND_BASE = baseHeight(POND.x, POND.z);
export const WATER_Y = POND_BASE - 0.16;

export function terrainHeight(x, z) {
  let h = baseHeight(x, z);
  const d = pondD(x, z);
  const flatten = 1 - smoothstep(0.85, 1.65, d);
  h = h * (1 - flatten) + POND_BASE * flatten;
  h -= (1 - smoothstep(0.3, 1.06, d)) * 1.5;
  return h;
}
export function pondMask(x, z) {
  return 1 - smoothstep(0.62, 1.08, pondD(x, z));
}
function groundY(x, z) {
  return Math.max(terrainHeight(x, z), WATER_Y + 0.15);
}

// Maths helpers
const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));
function dampAngle(a, b, lambda, dt) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * (1 - Math.exp(-lambda * dt));
}

// ---------------------------------------------------------------------------
// 3D butterfly rig
// ---------------------------------------------------------------------------
const textureCache = new Map();
let sparkleTexture = null;

function makeSparkleTexture() {
  if (sparkleTexture) return sparkleTexture;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,250,220,.95)');
  g.addColorStop(0.5, 'rgba(255,235,170,.3)');
  g.addColorStop(1, 'rgba(255,230,160,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = 'rgba(255,255,255,.95)';
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4, r = i % 2 === 0 ? 30 : 3.2;
    const x = 32 + Math.cos(a) * r, y = 32 + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath(); ctx.fill();
  sparkleTexture = new THREE.CanvasTexture(c);
  sparkleTexture.colorSpace = THREE.SRGBColorSpace;
  return sparkleTexture;
}

function getWingTexture(speciesId, seed, maxAniso) {
  const key = `${speciesId}:${seed}`;
  if (textureCache.has(key)) return textureCache.get(key);
  const tex = new THREE.CanvasTexture(getWingCanvas(speciesId, seed));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso || 4);
  tex.needsUpdate = true;
  if (textureCache.size > 120) {
    const first = textureCache.keys().next().value;
    textureCache.delete(first);
  }
  textureCache.set(key, tex);
  return tex;
}

// Blender-authored butterfly/moth bodies and curved wing grids.
// The species wing painting wraps onto the curved wing mesh via UVs. Bodies are
// tinted per species from palette-region tags: body, fuzz, head, eye, limb, accent, antenna.
let _bfWingGeo = null;
let _bfBodyMat = null;
const _bfBodyGeoCache = new Map();
const _bfRoyalMats = new Map();

function getBfWingGeo() {
  if (!_bfWingGeo) _bfWingGeo = getBlenderGeometry('wing');
  return _bfWingGeo;
}
function getBfBodyMat() {
  if (!_bfBodyMat) {
    _bfBodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.54, metalness: 0.04 });
  }
  return _bfBodyMat;
}
function bfBodyPalette(species) {
  const p = species.art.palette;
  const dark = new THREE.Color(p.dark || '#1c140f');
  const base1 = new THREE.Color(p.base1 || p.base2 || p.accent || '#b88a56');
  const base2 = new THREE.Color(p.base2 || p.base1 || p.accent || '#8e623c');
  const light = new THREE.Color(p.light || '#fff2d6');
  const accent = new THREE.Color(p.accent || p.dark || '#33261c');
  const limb = dark.clone().lerp(new THREE.Color('#2e1e12'), 0.45).multiplyScalar(0.9);
  const eye = new THREE.Color('#0c0907');
  if (species.kind === 'moth') {
    const body = dark.clone().lerp(base2, 0.52).lerp(new THREE.Color('#5a4634'), 0.16);
    const fuzz = base1.clone().lerp(light, 0.38).lerp(base2, 0.14);
    const head = body.clone().lerp(dark, 0.25);
    const antenna = base1.clone().lerp(light, 0.40).lerp(new THREE.Color('#d9b26c'), 0.20);
    return [body, fuzz, head, eye, limb, accent, antenna];
  }
  const body = dark.clone().lerp(base2, 0.34).lerp(new THREE.Color('#4a3428'), 0.28);
  const fuzz = base2.clone().lerp(new THREE.Color('#e8cba6'), 0.42).lerp(light, 0.12);
  const head = body.clone().lerp(dark, 0.20);
  return [body, fuzz, head, eye, limb, accent, limb.clone()];
}
function getBfBodyGeo(species) {
  if (_bfBodyGeoCache.has(species.id)) return _bfBodyGeoCache.get(species.id);
  const baseName = species.kind === 'moth' ? 'body_moth' : 'body_butterfly';
  const geo = getTaggedGeometry(baseName, bfBodyPalette(species));
  _bfBodyGeoCache.set(species.id, geo);
  return geo;
}

function createButterflyRig(speciesId, seed, opts = {}) {
  const species = SPECIES_BY_ID[speciesId];
  const rarity = RARITIES[species.rarity];
  const pal = species.art.palette;
  const baseScale = WORLD_SCALE * (opts.extraScale ?? 1) * (species.art.scale ?? 1);
  const group = new THREE.Group();
  group.scale.setScalar(baseScale);

  const tex = getWingTexture(speciesId, seed, opts.maxAniso);
  const wingMat = new THREE.MeshStandardMaterial({
    map: tex, emissiveMap: tex, emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: 0.06 + rarity.sparkle * 0.105,
    alphaTest: 0.28, side: THREE.DoubleSide, roughness: 0.58, metalness: 0.0,
  });
  // Curved Blender wing grid in root-local space (already UV-mapped 1:1 to the
  // 512px species wing painting; mirrored for the left wing by leftPivot).
  const wingGeo = getBfWingGeo();

  const meshR = new THREE.Mesh(wingGeo, wingMat);
  meshR.castShadow = true;
  const rightPivot = new THREE.Group();
  rightPivot.add(meshR);

  const meshL = new THREE.Mesh(wingGeo, wingMat);
  meshL.castShadow = true;
  const leftPivot = new THREE.Group();
  leftPivot.scale.x = -1;
  leftPivot.add(meshL);
  group.add(rightPivot, leftPivot);

  // Sculpted Blender body (thorax, abdomen, head, eyes, legs, antennae, fur).
  const bodyMesh = new THREE.Mesh(getBfBodyGeo(species), getBfBodyMat());
  bodyMesh.castShadow = true;
  group.add(bodyMesh);
  let royal = null;
  if (['queen', 'kaiser'].includes(species.art.pattern)) {
    if (!_bfRoyalMats.has(species.id)) {
      _bfRoyalMats.set(species.id, new THREE.MeshStandardMaterial({ color: pal.accent, emissive: pal.accent, emissiveIntensity: 0.35, roughness: 0.4 }));
    }
    royal = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), _bfRoyalMats.get(species.id));
    royal.scale.set(0.8, 0.55, 3.2);
    royal.position.set(0, 0.075, 0.02);
    group.add(royal);
  }

  // Sparkles for rare+
  let sparkles = null;
  if (rarity.sparkle > 0) {
    const count = rarity.sparkle * 9;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.24 + rarity.sparkle * 0.035, map: makeSparkleTexture(), vertexColors: true,
      transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    });
    sparkles = new THREE.Points(geo, mat);
    sparkles.frustumCulled = false;
    group.add(sparkles);
  }

  group.rotation.order = 'YXZ';
  const rig = {
    group, rightPivot, leftPivot, sparkles, baseScale, species, seed,
    pickTargets: royal ? [meshR, meshL, bodyMesh, royal] : [meshR, meshL, bodyMesh],
    pick: opts.pick || null,
  };
  rig.pickTargets.forEach((m) => { m.userData.rig = rig; });
  setRigFlap(rig, 0.3);
  updateRigSparkles(rig, 0, 0.016);
  return rig;
}

function setRigFlap(rig, flap) {
  rig.rightPivot.rotation.z = flap;
  rig.leftPivot.rotation.z = -flap;
}

function updateRigSparkles(rig, time, dt) {
  if (!rig.sparkles) return;
  const pos = rig.sparkles.geometry.attributes.position;
  const col = rig.sparkles.geometry.attributes.color;
  const meta = rig.sparkles.userData.meta || (rig.sparkles.userData.meta = buildSparkleMeta(rig));
  for (let i = 0; i < meta.length; i += 1) {
    const m = meta[i];
    m.angle += m.speed * dt;
    const r = m.radius + Math.sin(time * 0.9 + m.phase) * 0.12;
    pos.setXYZ(i, Math.cos(m.angle) * r, m.y + Math.sin(time * m.bobSpeed + m.phase) * m.bob, Math.sin(m.angle) * r * 0.9);
    const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(time * m.twinkle + m.phase * 1.7));
    col.setXYZ(i, m.color.r * tw * 1.6, m.color.g * tw * 1.6, m.color.b * tw * 1.6);
  }
  pos.needsUpdate = true;
  col.needsUpdate = true;
}

// We generate the sparkle meta inside updateRigSparkles lazily so it stays in sync
// with the count created in createButterflyRig.
function buildSparkleMeta(rig) {
  const count = rig.sparkles.geometry.attributes.position.count;
  const rarity = RARITIES[rig.species.rarity];
  const pal = rig.species.art.palette;
  const baseCols = [new THREE.Color('#ffffff'), new THREE.Color(rarity.border), new THREE.Color(pal.glow)];
  const rnd = mulberry32((rig.seed * 7919 + 13) >>> 0);
  return Array.from({ length: count }, (_, i) => ({
    angle: rnd() * Math.PI * 2,
    radius: 0.65 + rnd() * 0.8,
    y: -0.15 + rnd() * 0.9,
    speed: (0.5 + rnd() * 1.1) * (rnd() < 0.5 ? 1 : -1),
    bob: 0.12 + rnd() * 0.25,
    bobSpeed: 0.8 + rnd() * 1.1,
    twinkle: 1.5 + rnd() * 2.4,
    phase: rnd() * Math.PI * 2,
    color: baseCols[i % baseCols.length].clone(),
  }));
}

// ---------------------------------------------------------------------------
// Wild butterfly agent
// ---------------------------------------------------------------------------
class WildAgent {
  constructor(world, wild, home, opts = {}) {
    this.world = world;
    this.wild = wild;
    this.species = SPECIES_BY_ID[wild.speciesId];
    this.home = home;
    this.rig = createButterflyRig(wild.speciesId, wild.seed, { maxAniso: world.maxAniso, pick: { kind: 'wild', id: wild.id } });
    this.group = this.rig.group;
    world.scene.add(this.group);
    // Freshly regenerated wildlife flutters in with a quick scale-up.
    this.spawnAnim = opts.fresh ? 0 : 1;
    if (opts.fresh) this.group.scale.setScalar(this.rig.baseScale * 0.4);
    const shape = this.species.art.shape;
    this.flapSpeed = shape === 'birdwing' ? 6.6 : shape === 'swallowtail' ? 7.4 : 8.2 + (wild.seed % 5) * 0.22;
    this.moveSpeed = shape === 'birdwing' ? 1.25 : shape === 'swallowtail' ? 1.45 : 1.5 + (wild.seed % 4) * 0.1;
    this.phase = rand(0, Math.PI * 2);
    this.alt = rand(1.15, 2.2);
    this.target = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = rand(0, Math.PI * 2);
    this.bank = 0;
    this.state = 'fly';
    this.timer = rand(1.5, 4);
    this.group.position.set(home.x + rand(-1, 1), groundY(home.x, home.z) + rand(1.2, 2.1), home.z + rand(-1, 1));
    this.pickFlightTarget();
    this.timer = rand(1.2, 3.2);
  }

  pickFlightTarget() {
    const c = this.home;
    const ang = rand(0, Math.PI * 2);
    const rad = Math.sqrt(Math.random()) * Math.max(2.2, c.radius * 0.95);
    let tx = clamp(c.x + Math.cos(ang) * rad, -BOUNDS_RADIUS, BOUNDS_RADIUS);
    let tz = clamp(c.z + Math.sin(ang) * rad, -BOUNDS_RADIUS, BOUNDS_RADIUS);
    if (pondD(tx, tz) < 1.15) {
      // slide away from the pond
      const dx = tx - POND.x, dz = tz - POND.z, len = Math.hypot(dx, dz) || 1;
      tx = POND.x + (dx / len) * 8.5; tz = POND.z + (dz / len) * 6.6;
    }
    this.alt = rand(1.1, 2.25);
    this.target.set(tx, 0, tz);
    this.state = 'fly';
    this.timer = rand(2.4, 5.2);
  }

  tryPerch() {
    const f = this.world.randomFlowerNear(this.home.x, this.home.z, 5.0, this.home.radius + 1.5);
    if (!f) { this.pickFlightTarget(); return; }
    this.perchFlower = f;
    this.target.set(f.x, f.y, f.z);
    this.state = 'toPerch';
    this.timer = 9;
  }

  get isCalmed() { return this.wild.calmed; }

  update(dt, time) {
    const pos = this.group.position;
    const target = this.target;
    if (this.spawnAnim < 1) {
      this.spawnAnim = Math.min(1, this.spawnAnim + dt * 2.1);
      const p = this.spawnAnim;
      this.group.scale.setScalar(this.rig.baseScale * (0.4 + 0.6 * (1 - (1 - p) * (1 - p))));
    }

    if (this.state === 'perch') {
      this.timer -= dt;
      pos.y = damp(pos.y, target.y + Math.sin(time * 2.0 + this.phase) * 0.012, 3, dt);
      this.vel.multiplyScalar(Math.max(0, 1 - dt * 6));
      if (this.timer <= 0) this.pickFlightTarget();
    } else {
      const dx = target.x - pos.x, dz = target.z - pos.z;
      const dh = Math.hypot(dx, dz);
      if (this.state === 'fly' && dh < 0.35) this.pickFlightTarget();
      if (this.state === 'toPerch' && dh < 0.14) {
        this.state = 'perch';
        this.timer = rand(2.3, 5.4);
        this.vel.set(0, 0, 0);
      }
      if (this.state === 'toPerch') {
        this.timer -= dt;
        if (this.timer <= 0) this.pickFlightTarget();
      }
      let desiredY;
      if (this.state === 'toPerch') {
        desiredY = target.y;
      } else {
        desiredY = groundY(pos.x, pos.z) + this.alt + Math.sin(time * 1.6 + this.phase) * 0.16;
      }
      const sp = this.moveSpeed * (this.state === 'toPerch' ? 0.82 : 1);
      const dvx = dh > 0.05 ? (dx / dh) * sp : 0;
      const dvz = dh > 0.05 ? (dz / dh) * sp : 0;
      const accel = 2.4;
      this.vel.x = damp(this.vel.x, dvx, accel, dt);
      this.vel.z = damp(this.vel.z, dvz, accel, dt);
      this.vel.y = damp(this.vel.y, (desiredY - pos.y) * 2.8, 3.2, dt);
      pos.x += this.vel.x * dt;
      pos.y += this.vel.y * dt;
      pos.z += this.vel.z * dt;
      const speed = Math.hypot(this.vel.x, this.vel.z);
      let bankTarget = 0;
      if (speed > 0.06) {
        const yawT = Math.atan2(this.vel.x, this.vel.z);
        const prev = this.yaw;
        this.yaw = dampAngle(this.yaw, yawT, 4.2, dt);
        const turn = ((this.yaw - prev + Math.PI) % (Math.PI * 2)) - Math.PI;
        bankTarget = clamp((-turn / Math.max(dt, 0.001)) * 0.16, -0.32, 0.32);
      }
      this.bank = damp(this.bank, bankTarget, 5, dt);
      this.group.rotation.y = this.yaw;
      this.group.rotation.x = damp(this.group.rotation.x, clamp(-this.vel.y * 0.22, -0.22, 0.22), 5, dt);
      this.group.rotation.z = this.bank + Math.sin(time * 1.9 + this.phase) * 0.045;
    }

    // Flap behaviour
    let flap;
    if (this.state === 'perch') {
      flap = 0.98 + Math.sin(time * 2.15 + this.phase) * 0.32;
      this.bank = damp(this.bank, 0, 5, dt);
      this.group.rotation.x = damp(this.group.rotation.x, 0, 5, dt);
      this.group.rotation.z = this.bank + Math.sin(time * 1.9 + this.phase) * 0.02;
    } else {
      const shape = this.species.art.shape;
      const gliding = shape !== 'classic' && Math.sin(time * 0.55 + this.phase * 2.1) > 0.8;
      if (gliding) flap = 0.48 + Math.sin(time * 1.7 + this.phase) * 0.08;
      else flap = 0.24 + Math.sin(time * this.flapSpeed + this.phase) * 0.82;
    }
    setRigFlap(this.rig, flap);
    if (this.world.doSparkles) updateRigSparkles(this.rig, time, dt * (this.world.quality?.sparkleEvery || 1));
  }

  dispose() {
    this.world.scene.remove(this.group);
    this.rig.sparkles?.geometry.dispose();
    this.rig.sparkles?.material.dispose();
  }
}

// ---------------------------------------------------------------------------
// Companion (a caught critter set out in the meadow)
// ---------------------------------------------------------------------------
class CompanionAgent {
  constructor(world, bf) {
    this.world = world;
    this.bf = bf;
    const sp = SPECIES_BY_ID[bf.speciesId];
    this.special = sp.kind === 'snail' || sp.kind === 'dragonfly' || sp.kind === 'bee';
    this.isSnail = this.special && sp.kind === 'snail';
    this.isBee = this.special && sp.kind === 'bee';
    this.ownMats = [];
    if (this.special) {
      const rig = createSpecialRig(bf.speciesId, {
        maxAniso: world.maxAniso,
        scale: this.isSnail ? 1.5 : this.isBee ? 1.75 : 1.6,
        variant: bf.seed % 2,
      });
      const pick = { pick: { kind: 'companion', id: bf.id } };
      rig.pickTargets.forEach((m) => { m.userData.rig = pick; });
      this.rig = { ...rig, pick: pick.pick };
      this.group = rig.group;
      this.group.scale.setScalar(rig.baseScale * 1.04);
      this.ownMats = rig.mats;
    } else {
      this.rig = createButterflyRig(bf.speciesId, bf.seed, { maxAniso: world.maxAniso, extraScale: 1.04, pick: { kind: 'companion', id: bf.id } });
      this.group = this.rig.group;
    }
    world.scene.add(this.group);
    this.phase = rand(0, Math.PI * 2);
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this._target = new THREE.Vector3();
    this.placeNearFocus(true);
  }

  placeNearFocus(instant = false) {
    const w = this.world;
    const fwdX = -Math.sin(w.yaw), fwdZ = -Math.cos(w.yaw);
    const rightX = Math.cos(w.yaw), rightZ = -Math.sin(w.yaw);
    const tx = w.focus.x + fwdX * 2.1 - rightX * 2.4;
    const tz = w.focus.z + fwdZ * 2.1 - rightZ * 2.4;
    const ty = this.isSnail
      ? groundY(tx, tz) + 0.05
      : this.isBee ? Math.max(terrainHeight(tx, tz), WATER_Y) + 1.05 : groundY(tx, tz) + 2.1;
    if (instant) {
      this.group.position.set(tx, ty, tz);
      this.vel.set(0, 0, 0);
    }
  }

  update(dt, time) {
    const w = this.world;
    const pos = this.group.position;
    const fwdX = -Math.sin(w.yaw), fwdZ = -Math.cos(w.yaw);
    const rightX = Math.cos(w.yaw), rightZ = -Math.sin(w.yaw);
    const tx = w.focus.x + fwdX * 2.2 - rightX * 2.5;
    const tz = w.focus.z + fwdZ * 2.2 - rightZ * 2.5;
    const ty = this.isSnail
      ? groundY(tx, tz) + 0.05 + Math.sin(time * 2.3 + this.phase) * 0.012
      : this.isBee
        ? Math.max(terrainHeight(tx, tz), WATER_Y) + 1.08 + Math.sin(time * 2.6 + this.phase) * 0.18
        : groundY(tx, tz) + 2.15 + Math.sin(time * 1.8 + this.phase) * 0.24;
    const k = 5.2, d = 4.2;
    this.vel.x += ((tx - pos.x) * k - this.vel.x * d) * dt;
    this.vel.y += ((ty - pos.y) * k - this.vel.y * d) * dt;
    this.vel.z += ((tz - pos.z) * k - this.vel.z * d) * dt;
    pos.x += this.vel.x * dt; pos.y += this.vel.y * dt; pos.z += this.vel.z * dt;
    if (Math.abs(tx - pos.x) + Math.abs(ty - pos.y) + Math.abs(tz - pos.z) > 30) this.placeNearFocus(true);
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (hSpeed > 0.12) this.yaw = dampAngle(this.yaw, Math.atan2(this.vel.x, this.vel.z), 5, dt);
    this.group.rotation.y = this.yaw;
    this.group.rotation.x = damp(this.group.rotation.x || 0, this.isSnail ? 0 : clamp(-this.vel.y * 0.18, -0.25, 0.25), 5, dt);
    if (this.isSnail) {
      this.group.rotation.z = Math.sin(time * 2.1 + this.phase) * 0.03;
    } else {
      this.group.rotation.z = 0;
      const glide = Math.sin(time * 0.5 + this.phase) > 0.84;
      const flap = this.isBee
        ? 0.24 + Math.sin(time * 56 + this.phase) * 0.66
        : this.special
          ? 0.12 + Math.sin(time * 24 + this.phase) * 0.34
          : (glide ? 0.46 + Math.sin(time * 1.8 + this.phase) * 0.07 : 0.26 + Math.sin(time * 6.6 + this.phase) * 0.8);
      setRigFlap(this.rig, flap);
    }
    if (this.world.doSparkles) updateRigSparkles(this.rig, time, dt * (this.world.quality?.sparkleEvery || 1));
  }

  dispose() {
    this.world.scene.remove(this.group);
    this.rig.sparkles?.geometry.dispose();
    this.rig.sparkles?.material.dispose();
    for (const m of this.ownMats || []) m.dispose?.();
  }
}

// ---------------------------------------------------------------------------
// Remote visitor — a friend's keeper + companion while visiting the meadow
// ---------------------------------------------------------------------------
class RemoteFriendAgent {
  constructor(world) {
    this.world = world;
    this.name = '';
    this.phase = rand(0, Math.PI * 2);
    this.target = { x: 0, z: 0, yaw: 0 };
    this.x = 0; this.z = 0; this.yaw = 0;
    this.placed = false;
    this.compRig = null;
    this.compKey = '';
    this.compOwnMats = [];
    this.ownMats = [];
    this.group = new THREE.Group();
    this.group.rotation.order = 'YXZ';

    const mat = (params) => {
      const m = new THREE.MeshStandardMaterial(params);
      this.ownMats.push(m);
      return m;
    };
    const cloak = new THREE.Mesh(
      new THREE.ConeGeometry(0.46, 1.18, 14),
      mat({ color: '#2e5b44', emissive: '#173a2a', emissiveIntensity: 0.32, roughness: 0.72 }),
    );
    cloak.position.y = 0.68;
    cloak.castShadow = true;
    this.group.add(cloak);

    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(0.39, 0.035, 6, 24),
      mat({ color: '#f4c35a', emissive: '#b97916', emissiveIntensity: 0.3, roughness: 0.38, metalness: 0.35 }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = 0.12;
    this.group.add(trim);

    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.23, 16, 12),
      mat({ color: '#ffe1bc', emissive: '#e6b27a', emissiveIntensity: 0.12, roughness: 0.68 }),
    );
    head.position.y = 1.41;
    head.castShadow = true;
    this.group.add(head);

    const eyeMat = mat({ color: '#26332a', emissive: '#101810', emissiveIntensity: 0.08, roughness: 0.35 });
    for (const sx of [-0.075, 0.075]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 6), eyeMat);
      eye.position.set(sx, 1.44, 0.21);
      this.group.add(eye);
    }

    const brim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.06, 18),
      mat({ color: '#f4c35a', emissive: '#c88a22', emissiveIntensity: 0.22, roughness: 0.58 }),
    );
    brim.position.y = 1.61;
    this.group.add(brim);
    const crown = new THREE.Mesh(
      new THREE.ConeGeometry(0.27, 0.34, 12),
      mat({ color: '#f4c35a', emissive: '#c88a22', emissiveIntensity: 0.22, roughness: 0.58 }),
    );
    crown.position.y = 1.79;
    crown.castShadow = true;
    this.group.add(crown);

    const lanternMat = mat({ color: '#fff0b8', emissive: '#ffc94f', emissiveIntensity: 1.35, roughness: 0.3 });
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 8), lanternMat);
    lantern.position.set(0.46, 0.96, 0.12);
    this.group.add(lantern);
    this.lanternMat = lanternMat;
    this.lanternLight = new THREE.PointLight('#ffd37a', 1.35, 6, 2);
    this.lanternLight.position.set(0.46, 1.02, 0.16);
    this.group.add(this.lanternLight);

    const haloMat = new THREE.MeshBasicMaterial({
      color: '#ffe39a', transparent: true, opacity: 0.62, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.ownMats.push(haloMat);
    this.halo = new THREE.Mesh(new THREE.RingGeometry(0.66, 0.86, 36), haloMat);
    this.halo.rotation.x = -Math.PI / 2;
    this.halo.position.y = 0.055;
    this.group.add(this.halo);

    this.nameCanvas = document.createElement('canvas');
    this.nameCanvas.width = 512;
    this.nameCanvas.height = 128;
    this.nameTex = new THREE.CanvasTexture(this.nameCanvas);
    this.nameTex.colorSpace = THREE.SRGBColorSpace;
    this.nameMat = new THREE.SpriteMaterial({
      map: this.nameTex, transparent: true, depthWrite: false, depthTest: false, fog: false,
    });
    this.nameSprite = new THREE.Sprite(this.nameMat);
    this.nameSprite.scale.set(3.3, 0.83, 1);
    this.nameSprite.position.set(0, 2.34, 0);
    this.nameSprite.renderOrder = 12;
    this.group.add(this.nameSprite);

    world.scene.add(this.group);
    this._drawName('A friend');
  }

  _drawName(name) {
    const ctx = this.nameCanvas.getContext('2d');
    const w = this.nameCanvas.width, h = this.nameCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.font = '700 46px "Outfit Variable", Outfit, "Trebuchet MS", sans-serif';
    const maxText = 410;
    const measured = ctx.measureText(name).width;
    if (measured > maxText) ctx.font = `700 ${Math.max(26, Math.floor(46 * maxText / measured))}px "Outfit Variable", Outfit, "Trebuchet MS", sans-serif`;
    const tw = Math.min(maxText, ctx.measureText(name).width);
    const pw = Math.min(486, tw + 88), ph = 90;
    const x = (w - pw) / 2, y = (h - ph) / 2;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, pw, ph, 45);
    else ctx.rect(x, y, pw, ph);
    ctx.fillStyle = 'rgba(29, 50, 37, 0.9)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(255, 236, 188, 0.9)';
    ctx.stroke();
    ctx.fillStyle = '#fff7e6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, w / 2, h / 2 + 2);
    this.nameTex.needsUpdate = true;
  }

  _disposeCompanion() {
    if (this.compRig) {
      this.world.scene.remove(this.compRig.group);
      this.compRig.sparkles?.geometry.dispose();
      this.compRig.sparkles?.material.dispose();
      for (const m of this.compOwnMats) m.dispose?.();
      this.compRig = null;
      this.compOwnMats = [];
    }
  }

  _setCompanion(comp) {
    this._disposeCompanion();
    if (!comp) return;
    const sp = SPECIES_BY_ID[comp.speciesId];
    if (!sp) return;
    const special = sp.kind === 'snail' || sp.kind === 'dragonfly' || sp.kind === 'bee';
    if (special) {
      const rig = createSpecialRig(sp.id, {
        maxAniso: this.world.maxAniso,
        scale: sp.kind === 'snail' ? 1.5 : sp.kind === 'bee' ? 1.75 : 1.6,
        variant: Math.abs(Math.round(comp.seed)) % 2,
      });
      this.compRig = rig;
      this.compOwnMats = rig.mats || [];
    } else {
      this.compRig = createButterflyRig(sp.id, comp.seed, { maxAniso: this.world.maxAniso, extraScale: 1.04 });
      this.compOwnMats = [];
    }
    this.compKind = sp.kind;
    this.compSpecial = special;
    this.compPhase = rand(0, Math.PI * 2);
    this.compRig.group.position.set(this.x + 1.5, groundY(this.x + 1.5, this.z) + (special ? 0.05 : 2.0), this.z + 0.8);
    this.world.scene.add(this.compRig.group);
  }

  setInfo(info) {
    const x = clamp(Number(info.x) || 0, -BOUNDS_RADIUS, BOUNDS_RADIUS);
    const z = clamp(Number(info.z) || 0, -BOUNDS_RADIUS, BOUNDS_RADIUS);
    const yaw = Number.isFinite(Number(info.yaw)) ? Number(info.yaw) : 0;
    this.target.x = x; this.target.z = z; this.target.yaw = yaw;
    if (!this.placed) {
      this.placed = true;
      this.x = x; this.z = z; this.yaw = yaw;
    }
    const name = String(info.name || 'A friend').slice(0, 24);
    if (name !== this.name) {
      this.name = name;
      this._drawName(name);
    }
    const raw = info.companion;
    const comp = raw && SPECIES_BY_ID[raw.speciesId]
      ? { speciesId: raw.speciesId, seed: Math.max(1, Math.round(Number(raw.seed) || 1)) }
      : null;
    const key = comp ? `${comp.speciesId}:${comp.seed}` : '';
    if (key !== this.compKey) {
      this.compKey = key;
      this._setCompanion(comp);
    }
  }

  update(dt, time) {
    this.x = damp(this.x, this.target.x, 7, dt);
    this.z = damp(this.z, this.target.z, 7, dt);
    const dxT = this.target.x - this.x, dzT = this.target.z - this.z;
    const yawTarget = Math.hypot(dxT, dzT) > 0.05 ? Math.atan2(dxT, dzT) : this.target.yaw;
    this.yaw = dampAngle(this.yaw, yawTarget, 7, dt);
    const gy = terrainHeight(this.x, this.z);
    this.group.position.set(this.x, gy + 0.02 + Math.sin(time * 1.7 + this.phase) * 0.025, this.z);
    this.group.rotation.y = this.yaw;
    this.group.rotation.z = Math.sin(time * 1.25 + this.phase) * 0.016;
    this.halo.scale.setScalar(1 + Math.sin(time * 2.1 + this.phase) * 0.06);
    this.halo.rotation.z = time * 0.35;
    this.lanternMat.emissiveIntensity = 1.25 + Math.sin(time * 3.1 + this.phase) * 0.25;
    this.lanternLight.intensity = 1.25 + Math.sin(time * 3.1 + this.phase) * 0.25;

    if (!this.compRig) return;
    const cg = this.compRig.group;
    const ca = time * 0.36 + this.compPhase;
    const tx = this.x + Math.cos(ca) * 1.55;
    const tz = this.z + Math.sin(ca) * 1.25;
    const kind = this.compKind;
    let ty;
    if (kind === 'snail') ty = groundY(tx, tz) + 0.05;
    else if (kind === 'bee') ty = Math.max(terrainHeight(tx, tz), WATER_Y) + 1.12 + Math.sin(time * 2.5 + this.compPhase) * 0.14;
    else if (kind === 'dragonfly') ty = Math.max(WATER_Y + 1.0, terrainHeight(tx, tz) + 1.25) + Math.sin(time * 2.1 + this.compPhase) * 0.2;
    else ty = groundY(tx, tz) + 1.98 + Math.sin(time * 1.9 + this.compPhase) * 0.22;
    const oldX = cg.position.x, oldZ = cg.position.z;
    cg.position.x = damp(oldX, tx, 4.2, dt);
    cg.position.z = damp(oldZ, tz, 4.2, dt);
    cg.position.y = damp(cg.position.y, ty, 4.2, dt);
    const vx = cg.position.x - oldX, vz = cg.position.z - oldZ;
    if (Math.hypot(vx, vz) > 0.001) cg.rotation.y = dampAngle(cg.rotation.y, Math.atan2(vx, vz), 6, dt);
    if (kind === 'snail') {
      cg.rotation.z = Math.sin(time * 2.1 + this.compPhase) * 0.03;
    } else if (kind !== 'snail' && this.compRig.rightPivot) {
      const glide = Math.sin(time * 0.55 + this.compPhase) > 0.82;
      const flap = kind === 'bee'
        ? 0.22 + Math.sin(time * 56 + this.compPhase) * 0.68
        : kind === 'dragonfly'
          ? 0.12 + Math.sin(time * 24 + this.compPhase) * 0.34
          : (glide ? 0.46 : 0.26 + Math.sin(time * 6.6 + this.compPhase) * 0.8);
      setRigFlap(this.compRig, flap);
    }
    if (this.world.doSparkles) updateRigSparkles(this.compRig, time, dt * (this.world.quality?.sparkleEvery || 1));
  }

  dispose() {
    this._disposeCompanion();
    this.world.scene.remove(this.group);
    this.nameTex?.dispose();
    this.nameMat?.dispose();
    for (const m of this.ownMats) m.dispose?.();
  }
}

// ---------------------------------------------------------------------------
// Wild caterpillars — tiny crawlers you can pick up and raise in the nursery
// ---------------------------------------------------------------------------
const _catGeoCache = new Map();
let _catMaterial = null;
let _catPerchGeo = null;
let _catPerchMat = null;

// A little leafy stalk that lifts wild caterpillars above the flower stems so
// they're easy to spot (and look like they're munching on their host plant).
function getCaterpillarPerchGeo() {
  if (_catPerchGeo) return _catPerchGeo;
  const parts = [];
  const stem = new THREE.CylinderGeometry(0.022, 0.034, 0.36, 5, 1);
  stem.translate(0, -0.15, 0);
  parts.push(colorize(stem, '#4f8a48'));
  const leaves = [
    [0.3, 0.035, 0.52, 0.4, 0.04, 0.02, 0.02, '#6aa957'],
    [0.25, 0.035, 0.46, -0.95, -0.16, 0.025, -0.04, '#7cbb64'],
    [0.2, 0.03, 0.38, 2.2, 0.1, 0.03, -0.22, '#5f9e50'],
    [0.17, 0.028, 0.32, -2.1, -0.06, 0.035, 0.2, '#78b760'],
  ];
  for (const [sx, sy, sz, ry, tx, ty, tz, col] of leaves) {
    const g = new THREE.SphereGeometry(1, 6, 3);
    g.scale(sx, sy, sz);
    g.rotateY(ry);
    g.translate(tx, ty, tz);
    parts.push(colorize(g, col));
  }
  _catPerchGeo = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return _catPerchGeo;
}

function getCaterpillarGeometry(species) {
  if (_catGeoCache.has(species.id)) return _catGeoCache.get(species.id);
  const c = species.caterpillar;
  const parts = [];
  const N = 7;
  const altStyle = c.style === 'banded' || c.style === 'fuzzy' || c.style === 'spotted';
  for (let i = 0; i < N; i += 1) {
    const u = i / (N - 1);
    const z = -0.4 + u * 0.74;
    const y = 0.15 + Math.sin(u * Math.PI) * 0.105;
    const r = 0.068 + u * 0.03;
    let col = c.body;
    if (altStyle) col = i % 2 === 0 ? c.body : c.band;
    else if (i % 3 === 1) col = c.band;
    const g = new THREE.SphereGeometry(1, 8, 6);
    g.scale(r * 1.05, r * 0.9, r * 1.18);
    g.translate(0, y, z);
    parts.push(colorize(g, col));
  }
  // head
  const head = new THREE.SphereGeometry(1, 9, 7);
  head.scale(0.108, 0.1, 0.115);
  head.translate(0, 0.175, 0.415);
  parts.push(colorize(head, c.band));
  // tiny eye dots
  for (const sx of [-1, 1]) {
    const eye = new THREE.SphereGeometry(0.022, 6, 5);
    eye.translate(sx * 0.07, 0.2, 0.49);
    parts.push(colorize(eye, '#fff9ea'));
  }
  // horn for horned caterpillars
  if (c.style === 'horned') {
    const horn = new THREE.ConeGeometry(0.035, 0.19, 5);
    horn.rotateX(-0.85);
    horn.translate(0, 0.31, -0.53);
    parts.push(colorize(horn, c.accent));
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  _catGeoCache.set(species.id, merged);
  return merged;
}

class WildCaterpillarAgent {
  constructor(world, critter, home) {
    this.world = world;
    this.critter = critter;
    this.species = SPECIES_BY_ID[critter.speciesId];
    this.home = home;
    if (!_catMaterial) _catMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (!_catPerchMat) _catPerchMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.mesh = new THREE.Mesh(getCaterpillarGeometry(this.species), _catMaterial);
    this.perch = new THREE.Mesh(getCaterpillarPerchGeo(), _catPerchMat);
    this.group = new THREE.Group();
    this.group.add(this.perch, this.mesh);
    this.group.scale.setScalar(1.36);
    world.scene.add(this.group);
    // The leafy stalk stays put; the caterpillar inches around the leaves on top.
    let px = home.x + rand(-0.7, 0.7), pz = home.z + rand(-0.7, 0.7);
    if (pondD(px, pz) < 1.15) { px = home.x; pz = home.z; }
    this.group.position.set(px, terrainHeight(px, pz) + 0.45, pz);
    this.group.rotation.y = rand(0, Math.PI * 2);
    this.orbit = rand(0, Math.PI * 2);
    this.dir = Math.random() < 0.5 ? 1 : -1;
    this.orbitSpeed = rand(0.55, 0.85);
    this.orbitR = rand(0.17, 0.24);
    this.phase = rand(0, Math.PI * 2);
    this.yaw = rand(0, Math.PI * 2);
    this.pickRig = { pick: { kind: 'caterpillar', id: critter.id } };
    this.mesh.userData.rig = this.pickRig;
    this.pickTargets = [this.mesh];
    this.mesh.position.set(Math.cos(this.orbit) * this.orbitR, 0, Math.sin(this.orbit) * this.orbitR);
  }

  update(dt, time) {
    const m = this.mesh;
    this.orbit += this.dir * this.orbitSpeed * (0.75 + 0.3 * Math.sin(time * 0.8 + this.phase)) * dt;
    const nx = Math.cos(this.orbit) * this.orbitR;
    const nz = Math.sin(this.orbit) * this.orbitR * 1.15;
    const dx = nx - m.position.x, dz = nz - m.position.z;
    if (Math.abs(dx) + Math.abs(dz) > 0.0004) this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), 3.6, dt);
    m.position.x = nx; m.position.z = nz;
    m.position.y = Math.abs(Math.sin(time * 4.2 + this.phase)) * 0.018;
    m.rotation.y = this.yaw;
    m.rotation.z = Math.sin(time * 5.6 + this.phase) * 0.06;
  }

  dispose() {
    this.world.scene.remove(this.group);
  }
}

// ---------------------------------------------------------------------------
// Hidden chrysalises & cocoons, leafy nooks, and friendly meadow locals
// ---------------------------------------------------------------------------
function pushColoredNI(parts, g, col) {
  const ni = g.index ? g.toNonIndexed() : g;
  if (ni !== g) g.dispose();
  parts.push(colorize(ni, col));
}
function mergeAndDispose(parts) {
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

// Leafy rosette nooks: chrysalises can hide beneath them.
const _nookGeos = [];
let _nookMat = null;
function getNookGeometry(variant = 0) {
  if (_nookGeos[variant]) return _nookGeos[variant];
  const rnd = mulberry32(9311 + variant * 577);
  const cols = variant ? ['#5d9c52', '#6fae5b', '#4a8748'] : ['#4f8c4a', '#5d9c52', '#68a857'];
  const parts = [];
  for (let i = 0; i < 9; i += 1) {
    const g = new THREE.SphereGeometry(0.5, 5, 3);
    const len = 0.84 + rnd() * 0.5;
    g.scale(0.42, 0.055, len);
    g.translate(0, 0, len * 0.45);
    g.rotateX(0.28 + rnd() * 0.34);
    g.rotateY((i / 9) * Math.PI * 2 + rnd() * 0.4);
    g.translate((rnd() - 0.5) * 0.24, 0.04 + rnd() * 0.05, (rnd() - 0.5) * 0.24);
    pushColoredNI(parts, g, cols[i % cols.length]);
  }
  const knot = new THREE.SphereGeometry(0.16, 6, 4);
  knot.scale(1, 0.5, 1); knot.translate(0, 0.08, 0);
  pushColoredNI(parts, knot, '#3f763f');
  _nookGeos[variant] = mergeAndDispose(parts);
  return _nookGeos[variant];
}
function getNookMat() {
  if (!_nookMat) _nookMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  return _nookMat;
}

// 3D chrysalis (jade teardrop) or cocoon (silken oval) hanging from a twig.
const _pupaGeoCache = new Map();
let _pupaMat = null;
function getPupaGeometry(species) {
  if (_pupaGeoCache.has(species.id)) return _pupaGeoCache.get(species.id);
  const pal = species.art.palette;
  const parts = [];
  const add = (g, col) => pushColoredNI(parts, g, col);
  // twig + silk thread + a little hood leaf
  const thread = new THREE.CylinderGeometry(0.011, 0.011, 0.15, 5);
  thread.translate(0, 0.43, 0); add(thread, '#efe4c9');
  const twig = new THREE.CylinderGeometry(0.024, 0.032, 0.36, 5);
  twig.rotateZ(Math.PI / 2); twig.rotateY(0.38); twig.translate(0.08, 0.51, 0); add(twig, '#7a5a3d');
  const hood = new THREE.SphereGeometry(1, 6, 3);
  hood.scale(0.21, 0.03, 0.33); hood.rotateZ(0.55); hood.translate(-0.15, 0.5, 0); add(hood, '#5f9e55');

  if (species.kind === 'butterfly') {
    const jade = new THREE.Color(pal.base2).lerp(new THREE.Color('#8fd6a0'), 0.58);
    const cA = `#${jade.getHexString()}`;
    const cL = `#${jade.clone().lerp(new THREE.Color('#ffffff'), 0.38).getHexString()}`;
    const cD = `#${jade.clone().lerp(new THREE.Color('#113a2b'), 0.42).getHexString()}`;
    const pts = [
      new THREE.Vector2(0.012, 0.36), new THREE.Vector2(0.12, 0.3), new THREE.Vector2(0.205, 0.12),
      new THREE.Vector2(0.212, -0.06), new THREE.Vector2(0.16, -0.22), new THREE.Vector2(0.075, -0.35), new THREE.Vector2(0.012, -0.4),
    ];
    const body = new THREE.LatheGeometry(pts, 8);
    body.scale(1, 1, 0.88); add(body, cA);
    // glossy chitin ridges
    const ridge1 = new THREE.TorusGeometry(0.197, 0.02, 5, 10);
    ridge1.rotateX(Math.PI / 2); ridge1.translate(0, 0.07, 0); add(ridge1, cL);
    const ridge2 = new THREE.TorusGeometry(0.158, 0.016, 5, 10);
    ridge2.rotateX(Math.PI / 2); ridge2.translate(0, -0.13, 0); add(ridge2, cD);
    // golden crown dots on the front
    for (const [dx, dy, dz, r] of [[-0.06, 0.2, 0.17, 0.036], [0.065, 0.15, 0.18, 0.04], [0, 0.06, 0.19, 0.043], [0.045, -0.06, 0.185, 0.031], [-0.04, -0.18, 0.16, 0.027]]) {
      const d = new THREE.SphereGeometry(r, 6, 5); d.translate(dx, dy, dz); add(d, '#f5d27a');
    }
    const cap = new THREE.SphereGeometry(0.072, 6, 5); cap.translate(0, 0.35, 0); add(cap, cL);
  } else {
    const silk = new THREE.Color(pal.light).lerp(new THREE.Color('#ead7b0'), 0.58);
    const cS = `#${silk.getHexString()}`;
    const cD = `#${silk.clone().lerp(new THREE.Color('#6f5a3c'), 0.36).getHexString()}`;
    const cL = `#${silk.clone().lerp(new THREE.Color('#ffffff'), 0.42).getHexString()}`;
    const wrap = new THREE.SphereGeometry(1, 6, 3);
    wrap.scale(0.27, 0.37, 0.045); wrap.rotateZ(-0.5); wrap.translate(-0.07, -0.01, -0.17); add(wrap, pal.base2);
    const body = new THREE.SphereGeometry(1, 9, 7);
    body.scale(0.215, 0.34, 0.195); body.translate(0, -0.02, 0); add(body, cS);
    const band = new THREE.TorusGeometry(0.203, 0.036, 5, 12);
    band.rotateX(Math.PI / 2); band.scale(1, 1, 0.92); band.translate(0, 0.05, 0); add(band, pal.accent);
    const w1 = new THREE.TorusGeometry(0.208, 0.012, 4, 12); w1.rotateX(Math.PI / 2); w1.translate(0, 0.2, 0); add(w1, cL);
    const w2 = new THREE.TorusGeometry(0.204, 0.012, 4, 12); w2.rotateX(Math.PI / 2); w2.translate(0, -0.15, 0); add(w2, cD);
    for (const [dx, dy, dz, r] of [[-0.08, 0.18, 0.14, 0.03], [0.09, 0.02, 0.17, 0.034], [0.02, -0.2, 0.16, 0.028], [-0.11, -0.08, 0.13, 0.026]]) {
      const d = new THREE.SphereGeometry(r, 6, 5); d.translate(dx, dy, dz); add(d, '#f4d27a');
    }
  }
  const merged = mergeAndDispose(parts);
  _pupaGeoCache.set(species.id, merged);
  return merged;
}

class HiddenPupaAgent {
  constructor(world, pupa, spot) {
    this.world = world;
    this.pupa = pupa;
    this.spot = spot;
    this.species = SPECIES_BY_ID[pupa.speciesId];
    this.rarity = RARITIES[pupa.rarity];
    if (!_pupaMat) _pupaMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05 });
    this.group = new THREE.Group();
    this.mesh = new THREE.Mesh(getPupaGeometry(this.species), _pupaMat);
    this.group.add(this.mesh);
    // a soft glint peeking out from the hiding place
    this.sparkMat = new THREE.SpriteMaterial({
      map: makeSparkleTexture(), color: new THREE.Color(this.rarity.sparkle > 0 ? this.rarity.border : '#ffe7a0'),
      transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.spark = new THREE.Sprite(this.sparkMat);
    this.spark.position.set(0.3, 0.18, 0.28);
    this.spark.scale.setScalar(0.4);
    this.group.add(this.spark);
    this.group.position.set(spot.x, spot.y, spot.z);
    this.group.rotation.y = spot.rot ?? rand(0, Math.PI * 2);
    this.group.scale.setScalar(spot.type === 'tree' ? 1.15 : 1.05);
    world.scene.add(this.group);
    this.phase = rand(0, Math.PI * 2);
    this.pickRig = { pick: { kind: 'pupa', id: pupa.id } };
    this.mesh.userData.rig = this.pickRig;
    this.pickTargets = [this.mesh];
  }

  update(dt, time) {
    this.group.rotation.z = Math.sin(time * 1.5 + this.phase) * 0.055;
    const tw = 0.5 + 0.5 * Math.sin(time * 3.1 + this.phase);
    this.sparkMat.opacity = 0.22 + tw * 0.68;
    this.spark.scale.setScalar(0.28 + tw * 0.28);
    this.spark.position.y = 0.16 + Math.sin(time * 1.9 + this.phase) * 0.08;
  }

  dispose() {
    this.world.scene.remove(this.group);
    this.sparkMat.dispose();
  }
}

// ---- friendly locals: snails, bees, dragonflies -----------------------------
// All three friends are Blender-authored models decoded from src/models.generated.js.
// Bodies/shells carry baked linear vertex colours; wings use a runtime-painted
// translucent venation atlas mapped across each wing blade by UVs.
let _friendMat = null;
let _friendShellMat = null;
let _beeWingMat = null;
let _dragonWingMat = null;

function getFriendMat() {
  if (!_friendMat) {
    _friendMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.02 });
  }
  return _friendMat;
}
function getFriendShellMat() {
  if (!_friendShellMat) {
    _friendShellMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.08 });
  }
  return _friendShellMat;
}

function paintBeeWingCanvas() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 96;
  const ctx = c.getContext('2d');
  // Translucent honey-to-gossamer membrane (the wing mesh supplies the silhouette).
  const g = ctx.createLinearGradient(0, 0, 256, 96);
  g.addColorStop(0, 'rgba(255,238,188,0.58)');
  g.addColorStop(0.42, 'rgba(238,247,238,0.40)');
  g.addColorStop(1, 'rgba(210,238,255,0.26)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 96);
  // soft sheen bands
  const sheen = ctx.createLinearGradient(0, 12, 256, 84);
  sheen.addColorStop(0, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  sheen.addColorStop(0.62, 'rgba(255,255,255,0.04)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 256, 96);

  const rootX = 14, rootY = 48;
  const margins = [[66, 10], [114, 5], [162, 6], [208, 14], [242, 30], [253, 49], [244, 67], [212, 82], [166, 89], [115, 89], [66, 81], [28, 66]];
  // radial veins
  ctx.lineCap = 'round';
  for (let i = 0; i < margins.length; i += 1) {
    const [mx, my] = margins[i];
    const cx = rootX + (mx - rootX) * 0.52;
    const cy = rootY + (my - rootY) * 0.44 + (my < rootY ? -4 : 4);
    ctx.strokeStyle = i === 0 || i === margins.length - 1 ? 'rgba(88,64,36,0.68)' : 'rgba(93,68,38,0.46)';
    ctx.lineWidth = i < 2 || i > margins.length - 3 ? 1.5 : 1.05;
    ctx.beginPath();
    ctx.moveTo(rootX, rootY);
    ctx.quadraticCurveTo(cx, cy, mx, my);
    ctx.stroke();
  }
  // cross veins
  ctx.strokeStyle = 'rgba(95,70,42,0.34)';
  ctx.lineWidth = 0.8;
  for (const cx of [76, 128, 180, 218]) {
    const spread = (cx - rootX) / (256 - rootX);
    for (let k = 1; k < 4; k += 1) {
      const i = Math.round(k * (margins.length - 1) / 4) + (cx > 150 ? 1 : 0);
      const [ax, ay] = margins[Math.max(0, i - (k === 2 ? 0 : 1))];
      const [bx, by] = margins[Math.min(margins.length - 1, i + 1)];
      const x0 = rootX + (ax - rootX) * spread * 1.04;
      const y0 = rootY + (ay - rootY) * spread * 0.94;
      const x1 = rootX + (bx - rootX) * spread * 1.04;
      const y1 = rootY + (by - rootY) * spread * 0.94;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
  }
  // warm basal cells
  ctx.fillStyle = 'rgba(184,126,48,0.22)';
  ctx.beginPath(); ctx.ellipse(36, 48, 26, 19, 0, 0, Math.PI * 2); ctx.fill();
  return c;
}

function paintDragonflyWingCanvas() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const ctx = c.getContext('2d');
  // Glassy, slightly iridescent membrane.
  const g = ctx.createLinearGradient(0, 0, 512, 96);
  g.addColorStop(0, 'rgba(220,248,255,0.46)');
  g.addColorStop(0.35, 'rgba(198,240,255,0.30)');
  g.addColorStop(0.65, 'rgba(228,228,255,0.25)');
  g.addColorStop(1, 'rgba(210,248,242,0.20)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 96);
  const gloss = ctx.createLinearGradient(0, 30, 512, 60);
  gloss.addColorStop(0, 'rgba(255,255,255,0)');
  gloss.addColorStop(0.42, 'rgba(255,255,255,0.18)');
  gloss.addColorStop(0.58, 'rgba(255,255,255,0.03)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(0, 0, 512, 96);

  const rootX = 12, rootY = 48;
  const marginY = [33, 24, 17, 11, 8, 10, 20, 32, 46, 62, 74, 82, 85, 82, 74, 64];
  const nLong = 5;
  // longitudinal veins
  for (let k = 0; k < nLong; k += 1) {
    const f = k / (nLong - 1);
    const edgeY = lerpLocal(28, 68, f);
    ctx.strokeStyle = k === 0 ? 'rgba(28,48,60,0.68)' : 'rgba(36,62,78,0.5)';
    ctx.lineWidth = k === 0 ? 1.8 : 1.0;
    ctx.beginPath();
    ctx.moveTo(rootX, rootY);
    ctx.bezierCurveTo(130, lerpLocal(47, 49, f), 300, edgeY - 6 * (0.5 - f), 502, edgeY);
    ctx.stroke();
  }
  // top leading-edge vein
  ctx.strokeStyle = 'rgba(26,44,56,0.72)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(rootX, rootY - 3);
  ctx.bezierCurveTo(120, 28, 260, 15, 502, 18);
  ctx.stroke();

  // fine cross-vein lattice
  ctx.strokeStyle = 'rgba(36,60,76,0.34)';
  ctx.lineWidth = 0.75;
  for (let x = 52; x < 498; x += 15) {
    const t = (x - rootX) / (502 - rootX);
    const top = rootY - lerpLocal(12, 30, t);
    const bot = rootY + lerpLocal(15, 35, t);
    for (let k = 0; k < nLong - 1; k += 1) {
      const f = k / (nLong - 1);
      const f2 = (k + 1) / (nLong - 1);
      const y0 = top + (bot - top) * f;
      const y1 = top + (bot - top) * f2;
      ctx.beginPath();
      ctx.moveTo(x + (k % 2 === 0 ? 3 : -2), y0);
      ctx.lineTo(x - (k % 2 === 0 ? 2 : -3), y1);
      ctx.stroke();
    }
  }
  // pterostigma (dark wing spot near the leading tip)
  ctx.fillStyle = 'rgba(35,44,50,0.72)';
  ctx.beginPath();
  ctx.moveTo(420, 20); ctx.lineTo(448, 17); ctx.lineTo(449, 24); ctx.lineTo(421, 27); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(423, 21, 21, 2);

  // root tint
  ctx.fillStyle = 'rgba(80,126,134,0.22)';
  ctx.beginPath(); ctx.ellipse(34, 48, 30, 18, 0, 0, Math.PI * 2); ctx.fill();
  return c;
}
function lerpLocal(a, b, t) { return a + (b - a) * t; }

function getFriendWingTexture(kind, maxAniso) {
  const key = `friend-wing:${kind}`;
  if (textureCache.has(key)) return textureCache.get(key);
  const canvas = kind === 'bee' ? paintBeeWingCanvas() : paintDragonflyWingCanvas();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso || 4);
  tex.needsUpdate = true;
  textureCache.set(key, tex);
  return tex;
}
function getFriendWingMat(kind, maxAniso) {
  if (kind === 'bee') {
    if (!_beeWingMat) {
      _beeWingMat = new THREE.MeshStandardMaterial({
        map: getFriendWingTexture('bee', maxAniso), transparent: true, opacity: 1.0,
        side: THREE.DoubleSide, roughness: 0.32, metalness: 0.0, depthWrite: false,
      });
    }
    return _beeWingMat;
  }
  if (!_dragonWingMat) {
    _dragonWingMat = new THREE.MeshStandardMaterial({
      map: getFriendWingTexture('dragonfly', maxAniso), transparent: true, opacity: 1.0,
      side: THREE.DoubleSide, roughness: 0.24, metalness: 0.02, depthWrite: false,
    });
  }
  return _dragonWingMat;
}

// Special catchable bees, snails and dragonflies use the same Blender-authored
// friend meshes, tinted per species with a faint rarity aura so they stand
// apart from the ordinary meadow locals.
function createSpecialRig(speciesId, opts = {}) {
  const sp = SPECIES_BY_ID[speciesId];
  const pal = sp.art.palette;
  const rarity = RARITIES[sp.rarity];
  const kind = sp.kind;
  const group = new THREE.Group();
  const mats = [];
  const tintMat = (hex, rough, metal) => {
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      color: new THREE.Color(hex),
      emissive: new THREE.Color(pal.glow),
      emissiveIntensity: 0.1 + rarity.sparkle * 0.045,
      roughness: rough,
      metalness: metal,
    });
    mats.push(m);
    return m;
  };
  const scale = opts.scale ?? (kind === 'snail' ? 1.5 : kind === 'bee' ? 1.75 : 1.6);
  group.scale.setScalar(scale);
  let body, shell = null, rightPivot = null, leftPivot = null;
  if (kind === 'snail') {
    body = new THREE.Mesh(getBlenderGeometry('snail_body'), tintMat(pal.base1, 0.5, 0.03));
    shell = new THREE.Mesh(getBlenderGeometry('snail_shell'), tintMat(pal.accent, 0.24, 0.14));
    group.add(body, shell);
  } else if (kind === 'bee') {
    body = new THREE.Mesh(getBlenderGeometry('bee_body'), tintMat(pal.base1, 0.46, 0.04));
    group.add(body);
    const wingGeo = getBlenderGeometry('bee_wing');
    const wingMat = getFriendWingMat('bee', opts.maxAniso).clone();
    wingMat.color = new THREE.Color(pal.accent).lerp(new THREE.Color('#ffffff'), 0.5);
    mats.push(wingMat);
    rightPivot = new THREE.Group(); rightPivot.position.set(0, 0.132, 0.050);
    const wr = new THREE.Mesh(wingGeo, wingMat); rightPivot.add(wr);
    leftPivot = new THREE.Group(); leftPivot.position.set(0, 0.132, 0.050); leftPivot.scale.x = -1;
    const wl = new THREE.Mesh(wingGeo, wingMat); leftPivot.add(wl);
    group.add(rightPivot, leftPivot);
  } else {
    const variant = opts.variant ?? sp.art.scale ?? 0;
    const bodyName = variant % 2 === 0 ? 'dragonfly_body_0' : 'dragonfly_body_1';
    body = new THREE.Mesh(getBlenderGeometry(bodyName), tintMat(pal.base1, 0.42, 0.05));
    group.add(body);
    const wingGeo = getBlenderGeometry('dragonfly_wing');
    const wingMat = getFriendWingMat('dragonfly', opts.maxAniso).clone();
    wingMat.color = new THREE.Color(pal.accent).lerp(new THREE.Color('#ffffff'), 0.38);
    mats.push(wingMat);
    rightPivot = new THREE.Group(); rightPivot.position.set(0, 0.078, 0.024);
    const wr = new THREE.Mesh(wingGeo, wingMat); rightPivot.add(wr);
    leftPivot = new THREE.Group(); leftPivot.position.set(0, 0.078, 0.024); leftPivot.scale.x = -1;
    const wl = new THREE.Mesh(wingGeo, wingMat); leftPivot.add(wl);
    group.add(rightPivot, leftPivot);
  }
  const pickTargets = kind === 'snail' ? [body, shell] : [body, rightPivot.children[0], leftPivot.children[0]];
  return { group, body, shell, rightPivot, leftPivot, mats, pickTargets, baseScale: scale, species: sp };
}

class FriendAgent {
  constructor(world, kind, id, home, variant = 0, speciesId = null) {
    this.world = world;
    this.kind = kind;
    this.id = id;
    this.home = home;
    this.variant = variant;
    this.special = Boolean(speciesId);
    this.speciesId = speciesId;
    this.species = speciesId ? SPECIES_BY_ID[speciesId] : null;
    this.phase = rand(0, Math.PI * 2);
    this.happy = 0;
    this.readyAt = 0;
    this.radius = kind === 'dragonfly' ? FRIEND_RADIUS + 0.7 : kind === 'snail' ? FRIEND_RADIUS - 0.3 : FRIEND_RADIUS;
    this.cooldown = kind === 'dragonfly' ? 30000 : kind === 'bee' ? 35000 : 40000;
    if (this.special && this.species) {
      const dimension = clampDimension(world.dimension || 1);
      const [lo, hi] = wildLevelRange(this.species.rarity, dimension);
      this.level = randInt(lo, hi);
      this.variance = Number(rand(0.97, 1.03).toFixed(3));
      this.seed = randInt(1, 9999999);
      this.calmed = false;
      const stats = calcStats(speciesId, this.level, this.variance);
      this.wild = {
        id, speciesId, rarity: this.species.rarity, level: this.level,
        variance: this.variance, seed: this.seed, stats, hp: stats.hp,
        calmed: false, baited: false, initial: true, tierIndex: 0, dimension,
      };
      this.radius += 0.25;
    }
    this.ownMats = [];
    getFriendMat();
    if (this.special) {
      const rig = createSpecialRig(speciesId, { maxAniso: world.maxAniso, variant, scale: kind === 'snail' ? 1.5 : kind === 'bee' ? 1.75 : 1.6 });
      this.group = rig.group;
      this.body = rig.body;
      this.shell = rig.shell;
      this.rightPivot = rig.rightPivot;
      this.leftPivot = rig.leftPivot;
      this.pickTargets = rig.pickTargets;
      this.baseScale = rig.baseScale;
      this.ownMats = rig.mats;
    } else {
      this.group = new THREE.Group();
      if (kind === 'snail') {
        // Two Blender meshes: soft matte body + glossy spiral shell.
        this.body = new THREE.Mesh(getBlenderGeometry('snail_body'), _friendMat);
        this.shell = new THREE.Mesh(getBlenderGeometry('snail_shell'), getFriendShellMat());
        this.group.add(this.body, this.shell);
        this.pickTargets = [this.body, this.shell];
        this.baseScale = 1.25;
        this.group.scale.setScalar(this.baseScale);
      } else {
        const isBee = kind === 'bee';
        const bodyName = isBee ? 'bee_body' : (variant % 2 === 0 ? 'dragonfly_body_0' : 'dragonfly_body_1');
        this.body = new THREE.Mesh(getBlenderGeometry(bodyName), _friendMat);
        this.group.add(this.body);
        this.baseScale = isBee ? 1.55 : 1.28;
        this.group.scale.setScalar(this.baseScale);
        const wingGeo = getBlenderGeometry(isBee ? 'bee_wing' : 'dragonfly_wing');
        const wingMat = getFriendWingMat(kind, world.maxAniso);
        const py = isBee ? 0.132 : 0.078;
        const pz = isBee ? 0.050 : 0.024;
        this.rightPivot = new THREE.Group(); this.rightPivot.position.set(0, py, pz);
        const wr = new THREE.Mesh(wingGeo, wingMat); this.rightPivot.add(wr);
        this.leftPivot = new THREE.Group(); this.leftPivot.position.set(0, py, pz); this.leftPivot.scale.x = -1;
        const wl = new THREE.Mesh(wingGeo, wingMat); this.leftPivot.add(wl);
        this.group.add(this.rightPivot, this.leftPivot);
        this.pickTargets = [this.body, wr, wl];
      }
    }
    this.pickRig = { pick: { kind: 'friend', id } };
    for (const m of this.pickTargets) m.userData.rig = this.pickRig;
    world.scene.add(this.group);
    this.yaw = rand(0, Math.PI * 2);
    if (kind === 'snail') {
      this.orbit = rand(0, Math.PI * 2);
      this.dir = Math.random() < 0.5 ? 1 : -1;
      this.ox = rand(0.5, 0.85); this.oz = this.ox * rand(0.72, 1.0);
      this.orbitSpeed = rand(0.16, 0.26);
      const x = home.x + Math.cos(this.orbit) * this.ox, z = home.z + Math.sin(this.orbit) * this.oz;
      this.group.position.set(x, terrainHeight(x, z) + 0.02, z);
    } else if (kind === 'bee') {
      this.a = rand(0, Math.PI * 2);
      this.dir = Math.random() < 0.5 ? 1 : -1;
      this.rx = Math.min(2.1, (home.radius || 1.6) * 0.72 + 0.35);
      this.rz = this.rx * 0.74;
      this.speed = rand(0.45, 0.75);
      this.group.position.set(home.x + Math.cos(this.a) * this.rx, Math.max(terrainHeight(home.x, home.z), WATER_Y) + (home.h || 1.05), home.z + Math.sin(this.a) * this.rz);
    } else {
      this.a = rand(0, Math.PI * 2);
      this.dir = Math.random() < 0.5 ? 1 : -1;
      this.rx = home.rx || 8.6; this.rz = home.rz || 6.4;
      this.speed = rand(0.75, 1.0);
      const tx = home.x + Math.cos(this.a) * this.rx, tz = home.z + Math.sin(this.a) * this.rz;
      this.group.position.set(tx, Math.max(WATER_Y + 1.1, terrainHeight(tx, tz) + 1.15), tz);
    }
  }

  interact(now = performance.now()) {
    if (now < this.readyAt) return { ok: false, wait: this.readyAt - now };
    this.readyAt = now + this.cooldown;
    this.happy = 1.15;
    return { ok: true };
  }

  update(dt, time) {
    const pos = this.group.position;
    const h = this.home;
    let happyK = 0;
    if (this.happy > 0) { this.happy = Math.max(0, this.happy - dt); happyK = this.happy / 1.15; }
    if (this.kind === 'snail') {
      this.orbit += this.dir * this.orbitSpeed * (0.7 + 0.3 * Math.sin(time * 0.7 + this.phase)) * dt;
      const tx = h.x + Math.cos(this.orbit) * this.ox + Math.cos(this.orbit * 2 + this.phase) * 0.14;
      const tz = h.z + Math.sin(this.orbit) * this.oz + Math.sin(this.orbit * 1.7 + this.phase) * 0.12;
      const dx = tx - pos.x, dz = tz - pos.z;
      if (Math.abs(dx) + Math.abs(dz) > 0.0005) this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), 2.2, dt);
      const hop = Math.abs(Math.sin(happyK * 10)) * 0.1 * happyK;
      pos.set(tx, terrainHeight(tx, tz) + 0.02 + hop, tz);
      this.group.rotation.y = this.yaw;
      this.group.rotation.z = Math.sin(time * 2.1 + this.phase) * 0.03;
      const stretch = 1 + Math.sin(time * 2.3 + this.phase) * 0.045;
      this.body.scale.set(1 - (stretch - 1) * 0.5, stretch, 2 - stretch);
      const baseScale = this.baseScale || 1.25;
      this.group.scale.setScalar(baseScale * (1 + Math.sin(happyK * 13) * 0.06 * happyK));
    } else if (this.kind === 'bee') {
      this.a += this.dir * this.speed * (0.75 + 0.25 * Math.sin(time * 0.9 + this.phase)) * dt;
      const tx = h.x + Math.cos(this.a) * this.rx + Math.sin(this.a * 2.3 + this.phase) * 0.32;
      const tz = h.z + Math.sin(this.a) * this.rz + Math.cos(this.a * 1.8 + this.phase) * 0.28;
      const ty = Math.max(terrainHeight(tx, tz), WATER_Y) + (h.h || 1.05) + Math.sin(time * 2.6 + this.phase) * 0.18 + Math.abs(Math.sin(happyK * 10)) * 0.16 * happyK;
      const px = pos.x, pz = pos.z;
      pos.x = damp(pos.x, tx, 4.5, dt); pos.z = damp(pos.z, tz, 4.5, dt); pos.y = damp(pos.y, ty, 4.2, dt);
      const vx = pos.x - px, vz = pos.z - pz;
      if (Math.hypot(vx, vz) > 0.0008) this.yaw = dampAngle(this.yaw, Math.atan2(vx, vz), 8, dt);
      this.group.rotation.y = this.yaw;
      this.group.rotation.z = clamp(-vx * 5 + Math.sin(time * 1.8 + this.phase) * 0.07, -0.35, 0.35);
      const flap = 0.22 + Math.sin(time * 56 + this.phase) * 0.68;
      this.rightPivot.rotation.z = flap; this.leftPivot.rotation.z = -flap;
      const baseScale = this.baseScale || 1.55;
      this.group.scale.setScalar(baseScale * (1 + Math.sin(happyK * 15) * 0.07 * happyK));
    } else {
      this.a += this.dir * this.speed * (0.8 + 0.22 * Math.sin(time * 0.6 + this.phase)) * dt;
      const tx = h.x + Math.cos(this.a) * this.rx + Math.cos(this.a * 2.4 + this.phase) * 1.15;
      const tz = h.z + Math.sin(this.a) * this.rz + Math.sin(this.a * 3 + this.phase) * 0.65;
      const ty = Math.max(WATER_Y + 0.85, terrainHeight(tx, tz) + 0.9) + Math.sin(time * 2.9 + this.phase) * 0.3 + Math.abs(Math.sin(happyK * 9)) * 0.18 * happyK;
      const px = pos.x, pz = pos.z;
      pos.x = damp(pos.x, tx, 3.0, dt); pos.z = damp(pos.z, tz, 3.0, dt); pos.y = damp(pos.y, ty, 3.4, dt);
      const vx = pos.x - px, vz = pos.z - pz;
      if (Math.hypot(vx, vz) > 0.001) this.yaw = dampAngle(this.yaw, Math.atan2(vx, vz), 6.5, dt);
      this.group.rotation.y = this.yaw + happyK * Math.sin(happyK * 8) * 0.6;
      this.group.rotation.z = clamp(-vx * 10, -0.35, 0.35) + Math.sin(time * 2.2 + this.phase) * 0.06;
      const flap = 0.07 + Math.sin(time * 38 + this.phase) * 0.17;
      this.rightPivot.rotation.z = flap; this.leftPivot.rotation.z = -flap;
      const baseScale = this.baseScale || 1.28;
      this.group.scale.setScalar(baseScale * (1 + Math.sin(happyK * 14) * 0.08 * happyK));
    }
  }

  dispose() {
    this.world.scene.remove(this.group);
    for (const m of this.ownMats || []) m.dispose?.();
  }
}

// ---------------------------------------------------------------------------
// Flower recipes (merged vertex-coloured geometries)
// ---------------------------------------------------------------------------
const FLOWER_COLORS = {
  daisy: '#f3eedf', buttercup: '#f6cf45', cosmos: '#ff8fb5', cornflower: '#7391ff', poppy: '#ff6b52', lavender: '#a388ff',
};
const FLOWER_HEIGHTS = { daisy: 0.83, buttercup: 0.52, cosmos: 0.9, cornflower: 0.78, poppy: 0.82, lavender: 1.06 };
const FLOWER_NAMES = ['daisy', 'buttercup', 'cosmos', 'cornflower', 'poppy', 'lavender'];

function colorize(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}
function stemPart(h, r, hex) {
  const g = new THREE.CylinderGeometry(r * 0.72, r, h, 5, 1);
  g.translate(0, h / 2, 0);
  return colorize(g, hex);
}
function leafPart(y, rot, len, hex) {
  // Low-poly blades/petals keep the meadow lush without burning integrated GPUs.
  const g = new THREE.SphereGeometry(0.5, 4, 2);
  g.scale(0.16, 0.035, len);
  g.translate(0, 0, len * 0.45);
  g.rotateX(0.42);
  g.rotateY(rot);
  g.translate(0, y, 0);
  return colorize(g, hex);
}
function petalPart(angle, y, len, width, thick, tilt, hex) {
  const g = new THREE.SphereGeometry(0.5, 4, 2);
  g.scale(width, thick, len);
  g.translate(0, 0, len * 0.45);
  g.rotateX(tilt);
  g.rotateY(angle);
  g.translate(0, y, 0);
  return colorize(g, hex);
}
function centerPart(y, r, hex, squash = 0.62) {
  const g = new THREE.SphereGeometry(r, 6, 3);
  g.scale(1, squash, 1);
  g.translate(0, y + r * squash * 0.45, 0);
  return colorize(g, hex);
}

function makeFlowerGeometry(type) {
  const parts = [];
  if (type === 'daisy') {
    parts.push(stemPart(0.8, 0.02, '#4f8a48'));
    parts.push(leafPart(0.26, 0.5, 0.34, '#5b9a50'));
    parts.push(leafPart(0.44, 2.7, 0.3, '#4c8747'));
    for (let i = 0; i < 12; i += 1) {
      parts.push(petalPart((i / 12) * Math.PI * 2, 0.81, 0.25, 0.105, 0.032, 0.27, i % 2 ? '#fffdf4' : '#f6f2e2'));
    }
    parts.push(centerPart(0.82, 0.092, '#f6c12e'));
  } else if (type === 'buttercup') {
    parts.push(stemPart(0.5, 0.018, '#4f8c46'));
    parts.push(leafPart(0.14, 0.3, 0.26, '#5a9950'));
    parts.push(leafPart(0.22, 2.4, 0.22, '#508c49'));
    for (let i = 0; i < 5; i += 1) {
      parts.push(petalPart((i / 5) * Math.PI * 2 + 0.2, 0.5, 0.23, 0.21, 0.04, 0.34, i % 2 ? '#ffd541' : '#ffca2f'));
    }
    parts.push(centerPart(0.51, 0.065, '#e2941b'));
  } else if (type === 'cosmos') {
    parts.push(stemPart(0.87, 0.02, '#4f8b47'));
    parts.push(leafPart(0.26, 0.7, 0.3, '#5a9850'));
    parts.push(leafPart(0.4, 3.4, 0.28, '#4c8646'));
    parts.push(leafPart(0.56, 1.9, 0.2, '#5a9850'));
    for (let i = 0; i < 8; i += 1) {
      parts.push(petalPart((i / 8) * Math.PI * 2, 0.88, 0.28, 0.155, 0.035, 0.23, i % 2 ? '#ff9dbe' : '#ff7fa9'));
    }
    for (let i = 0; i < 5; i += 1) {
      parts.push(petalPart((i / 5) * Math.PI * 2 + 0.5, 0.89, 0.16, 0.1, 0.03, 0.42, '#ffb8d0'));
    }
    parts.push(centerPart(0.9, 0.08, '#ffd23f'));
  } else if (type === 'cornflower') {
    parts.push(stemPart(0.75, 0.02, '#547f52'));
    parts.push(leafPart(0.22, 0.4, 0.3, '#6b9670'));
    parts.push(leafPart(0.38, 2.9, 0.25, '#5d8963'));
    for (let i = 0; i < 10; i += 1) {
      parts.push(petalPart((i / 10) * Math.PI * 2, 0.76, 0.25, 0.085, 0.03, 0.52, '#4d6ee4'));
    }
    for (let i = 0; i < 10; i += 1) {
      parts.push(petalPart((i / 10) * Math.PI * 2 + 0.31, 0.77, 0.17, 0.075, 0.03, 0.95, '#7f9dff'));
    }
    parts.push(centerPart(0.78, 0.07, '#2c3b9e'));
  } else if (type === 'poppy') {
    parts.push(stemPart(0.8, 0.022, '#4e8748'));
    parts.push(leafPart(0.24, 0.8, 0.3, '#5b9651'));
    parts.push(leafPart(0.42, 3.3, 0.26, '#4d8647'));
    for (let i = 0; i < 6; i += 1) {
      parts.push(petalPart((i / 6) * Math.PI * 2 + 0.15, 0.81, 0.27, 0.29, 0.042, 0.25, i % 2 ? '#ff7659' : '#ff5d46'));
    }
    parts.push(centerPart(0.83, 0.078, '#2f3327'));
    parts.push(centerPart(0.84, 0.036, '#59613a'));
  } else {
    // lavender
    parts.push(stemPart(0.68, 0.018, '#6b8a5c'));
    parts.push(leafPart(0.12, 0.4, 0.24, '#7b9a6b'));
    parts.push(leafPart(0.16, 2.8, 0.21, '#6f8f61'));
    const buds = 15;
    for (let i = 0; i < buds; i += 1) {
      const t = i / (buds - 1);
      const y = 0.63 + t * 0.4;
      const rad = 0.082 * Math.pow(Math.sin(Math.PI * (0.16 + t * 0.84)), 0.65) + 0.008;
      const ang = i * 2.42;
      const g = new THREE.SphereGeometry(0.5, 4, 2);
      const size = 0.15 - t * 0.055;
      g.scale(size, 0.155, size);
      g.translate(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
      parts.push(colorize(g, i % 3 === 0 ? '#a88fff' : i % 3 === 1 ? '#8a6ee6' : '#7657d6'));
    }
    const top = new THREE.SphereGeometry(0.5, 4, 2);
    top.scale(0.085, 0.13, 0.085); top.translate(0, 1.075, 0);
    parts.push(colorize(top, '#b39cff'));
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

// ---------------------------------------------------------------------------
// The Meadow
// ---------------------------------------------------------------------------
export class MeadowWorld {
  constructor(container, callbacks = {}, opts = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.inputEnabled = false;
    this.attract = true;
    this.keys = new Set();
    this.pointer = { x: 0, y: 0, inside: false };
    this.drag = null;
    this.wilds = new Map();
    this.caterpillars = new Map();
    this.hiddenPupae = new Map();
    this.friends = new Map();
    this.nooks = [];
    this.companion = null;
    this.remoteFriend = null;
    this.hovered = null;
    this.nearest = null;
    this.nearestKind = null;
    this._nearestKey = '';
    this.time = 0;
    this.shadowTime = 0;
    this.paused = false;
    this.frameCount = 0;
    this.doSparkles = true;
    this.dimension = 1;

    // Adaptive graphics
    this.graphicsMode = opts.graphicsMode && (opts.graphicsMode === 'auto' || QUALITY_TIERS[opts.graphicsMode]) ? opts.graphicsMode : 'auto';
    this.tierName = this.graphicsMode === 'auto' ? 'balanced' : this.graphicsMode;
    this.quality = QUALITY_TIERS[this.tierName];
    this.monitor = this.graphicsMode === 'auto';
    this.perf = {
      acc: 0, frames: 0, fps: 60, lowFor: 0, highFor: 0, cooldown: 0, lockUntil: 0,
      avoidHighUntil: 0, avoidBalancedUntil: 0, lastTierChange: 0,
    };

    // Camera state
    this.focus = new THREE.Vector3(0, terrainHeight(0, 0), 0);
    this.targetFocus = this.focus.clone();
    this.yaw = 0.16; this.targetYaw = 0.16;
    this.pitch = 0.31; this.targetPitch = 0.31;
    this.dist = 17.5; this.targetDist = 17.5;

    this._initRenderer();
    this._initSceneBasics();
    this._buildSky();
    this._buildTerrain();
    this._buildPond();
    this._buildTrees();
    this._buildMeadowPlants();
    this._buildNooks();
    this._buildFriends();
    this._buildAmbient();
    this._initPost();
    this._buildLabels();
    this._applyTier(this.tierName, true);
    this._bindEvents();
    this._resize();
    this.clock = new THREE.Clock();
    this._tick = this._tick.bind(this);
    this.running = false;
  }

  // ---- setup ---------------------------------------------------------------
  _initRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.pixelRatio = 1;
    r.setPixelRatio(this.pixelRatio);
    r.shadowMap.enabled = false;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false;
    r.info.autoReset = false;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.06;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.domElement.classList.add('meadow-canvas');
    this.container.appendChild(r.domElement);
    this.renderer = r;
    this.maxAniso = r.capabilities.getMaxAnisotropy();
  }

  _initSceneBasics() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(new THREE.Color('#f7d6b4'), 56, 155);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 900);

    this.hemi = new THREE.HemisphereLight(new THREE.Color('#d9ecff'), new THREE.Color('#71905a'), 1.05);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(new THREE.Color('#ffe2b8'), 2.5);
    this.sun.position.set(-26, 42, -30);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -28;
    this.sun.shadow.camera.right = 28;
    this.sun.shadow.camera.top = 28;
    this.sun.shadow.camera.bottom = -28;
    this.sun.shadow.camera.near = 2;
    this.sun.shadow.camera.far = 110;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    this.sun.target.position.set(0, 0, -6);

    const fill = new THREE.DirectionalLight(new THREE.Color('#ffd9b0'), 0.35);
    fill.position.set(20, 14, 20);
    this.scene.add(fill);
    this.fill = fill;
  }

  _buildSky() {
    const skyGeo = new THREE.SphereGeometry(420, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: {
        topColor: { value: new THREE.Color('#2a7cd9') },
        midColor: { value: new THREE.Color('#72b9ec') },
        horizonColor: { value: new THREE.Color('#ffc890') },
        sunColor: { value: new THREE.Color('#fff0cd') },
        cloudShade: { value: new THREE.Color('#ffc7ad') },
        cloudLight: { value: new THREE.Color('#fff7ed') },
        sunDir: { value: new THREE.Vector3(-0.43, 0.115, -0.9).normalize() },
      },
      vertexShader: /* glsl */`
        varying vec3 vSkyDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vSkyDir = wp.xyz - cameraPosition;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 topColor; uniform vec3 midColor; uniform vec3 horizonColor; uniform vec3 sunColor; uniform vec3 sunDir;
        uniform vec3 cloudShade; uniform vec3 cloudLight;
        varying vec3 vSkyDir;
        float puff(vec2 p, vec2 c, vec2 r) {
          vec2 d = (p - c) / r;
          return exp(-dot(d, d) * 1.7);
        }
        void main() {
          vec3 dir = normalize(vSkyDir);
          float h = dir.y;
          vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.085, h));
          col = mix(col, topColor, smoothstep(0.055, 0.46, h));
          // warm glow near the horizon where the sun sits
          vec2 az = normalize(dir.xz + 1e-5);
          vec2 sunAz = normalize(sunDir.xz + 1e-5);
          float toward = max(dot(az, sunAz), 0.0);
          float low = 1.0 - smoothstep(0.0, 0.2, abs(h));
          col = mix(col, horizonColor * 1.06, low * pow(toward, 2.6) * 0.55);
          float sd = max(dot(dir, normalize(sunDir)), 0.0);
          col += sunColor * pow(sd, 24.0) * 0.38;
          col += sunColor * pow(sd, 420.0) * 2.2;
          // painterly clouds drifting low in the sky
          float azr = atan(dir.x, -dir.z);
          float el = asin(clamp(dir.y, -1.0, 1.0));
          vec2 p = vec2(azr, el);
          float c1 = puff(p, vec2(-0.46, 0.132), vec2(0.30, 0.030)) + 0.95 * puff(p, vec2(-0.56, 0.160), vec2(0.13, 0.044)) + 0.9 * puff(p, vec2(-0.39, 0.168), vec2(0.15, 0.046)) + 0.7 * puff(p, vec2(-0.48, 0.118), vec2(0.34, 0.022));
          float c2 = puff(p, vec2(0.14, 0.148), vec2(0.25, 0.026)) + 0.9 * puff(p, vec2(0.07, 0.172), vec2(0.11, 0.036)) + 0.85 * puff(p, vec2(0.22, 0.180), vec2(0.12, 0.038)) + 0.65 * puff(p, vec2(0.15, 0.136), vec2(0.27, 0.020));
          float c3 = puff(p, vec2(0.72, 0.128), vec2(0.27, 0.028)) + 0.9 * puff(p, vec2(0.64, 0.154), vec2(0.12, 0.04)) + 0.85 * puff(p, vec2(0.80, 0.162), vec2(0.13, 0.04)) + 0.6 * puff(p, vec2(0.73, 0.116), vec2(0.3, 0.022));
          float c4 = puff(p, vec2(-1.12, 0.146), vec2(0.28, 0.028)) + 0.9 * puff(p, vec2(-1.2, 0.17), vec2(0.12, 0.04)) + 0.85 * puff(p, vec2(-1.04, 0.176), vec2(0.13, 0.04)) + 0.6 * puff(p, vec2(-1.1, 0.132), vec2(0.3, 0.022));
          float c5 = puff(p, vec2(1.45, 0.136), vec2(0.26, 0.028)) + 0.9 * puff(p, vec2(1.38, 0.16), vec2(0.12, 0.04)) + 0.85 * puff(p, vec2(1.53, 0.166), vec2(0.13, 0.04)) + 0.6 * puff(p, vec2(1.46, 0.124), vec2(0.3, 0.022));
          float cover = clamp((c1 + c2 + c3 + c4 + c5) * 0.85, 0.0, 1.0);
          cover = smoothstep(0.18, 0.82, cover + 0.18);
          vec3 cloudCol = mix(cloudShade, cloudLight, smoothstep(0.11, 0.185, el));
          col = mix(col, cloudCol, cover * 0.72);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.sky = new THREE.Mesh(skyGeo, skyMat);
    this.sky.renderOrder = -100;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);
    this.skyMat = skyMat;

    // Soft sun halo sprite
    const sc = document.createElement('canvas'); sc.width = 256; sc.height = 256;
    const sctx = sc.getContext('2d');
    const sg = sctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    sg.addColorStop(0, 'rgba(255,247,225,1)'); sg.addColorStop(0.2, 'rgba(255,238,200,.75)');
    sg.addColorStop(0.5, 'rgba(255,220,170,.22)'); sg.addColorStop(1, 'rgba(255,210,150,0)');
    sctx.fillStyle = sg; sctx.fillRect(0, 0, 256, 256);
    const sunTex = new THREE.CanvasTexture(sc); sunTex.colorSpace = THREE.SRGBColorSpace;
    const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, opacity: 0.78 }));
    sunSprite.position.set(-150, 30, -318);
    sunSprite.scale.set(115, 115, 1);
    this.scene.add(sunSprite);
    this.sunSprite = sunSprite;

    // Clouds
    const cloudCanvas = document.createElement('canvas'); cloudCanvas.width = 512; cloudCanvas.height = 256;
    const cctx = cloudCanvas.getContext('2d');
    const rnd = mulberry32(99173);
    for (let i = 0; i < 26; i += 1) {
      const x = 80 + rnd() * 352, y = 118 + rnd() * 70 - Math.abs(x - 256) * 0.14;
      const r = 34 + rnd() * 58;
      const g = cctx.createRadialGradient(x, y - 10, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,250,244,.95)');
      g.addColorStop(0.55, 'rgba(255,243,232,.6)');
      g.addColorStop(1, 'rgba(255,238,225,0)');
      cctx.fillStyle = g; cctx.beginPath(); cctx.arc(x, y, r, 0, Math.PI * 2); cctx.fill();
    }
    // flatten base slightly with warm underside
    const cg = cctx.createLinearGradient(0, 160, 0, 256);
    cg.addColorStop(0, 'rgba(255,214,180,0)'); cg.addColorStop(1, 'rgba(255,205,173,.5)');
    cctx.globalCompositeOperation = 'source-atop'; cctx.fillStyle = cg; cctx.fillRect(0, 0, 512, 256);
    const cloudTex = new THREE.CanvasTexture(cloudCanvas); cloudTex.colorSpace = THREE.SRGBColorSpace;
    this.clouds = [];
    const cloudDefs = [
      [-82, 27, -185, 82, 27], [-12, 23, -225, 100, 33], [72, 28, -200, 74, 25], [148, 24, -165, 86, 29],
      [-152, 26, -150, 80, 27], [205, 27, -60, 92, 31], [128, 25, 165, 96, 34], [-102, 27, 178, 104, 36],
      [-228, 26, 58, 82, 28], [240, 27, -132, 88, 30], [12, 29, -275, 118, 40], [100, 21, -245, 62, 21],
    ];
    for (const [x, y, z, sx, sy] of cloudDefs) {
      const mat = new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: 0.94, depthWrite: false, fog: false, color: new THREE.Color('#fff3e6') });
      const sp = new THREE.Sprite(mat);
      sp.position.set(x, y, z);
      sp.scale.set(sx, sy, 1);
      sp.userData.bob = rnd() * Math.PI * 2;
      sp.userData.baseX = x; sp.userData.y = y;
      this.scene.add(sp);
      this.clouds.push(sp);
    }
  }

  _buildTerrain() {
    const size = 360, seg = 172;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cLush = new THREE.Color('#598f49');
    const cMid = new THREE.Color('#7da956');
    const cWarm = new THREE.Color('#a9b45f');
    const cDeep = new THREE.Color('#477d45');
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = terrainHeight(x, z);
      pos.setY(i, h);
      const n = fbm(x * 0.052 + 3.1, z * 0.052 - 1.4);
      const m = fbm(x * 0.14 - 7.2, z * 0.14 + 2.8);
      tmp.copy(cLush).lerp(cMid, smoothstep(0.25, 0.8, n));
      tmp.lerp(cWarm, smoothstep(0.52, 0.86, m) * 0.42);
      tmp.lerp(cDeep, smoothstep(0.42, 0.8, 1 - n) * 0.35);
      // darken the pond bowl
      const d = pondD(x, z);
      if (d < 1.25) tmp.lerp(new THREE.Color('#3c5a3e'), (1 - smoothstep(0.4, 1.25, d)) * 0.65);
      // outer hills a little cooler/hazier
      const r = Math.hypot(x, z);
      if (r > 55) tmp.lerp(new THREE.Color('#6f9a6a'), smoothstep(55, 120, r) * 0.45);
      colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0 });
    const terrain = new THREE.Mesh(geo, mat);
    terrain.receiveShadow = true;
    this.scene.add(terrain);
    this.terrain = terrain;
    this.terrainMat = mat;
  }

  _buildPond() {
    const geo = new THREE.CircleGeometry(1, 72);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uTint: { value: new THREE.Color('#ffffff') } },
      vertexShader: /* glsl */`
        varying vec2 vUv; varying vec3 vWorld;
        void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: /* glsl */`
        uniform float uTime; uniform vec3 uTint; varying vec2 vUv; varying vec3 vWorld;
        void main(){
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float w1 = sin(p.x * 17.0 + uTime * 0.85 + sin(p.y * 9.0 + uTime * 0.55) * 1.3);
          float w2 = sin(p.y * 24.0 - uTime * 0.7 + p.x * 8.0 + sin(p.x * 6.0 - uTime * 0.4));
          float ripple = smoothstep(0.55, 1.0, w1 * 0.5 + 0.5) * 0.6 + smoothstep(0.7, 1.0, w2 * 0.5 + 0.5) * 0.4;
          vec3 deep = vec3(0.025, 0.19, 0.25);
          vec3 sky = vec3(0.24, 0.55, 0.69);
          vec3 warm = vec3(0.95, 0.62, 0.38);
          float fres = smoothstep(0.0, 1.0, r);
          vec3 col = mix(deep, sky, 0.2 + fres * 0.42);
          col = mix(col, warm, smoothstep(-0.1, -0.95, p.x) * 0.6 * (0.5 + 0.5 * sin(p.y * 7.0 + uTime * 0.3)));
          col += ripple * vec3(0.5, 0.62, 0.62) * 0.34;
          float alpha = smoothstep(1.0, 0.86, r) * 0.94;
          gl_FragColor = vec4(col * uTint, alpha);
        }`,
    });
    const water = new THREE.Mesh(geo, mat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(POND.x, WATER_Y, POND.z);
    water.scale.set(8.15, 5.9, 1);
    water.renderOrder = 2;
    this.scene.add(water);
    this.water = water;
    this.waterMat = mat;

    // lily pads + lotus blossoms — each set merged into one mesh
    const rnd = mulberry32(5512);
    const padProto = new THREE.CircleGeometry(1, 22, 0.35, Math.PI * 1.72);
    const padSpots = [[-2.6, 0.7, 0.62], [1.8, -1.2, 0.8], [3.2, 1.2, 0.55], [-0.8, -2.2, 0.5], [-4.2, -0.8, 0.46], [0.4, 2.0, 0.42], [-1.8, 2.4, 0.36]];
    const padParts = padSpots.map(([dx, dz, s], i) => {
      const g = padProto.clone();
      g.rotateX(-Math.PI / 2); g.rotateY(rnd() * Math.PI * 2); g.scale(s, 1, s);
      g.translate(POND.x + dx, WATER_Y + 0.025 + i * 0.001, POND.z + dz);
      return colorize(g, i % 2 ? '#4d8a4d' : '#5c9a54');
    });
    padProto.dispose();
    const padMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
    const padMesh = new THREE.Mesh(mergeGeometries(padParts, false), padMat);
    padParts.forEach((p) => p.dispose());
    this.scene.add(padMesh);
    this.padMat = padMat;

    const lotusProto = (() => {
      const parts = [];
      for (let i = 0; i < 7; i += 1) parts.push(petalPart((i / 7) * Math.PI * 2, 0.04, 0.2, 0.1, 0.03, 0.62, i % 2 ? '#ffd7e0' : '#ffc2d2'));
      for (let i = 0; i < 5; i += 1) parts.push(petalPart((i / 5) * Math.PI * 2 + 0.3, 0.05, 0.13, 0.075, 0.03, 1.0, '#fff0f3'));
      parts.push(centerPart(0.06, 0.05, '#ffd34d'));
      const g = mergeGeometries(parts, false); parts.forEach((p) => p.dispose()); return g;
    })();
    const lotusParts = [[-0.8, -2.2, 0.5, 0.55], [1.8, -1.2, 0.8, 0.5]].map(([dx, dz, s, rot]) => {
      const g = lotusProto.clone();
      g.scale(s * 1.25, s * 1.25, s * 1.25); g.rotateY(rot);
      g.translate(POND.x + dx + 0.05, WATER_Y + 0.06, POND.z + dz - 0.04);
      return g;
    });
    lotusProto.dispose();
    const lotusMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const lotusMesh = new THREE.Mesh(mergeGeometries(lotusParts, false), lotusMat);
    lotusParts.forEach((p) => p.dispose());
    this.scene.add(lotusMesh);
    this.lotusMat = lotusMat;

    // Shore stones — merged into a single flat-shaded mesh
    const stoneProtos = [new THREE.DodecahedronGeometry(1, 0), new THREE.IcosahedronGeometry(1, 0), new THREE.DodecahedronGeometry(1, 0)];
    const stoneParts = [];
    for (let i = 0; i < 20; i += 1) {
      const a = (i / 20) * Math.PI * 2 + rnd() * 0.16;
      const rx = 8.2 + (rnd() - 0.5) * 0.6, rz = 5.95 + (rnd() - 0.5) * 0.5;
      const x = POND.x + Math.cos(a) * rx, z = POND.z + Math.sin(a) * rz;
      const s = 0.28 + rnd() * 0.42;
      const g = stoneProtos[i % 3].clone();
      g.scale(s * (0.8 + rnd() * 0.5), s * (0.55 + rnd() * 0.3), s * (0.8 + rnd() * 0.5));
      g.rotateX(rnd() * 3); g.rotateY(rnd() * 3); g.rotateZ(rnd() * 3);
      g.translate(x, Math.max(terrainHeight(x, z), WATER_Y - 0.05) + s * 0.28, z);
      stoneParts.push(colorize(g, i % 2 ? '#b8ad9c' : '#9d968c'));
    }
    stoneProtos.forEach((p) => p.dispose());
    const stoneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, flatShading: true });
    const stoneMesh = new THREE.Mesh(mergeGeometries(stoneParts, false), stoneMat);
    stoneParts.forEach((p) => p.dispose());
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    this.scene.add(stoneMesh);
    this.stoneMat = stoneMat;
  }

  _treeSpecs() {
    const specs = [
      { x: 10.6, z: -13.2, type: 'oak', scale: 1.34, cast: true, swing: true },
      { x: -13.6, z: -18.4, type: 'blossom', scale: 1.05, cast: true },
      { x: 20.5, z: -27.5, type: 'blossom', scale: 1.12, cast: true },
      { x: -29.5, z: 1.5, type: 'leaf', scale: 1.08, cast: true },
      { x: 27.5, z: 3.0, type: 'blossom', scale: 0.95, cast: true },
      { x: -6.5, z: 29.5, type: 'leaf', scale: 1.12, cast: true },
      { x: 24.5, z: 24.5, type: 'leaf', scale: 1.0, cast: true },
      { x: -30.0, z: -21.0, type: 'blossom', scale: 1.18, cast: false },
    ];
    const rnd = mulberry32(88421);
    const n = 18;
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.24;
      const rad = 45 + rnd() * 12;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const type = i % 6 === 2 ? 'blossom' : 'leaf';
      specs.push({ x, z, type, scale: 0.85 + rnd() * 0.5, cast: false });
    }
    return specs;
  }

  _buildTrees() {
    // Each tree is merged into ONE vertex-coloured mesh (trunk + boughs + canopy
    // blobs + swing seat). 26 trees = 26 draw calls instead of ~230.
    const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
    this.treeMat = treeMat;
    const ropeMat = new THREE.LineBasicMaterial({ color: '#4d3523' });
    this.ropeMat = ropeMat;
    const blobProto = new THREE.IcosahedronGeometry(1, 1);
    const specs = this._treeSpecs();
    this.treeSpecs = specs;
    const rnd = mulberry32(31991);
    const barkCol = '#6f5038';
    const leafPalettes = {
      leaf: ['#4d8a4f', '#65a25b', '#3e7747', '#8ab55e', '#65a25b'],
      blossom: ['#f3a6ba', '#ffd2dc', '#ec8fa9', '#65a25b', '#f3a6ba'],
    };
    for (const spec of specs) {
      const parts = [];
      const addPart = (g, hex) => {
        const ni = g.index ? g.toNonIndexed() : g;
        if (ni !== g) g.dispose();
        parts.push(colorize(ni, hex));
      };
      const s = spec.scale;
      const oak = spec.type === 'oak';
      const blossom = spec.type === 'blossom';
      const trunkH = (oak ? 4.4 : blossom ? 2.9 : 3.1) * s;
      const trunkR = (oak ? 0.55 : 0.32) * s;
      const trunk = new THREE.CylinderGeometry(trunkR * 0.72, trunkR, trunkH, 7, 1);
      trunk.translate(0, trunkH / 2, 0);
      addPart(trunk, barkCol);
      // a couple of visible boughs
      for (const side of [-1, 1]) {
        const b = new THREE.CylinderGeometry(trunkR * 0.28, trunkR * 0.52, trunkH * 0.62, 5, 1);
        b.rotateZ(-side * (0.55 + (rnd() - 0.5) * 0.2));
        b.rotateX((rnd() - 0.5) * 0.35);
        b.translate(side * trunkH * 0.14, trunkH * 0.86, side * trunkH * 0.05);
        addPart(b, barkCol);
      }
      const leafCols = leafPalettes[blossom ? 'blossom' : 'leaf'];
      const R = (oak ? 2.7 : 2.1) * s;
      const blobs = oak ? 7 : 5;
      for (let i = 0; i < blobs; i += 1) {
        const g = blobProto.clone();
        const ang = (i / (blobs - 1 || 1)) * Math.PI * 2 + rnd() * 0.9;
        const ringR = i === 0 ? 0 : R * (0.55 + rnd() * 0.32);
        const cr = i === 0 ? R * 0.86 : R * (0.52 + rnd() * 0.24);
        g.scale(cr * (0.95 + rnd() * 0.25), cr * (0.72 + rnd() * 0.18), cr * (0.95 + rnd() * 0.25));
        g.rotateX(rnd() * 3); g.rotateY(rnd() * 3); g.rotateZ(rnd() * 3);
        g.translate(Math.cos(ang) * ringR, trunkH + R * (i === 0 ? 0.62 : 0.22 + rnd() * 0.42), Math.sin(ang) * ringR);
        addPart(g, leafCols[i % leafCols.length]);
      }
      if (spec.swing) {
        const seat = new THREE.BoxGeometry(0.8, 0.07, 0.26);
        seat.translate(0.95, 1.25, 0.85);
        addPart(seat, '#a67b4d');
      }
      const merged = mergeGeometries(parts, false);
      parts.forEach((p) => p.dispose());
      const mesh = new THREE.Mesh(merged, treeMat);
      mesh.castShadow = spec.cast;
      mesh.receiveShadow = true;
      mesh.position.set(spec.x, terrainHeight(spec.x, spec.z) - 0.08, spec.z);
      mesh.rotation.y = rnd() * Math.PI * 2;
      if (spec.swing) {
        // ropes (two segments) live in a group so they share the tree's transform
        const ropePos = [];
        for (const side of [-1, 1]) {
          ropePos.push(0.95 + side * 0.3, trunkH * 0.82, 0.85, 0.95 + side * 0.3, 1.31, 0.85);
        }
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.Float32BufferAttribute(ropePos, 3));
        const lines = new THREE.LineSegments(rg, ropeMat);
        const grp = new THREE.Group();
        grp.add(mesh, lines);
        grp.position.copy(mesh.position);
        grp.rotation.copy(mesh.rotation);
        this.scene.add(grp);
      } else {
        this.scene.add(mesh);
      }
    }
    blobProto.dispose();
  }

  _buildMeadowPlants() {
    this.wind = { value: 0 };
    // ---------------- flowers & clusters ----------------
    const rnd = mulberry32(20260412);
    const clusters = [];
    const treeSpecs = this.treeSpecs;
    const farFromTrees = (x, z) => treeSpecs.every((t) => Math.hypot(t.x - x, t.z - z) > (t.type === 'oak' ? 5.6 : 4.2));
    const tryAddCluster = (x, z, type, radius) => {
      if (pondD(x, z) < 1.25 || pondMask(x, z) > 0.02) return false;
      if (Math.hypot(x, z) > 41.5) return false;
      if (!farFromTrees(x, z)) return false;
      if (clusters.some((c) => Math.hypot(c.x - x, c.z - z) < (radius + c.radius) * 0.92 + 0.6)) return false;
      clusters.push({ x, z, type, radius, color: FLOWER_COLORS[type], flowers: 0 });
      return true;
    };
    // Inner ring clusters for the opening view & common butterflies
    const innerCount = 8;
    for (let i = 0; i < innerCount; i += 1) {
      const ang = (i / innerCount) * Math.PI * 2 + 0.35 + (rnd() - 0.5) * 0.35;
      const rad = 6.2 + rnd() * 8.2;
      for (let tries = 0; tries < 12; tries += 1) {
        const r2 = rad - tries * 0.5;
        if (tryAddCluster(Math.cos(ang) * r2, Math.sin(ang) * r2, FLOWER_NAMES[(i + tries) % FLOWER_NAMES.length], 2.1 + rnd() * 1.2)) break;
      }
    }
    let guard = 0;
    while (clusters.length < 38 && guard < 4000) {
      guard += 1;
      const ang = rnd() * Math.PI * 2;
      const rad = 7 + Math.sqrt(rnd()) * 34.5;
      const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
      const type = FLOWER_NAMES[Math.floor(rnd() * FLOWER_NAMES.length)];
      const radius = 1.9 + rnd() * 1.7;
      tryAddCluster(x, z, type, radius);
    }

    const instanceLists = Object.fromEntries(FLOWER_NAMES.map((t) => [t, []]));
    const allFlowers = [];
    const dummy = new THREE.Object3D();
    clusters.forEach((c, ci) => {
      const primaryCount = 14 + Math.floor(rnd() * 7);
      const secondaryType = FLOWER_NAMES[(FLOWER_NAMES.indexOf(c.type) + 1 + Math.floor(rnd() * 4)) % FLOWER_NAMES.length];
      const secondaryCount = 3 + Math.floor(rnd() * 3);
      const place = (type, count, scaleMin, scaleMax, spread) => {
        for (let i = 0; i < count; i += 1) {
          const ang = rnd() * Math.PI * 2;
          const rad = Math.sqrt(rnd()) * c.radius * spread;
          const x = c.x + Math.cos(ang) * rad, z = c.z + Math.sin(ang) * rad;
          if (pondMask(x, z) > 0.02) continue;
          const y = terrainHeight(x, z);
          const s = scaleMin + rnd() * (scaleMax - scaleMin);
          dummy.position.set(x, y, z);
          dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
          dummy.scale.setScalar(s);
          dummy.updateMatrix();
          instanceLists[type].push(dummy.matrix.clone());
          const topY = y + FLOWER_HEIGHTS[type] * s + 0.03;
          allFlowers.push({ x, y: topY, z, type, cluster: ci });
          c.flowers += 1;
        }
      };
      place(c.type, primaryCount, 0.85, 1.24, 1.0);
      place(secondaryType, secondaryCount, 0.78, 1.08, 0.85);
    });
    this.clusters = clusters;
    this.flowers = allFlowers;

    const flowerMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    flowerMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.wind;
      shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */`#include <begin_vertex>
        #ifdef USE_INSTANCING
          float bendH = smoothstep(0.12, 1.05, transformed.y);
          float ph = instanceMatrix[3].x * 0.42 + instanceMatrix[3].z * 0.31;
          float sw = sin(uTime * 1.35 + ph) * 0.105 + sin(uTime * 2.2 + ph * 1.7) * 0.032;
          transformed.x += sw * bendH * bendH;
          transformed.z += sw * 0.45 * bendH * bendH;
        #endif`,
      );
    };
    flowerMat.customProgramCacheKey = () => 'ff-flower-sway-1';
    const flowerMeshes = [];
    for (const type of FLOWER_NAMES) {
      const list = instanceLists[type];
      if (!list.length) continue;
      const geo = makeFlowerGeometry(type);
      const mesh = new THREE.InstancedMesh(geo, flowerMat, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      flowerMeshes.push(mesh);
    }
    this.flowerMeshes = flowerMeshes;
    this.flowerMat = flowerMat;

    // ---------------- grass blades ----------------
    const bladeGeo = (() => {
      const segs = 4;
      const positions = [], uvs = [], indices = [];
      for (let i = 0; i <= segs; i += 1) {
        const v = i / segs;
        const taper = 1 - Math.pow(v, 1.4) * 0.94;
        positions.push(-0.5 * taper, v, 0, 0.5 * taper, v, 0);
        uvs.push(0, v, 1, v);
      }
      for (let i = 0; i < segs; i += 1) {
        const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
        indices.push(a, c, b, b, c, d);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(indices);
      g.computeVertexNormals();
      return g;
    })();
    const bladeCount = 14000;
    const grassGeo = bladeGeo.clone();
    const colAttr = new Float32Array(bladeCount * 3);
    const grassMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uTime: this.wind,
        uFogColor: { value: new THREE.Color('#f7d6b4') },
        uFogNear: { value: 52 }, uFogFar: { value: 145 },
        uTint: { value: new THREE.Color('#ffffff') },
      },
      vertexShader: /* glsl */`
        uniform float uTime;
        uniform float uFogNear;
        uniform float uFogFar;
        attribute vec3 aColor;
        varying vec3 vColor; varying float vFog; varying float vY;
        void main(){
          vec3 p = position;
          float h = uv.y;
          p.x *= mix(1.0, 0.1, pow(h, 1.5));
          vec4 world = instanceMatrix * vec4(p, 1.0);
          float phase = world.x * 0.34 + world.z * 0.27;
          float flex = length(vec3(instanceMatrix[1].x, instanceMatrix[1].y, instanceMatrix[1].z));
          float sway = (sin(uTime * 1.5 + phase) * 0.115 + sin(uTime * 2.55 + phase * 1.7 + 1.3) * 0.045) * pow(h, 1.8) * flex;
          world.x += sway;
          world.z += sway * 0.45;
          vec4 mv = viewMatrix * world;
          gl_Position = projectionMatrix * mv;
          vColor = aColor;
          vY = h;
          vFog = smoothstep(uFogNear, uFogFar, -mv.z);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uFogColor; uniform vec3 uTint; varying vec3 vColor; varying float vFog; varying float vY;
        void main(){
          vec3 base = vColor * uTint * mix(0.76, 1.16, smoothstep(0.0, 0.82, vY));
          vec3 tip = vec3(0.86, 0.84, 0.5) * uTint * 0.62;
          base = mix(base, tip, smoothstep(0.78, 1.0, vY) * 0.3);
          vec3 col = mix(base, uFogColor, vFog);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const grass = new THREE.InstancedMesh(grassGeo, grassMat, bladeCount);
    const gRnd = mulberry32(70031);
    const dummyG = new THREE.Object3D();
    const cA = new THREE.Color('#4a8240'), cB = new THREE.Color('#78ad53'), cC = new THREE.Color('#a4bf62');
    const tc = new THREE.Color();
    let placed = 0, tries = 0;
    while (placed < bladeCount && tries < bladeCount * 3) {
      tries += 1;
      const ang = gRnd() * Math.PI * 2;
      // slightly more grass near the start, still covers the whole meadow
      const rad = Math.pow(gRnd(), 0.6) * 56;
      const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
      const pm = pondMask(x, z);
      if (pm > 0.36) continue;
      const y = terrainHeight(x, z);
      const n = fbm(x * 0.09 + 5, z * 0.09 - 2);
      const hgt = (0.4 + gRnd() * 0.56) * (0.72 + n * 0.58) * (rad < 10 ? 0.75 : 1);
      const wid = 0.075 + gRnd() * 0.1;
      dummyG.position.set(x, y - 0.02, z);
      dummyG.rotation.set(0, gRnd() * Math.PI * 2, 0);
      dummyG.scale.set(wid, hgt, 1);
      dummyG.updateMatrix();
      grass.setMatrixAt(placed, dummyG.matrix);
      tc.copy(cA).lerp(cB, clamp(n * 1.15 + (gRnd() - 0.5) * 0.45, 0, 1));
      tc.lerp(cC, clamp((gRnd() - 0.62) * 1.4 + (n - 0.5) * 0.6, 0, 0.55));
      if (pm > 0.05) tc.lerp(new THREE.Color('#557c42'), 0.4);
      colAttr[placed * 3] = tc.r; colAttr[placed * 3 + 1] = tc.g; colAttr[placed * 3 + 2] = tc.b;
      placed += 1;
    }
    grassGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colAttr, 3));
    grass.count = placed;
    grass.instanceMatrix.needsUpdate = true;
    grass.frustumCulled = false;
    this.scene.add(grass);
    this.grass = grass;
    this.grassMax = placed;
    this.grassMat = grassMat;
  }

  _buildNooks() {
    // Leafy rosettes tucked around the meadow — some chrysalises hide beneath them.
    this.nooks = [];
    const rnd = mulberry32(77441);
    let tries = 0;
    while (this.nooks.length < 6 && tries < 1200) {
      tries += 1;
      const ang = rnd() * Math.PI * 2;
      const rad = 8 + Math.sqrt(rnd()) * 26;
      const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
      if (pondD(x, z) < 1.45) continue;
      if (this.clusters.some((c) => Math.hypot(c.x - x, c.z - z) < c.radius + 2.1)) continue;
      if (this.treeSpecs.some((t) => Math.hypot(t.x - x, t.z - z) < (t.type === 'oak' ? 5.2 : 3.6) * (t.scale || 1))) continue;
      if (this.nooks.some((n) => Math.hypot(n.x - x, n.z - z) < 6.5)) continue;
      const variant = this.nooks.length % 2;
      const mesh = new THREE.Mesh(getNookGeometry(variant), getNookMat());
      const sc = 1.08 + rnd() * 0.38;
      mesh.position.set(x, terrainHeight(x, z) - 0.02, z);
      mesh.rotation.y = rnd() * Math.PI * 2;
      mesh.scale.set(sc, sc * (0.9 + rnd() * 0.18), sc);
      this.scene.add(mesh);
      this.nooks.push({ x, z, mesh });
    }
  }

  _buildFriends() {
    this.friends = new Map();
    const add = (kind, home, variant = 0) => {
      const id = `friend_${kind}_${this.friends.size}`;
      this.friends.set(id, new FriendAgent(this, kind, id, home, variant));
    };
    // Garden snails: pond bank, far bank, and the big oak.
    add('snail', { x: POND.x - 10.4, z: POND.z + 3.4 });
    add('snail', { x: POND.x + 10.6, z: POND.z - 1.8 });
    const oak = this.treeSpecs.find((t) => t.type === 'oak') || { x: 10.6, z: -13.2 };
    add('snail', { x: oak.x + 2.0, z: oak.z + 1.9 });
    // Honeybees: four flower drifts, one per compass quadrant if possible.
    const cs = this.clusters
      .map((c) => ({ ...c, ang: Math.atan2(c.z, c.x), dist: Math.hypot(c.x, c.z) }))
      .filter((c) => c.dist > 6 && c.radius > 1.5)
      .sort((a, b) => a.ang - b.ang);
    const chosen = [];
    for (let b = 0; b < 4; b += 1) {
      const lo = -Math.PI + b * (Math.PI / 2), hi = lo + Math.PI / 2;
      const inB = cs.filter((c) => c.ang >= lo && c.ang < hi).sort((a, c) => Math.abs(a.dist - 18) - Math.abs(c.dist - 18));
      const c = inB[0];
      if (c && !chosen.some((ch) => Math.hypot(ch.x - c.x, ch.z - c.z) < 8)) chosen.push(c);
    }
    let guard = 0;
    while (chosen.length < 4 && guard < cs.length * 2) {
      const c = cs[(guard * 7) % cs.length];
      guard += 1;
      if (c && !chosen.some((ch) => Math.hypot(ch.x - c.x, ch.z - c.z) < 8)) chosen.push(c);
    }
    chosen.slice(0, 4).forEach((c, i) => add('bee', { x: c.x, z: c.z, radius: Math.min(2.0, c.radius * 0.7 + 0.4), h: 1.0 }, i));
    // Dragonflies: two acrobats looping over the pond.
    add('dragonfly', { x: POND.x - 0.5, z: POND.z + 0.3, rx: 8.8, rz: 6.5 }, 0);
    add('dragonfly', { x: POND.x + 1.2, z: POND.z - 1.2, rx: 10.2, rz: 7.6 }, 1);
    this._buildSpecialFriends();
  }

  _buildSpecialFriends() {
    SPECIAL_SPECIES.forEach((sp, i) => {
      this.spawnSpecialFriend(sp.id, { variant: i % 2 });
    });
  }

  _pickSpecialHome(sp, opts = {}) {
    const rank = RARITIES[sp.rarity].rank;
    const idx = Math.max(0, SPECIAL_SPECIES.findIndex((s) => s.id === sp.id));
    if (sp.kind === 'dragonfly') {
      const rx = 6.6 + rank * 1.15 + (idx % 2) * 0.6;
      const rz = 4.9 + rank * 0.95 + ((idx + 1) % 2) * 0.5;
      return {
        x: POND.x + ((idx % 2) ? -1.1 : 1.0) * (0.3 + rank * 0.35),
        z: POND.z + ((idx % 3) - 1) * 0.75,
        rx, rz,
      };
    }
    const wantDist = 8.5 + rank * 6.5;
    const baseAng = (idx * 2.399963) % (Math.PI * 2);
    const cands = this.clusters.filter((c) => {
      const d = Math.hypot(c.x, c.z);
      if (d > BOUNDS_RADIUS - 3.5) return false;
      if (pondD(c.x, c.z) < 1.45) return false;
      if (opts.awayFrom && Math.hypot(c.x - opts.awayFrom.x, c.z - opts.awayFrom.z) < (opts.awayFrom.minDist || 8)) return false;
      return true;
    });
    if (cands.length) {
      const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
      cands.sort((a, b) => {
        const da = Math.abs(Math.hypot(a.x, a.z) - wantDist) + angDiff(Math.atan2(a.z, a.x), baseAng) * 6;
        const db = Math.abs(Math.hypot(b.x, b.z) - wantDist) + angDiff(Math.atan2(b.z, b.x), baseAng) * 6;
        return da - db;
      });
      const c = cands[0];
      const off = 1.6 + (idx % 3) * 0.35;
      const hx = clamp(c.x + Math.cos(baseAng) * off, -BOUNDS_RADIUS + 2.5, BOUNDS_RADIUS - 2.5);
      const hz = clamp(c.z + Math.sin(baseAng) * off, -BOUNDS_RADIUS + 2.5, BOUNDS_RADIUS - 2.5);
      if (pondD(hx, hz) >= 1.3) return { x: hx, z: hz };
    }
    return { x: Math.cos(baseAng) * wantDist, z: Math.sin(baseAng) * wantDist };
  }

  spawnSpecialFriend(speciesId, opts = {}) {
    const sp = SPECIES_BY_ID[speciesId];
    if (!sp || (sp.kind !== 'snail' && sp.kind !== 'dragonfly' && sp.kind !== 'bee')) return null;
    if (this.hasSpecialFriend(speciesId)) return null;
    const id = `special_${sp.id}`;
    const home = opts.home || this._pickSpecialHome(sp, opts);
    const variant = opts.variant ?? (sp.kind === 'dragonfly' ? sp.id.length % 2 : 0);
    const agent = new FriendAgent(this, sp.kind, id, home, variant, speciesId);
    this.friends.set(id, agent);
    return agent;
  }

  hasSpecialFriend(speciesId) {
    for (const f of this.friends.values()) {
      if (f.special && f.speciesId === speciesId) return true;
    }
    return false;
  }

  removeFriend(id) {
    const a = this.friends.get(id);
    if (!a || !a.special) return null;
    const speciesId = a.speciesId;
    a.dispose();
    this.friends.delete(id);
    if (this.hovered === id) this.hovered = null;
    if (this.nearest === id) { this.nearest = null; this.nearestKind = null; }
    return speciesId;
  }

  resetSpecialFriends() {
    for (const id of [...this.friends.keys()]) {
      const a = this.friends.get(id);
      if (a?.special) this.removeFriend(id);
    }
    this._buildSpecialFriends();
  }

  _buildAmbient() {
    // Pollen motes / fireflies drifting through the meadow
    const N = 240;
    const rnd = mulberry32(4411);
    const positions = new Float32Array(N * 3);
    this.pollenBase = [];
    for (let i = 0; i < N; i += 1) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 44;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = groundY(x, z) + 0.5 + rnd() * 4.6;
      positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
      this.pollenBase.push({ x, y, z, ph: rnd() * 8, sp: 0.25 + rnd() * 0.5, amp: 0.4 + rnd() * 1.1 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const c = document.createElement('canvas'); c.width = 32; c.height = 32;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,250,225,1)'); g.addColorStop(0.35, 'rgba(255,236,180,.6)'); g.addColorStop(1, 'rgba(255,230,160,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 32, 32);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.PointsMaterial({ size: 0.22, map: tex, transparent: true, opacity: 0.78, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, color: new THREE.Color('#fff0c8') });
    this.pollen = new THREE.Points(geo, mat);
    this.pollen.frustumCulled = false;
    this.scene.add(this.pollen);
    this.pollenMat = mat;

    // Selection ring
    const ringGeo = new THREE.RingGeometry(0.78, 0.9, 48);
    const ringMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    this.ring = new THREE.Mesh(ringGeo, ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.visible = false;
    this.ring.renderOrder = 5;
    this.scene.add(this.ring);
  }

  _initPost() {
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // High threshold so only HDR sparkles/glints bloom — the sky stays crisp instead of hazing white.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1024, 768), 0.32, 0.38, 1.06);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  _buildLabels() {
    const el = document.createElement('div');
    el.className = 'world-label';
    el.style.display = 'none';
    this.container.appendChild(el);
    this.labelEl = el;
    this.labelKey = '';
  }

  // ---- events --------------------------------------------------------------
  _bindEvents() {
    const dom = this.renderer.domElement;
    this._onPointerDown = (e) => {
      if (!this.inputEnabled) return;
      this.pointer.x = e.clientX; this.pointer.y = e.clientY; this.pointer.inside = true;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, startYaw: this.targetYaw, startPitch: this.targetPitch, moved: false, button: e.button };
      if (e.button === 0) { try { dom.setPointerCapture?.(e.pointerId); } catch (err) { /* synthetic events */ } }
      dom.classList.add('grabbing');
    };
    this._onPointerMove = (e) => {
      this.pointer.x = e.clientX; this.pointer.y = e.clientY; this.pointer.inside = true;
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 5) this.drag.moved = true;
      if (this.drag.moved && this.inputEnabled) {
        this.targetYaw = this.drag.startYaw - dx * 0.0052;
        this.targetPitch = clamp(this.drag.startPitch + dy * 0.0034, 0.2, 0.95);
      }
    };
    this._onPointerUp = (e) => {
      dom.classList.remove('grabbing');
      const drag = this.drag;
      this.drag = null;
      if (!drag || drag.id !== e.pointerId) return;
      if (drag.button === 0 && !drag.moved && this.inputEnabled) this._handleClick(e);
    };
    this._onPointerLeave = () => { this.pointer.inside = false; };
    this._onWheel = (e) => {
      if (!this.inputEnabled) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      this.targetDist = clamp(this.targetDist * Math.exp(dy * 0.00105), 7.2, 28);
    };
    this._onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (!this.inputEnabled) return;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
        this.keys.add(e.code);
        if (e.code.startsWith('Arrow')) e.preventDefault();
      }
    };
    this._onKeyUp = (e) => { this.keys.delete(e.code); };
    this._onBlur = () => { this.keys.clear(); this.drag = null; dom.classList.remove('grabbing'); };
    dom.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    dom.addEventListener('pointerleave', this._onPointerLeave);
    dom.addEventListener('wheel', this._onWheel, { passive: false });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    this._onResize = () => this._resize();
    window.addEventListener('resize', this._onResize);
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(() => this._resize());
      this._ro.observe(this.container);
    }
  }

  _resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (w < 2 || h < 2) return;
    this.viewW = w; this.viewH = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const q = this.quality || QUALITY_TIERS.balanced;
    const pr = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    if (this.pixelRatio !== pr) {
      this.pixelRatio = pr;
      this.renderer.setPixelRatio(pr);
    }
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    const bs = q.bloomScale || 0.5;
    this.bloom.setSize(Math.max(1, Math.round(w * pr * bs)), Math.max(1, Math.round(h * pr * bs)));
  }

  // ---- adaptive graphics quality --------------------------------------------
  _applyTier(name, initial = false) {
    const q = QUALITY_TIERS[name] || QUALITY_TIERS.balanced;
    const prevShadows = this.quality ? this.quality.shadows : null;
    const prevUseComposer = this.useComposer;
    this.tierName = name;
    this.quality = q;
    this.monitor = this.graphicsMode === 'auto';
    // shadows
    this.sun.castShadow = q.shadows;
    this.renderer.shadowMap.enabled = q.shadows;
    if (q.shadows) {
      const cur = this.sun.shadow.mapSize.x;
      if (cur !== q.shadowSize) {
        this.sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
        if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
      }
    }
    // bloom
    if (this.bloom) {
      this.bloom.enabled = q.bloom;
      this.bloom.strength = q.bloomStrength;
    }
    this.useComposer = q.bloom;
    // With EffectComposer, OutputPass handles the linear→sRGB conversion, so the
    // scene materials must NOT tone-map (doing both washed the sky out). Direct
    // low-tier rendering uses ACES tone mapping inside the materials instead.
    const targetTM = this.useComposer ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    let toneChanged = false;
    if (this.renderer.toneMapping !== targetTM) {
      this.renderer.toneMapping = targetTM;
      toneChanged = true;
    }
    // grass density
    if (this.grass && this.grassMax) this.grass.count = Math.min(this.grassMax, q.grass);
    this._resize();
    if (!initial && (prevShadows !== q.shadows || prevUseComposer !== this.useComposer || toneChanged)) this._refreshShadowMaterials();
    this.perf.lastTierChange = performance.now();
  }

  _refreshShadowMaterials() {
    const mats = new Set();
    this.scene.traverse((o) => {
      if (!o.material) return;
      if (Array.isArray(o.material)) o.material.forEach((m) => mats.add(m));
      else mats.add(o.material);
    });
    mats.forEach((m) => { m.needsUpdate = true; });
  }

  /**
   * Recolour the whole meadow for the current dimension: sky, clouds, fog,
   * lights, terrain/foliage tints and water. Dimension 1 passes white tints,
   * leaving the original sun-dappled palette untouched.
   */
  setDimensionTheme(theme) {
    if (!theme) return;
    this.currentDimensionTheme = theme;
    this.dimension = clampDimension(theme.dimension || 1);
    const u = this.skyMat?.uniforms;
    if (u) {
      u.topColor.value.set(theme.skyTop);
      u.midColor.value.set(theme.skyMid);
      u.horizonColor.value.set(theme.skyHorizon);
      u.sunColor.value.set(theme.skySun);
      if (u.cloudShade) u.cloudShade.value.set(theme.cloudShade);
      if (u.cloudLight) u.cloudLight.value.set(theme.cloudLight);
    }
    if (this.scene.fog) this.scene.fog.color.set(theme.fog);
    if (this.hemi) {
      this.hemi.color.set(theme.hemiSky);
      this.hemi.groundColor.set(theme.hemiGround);
    }
    if (this.sun) this.sun.color.set(theme.sunLight);
    if (this.fill) this.fill.color.set(theme.fillLight);
    if (this.sunSprite) this.sunSprite.material.color.set(theme.sunSprite);
    for (const cloud of this.clouds || []) cloud.material.color.set(theme.cloud);
    if (this.terrainMat) this.terrainMat.color.set(theme.terrainTint);
    if (this.treeMat) this.treeMat.color.set(theme.treeTint);
    if (this.ropeMat) this.ropeMat.color.set(theme.ropeTint);
    if (this.flowerMat) this.flowerMat.color.set(theme.flowerTint);
    if (this.padMat) this.padMat.color.set(theme.padTint);
    if (this.lotusMat) this.lotusMat.color.set(theme.lotusTint);
    if (this.stoneMat) this.stoneMat.color.set(theme.stoneTint);
    if (this.grassMat) {
      this.grassMat.uniforms.uFogColor?.value.set(theme.fog);
      this.grassMat.uniforms.uTint?.value.set(theme.grassTint);
    }
    if (this.waterMat?.uniforms?.uTint) this.waterMat.uniforms.uTint.value.set(theme.waterTint);
    if (this.pollenMat) this.pollenMat.color.set(theme.pollen);
    if (this.renderer) this.renderer.toneMappingExposure = theme.exposure ?? 1.06;
  }

  setGraphicsMode(mode) {
    if (mode !== 'auto' && !QUALITY_TIERS[mode]) return;
    this.graphicsMode = mode;
    this.perf.lowFor = 0; this.perf.highFor = 0; this.perf.cooldown = 2.2;
    this.perf.lockUntil = performance.now() + 3000;
    this.perf.avoidHighUntil = 0; this.perf.avoidBalancedUntil = 0;
    if (mode === 'auto') {
      // Start monitoring from a balanced baseline if the user was testing a fixed tier.
      this._applyTier('balanced');
    } else {
      this._applyTier(mode);
    }
  }

  getTierName() { return this.tierName; }

  getPerfInfo() {
    return {
      fps: Math.round(this.perf.fps * 10) / 10,
      tier: this.tierName,
      graphicsMode: this.graphicsMode,
      pixelRatio: this.pixelRatio,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      grass: this.grass ? this.grass.count : 0,
      shadows: this.quality.shadows,
      bloom: this.quality.bloom,
      textures: this.renderer.info.memory.textures,
      geometries: this.renderer.info.memory.geometries,
    };
  }

  pause() {
    if (!this.running || this.paused) return;
    this.paused = true;
    this.renderer.setAnimationLoop(null);
    this.keys.clear(); this.drag = null;
  }

  resume() {
    if (!this.running || !this.paused) return;
    this.paused = false;
    this.clock.getDelta();
    this.renderer.setAnimationLoop(this._tick);
  }

  // ---- public control ------------------------------------------------------
  start() {
    if (this.running) return;
    this.running = true;
    this.clock.start();
    this.renderer.setAnimationLoop(this._tick);
  }

  setInputEnabled(on) {
    this.inputEnabled = Boolean(on);
    if (!on) {
      this.keys.clear(); this.drag = null;
      this.renderer.domElement.classList.remove('grabbing');
      this.hovered = null;
      this.nearest = null;
      this.nearestKind = null;
      this._nearestKey = '';
      if (this.labelEl) this.labelEl.style.display = 'none';
      this.ring.visible = false;
      this.callbacks.onProximity?.(null);
    }
  }

  setAttract(on) {
    if (this.attract && !on) {
      this.targetYaw = this.yaw;
      this.targetPitch = 0.31;
      this.targetDist = 17.5;
      this.targetFocus.set(0, 0, 0);
    }
    this.attract = Boolean(on);
  }

  focusOn(x, z) {
    const len = Math.hypot(x, z);
    const k = len > BOUNDS_RADIUS ? BOUNDS_RADIUS / len : 1;
    this.targetFocus.set(x * k, 0, z * k);
  }

  // ---- wild butterflies ----------------------------------------------------
  _pickHome(rarity, opts = {}) {
    const rank = RARITIES[rarity].rank;
    const ranges = { 0: [3, 17], 1: [8, 27], 2: [15, 34], 3: [22, 39], 4: [30, 42] };
    const [dMin, dMax] = ranges[rank];
    const occupied = new Map();
    for (const a of this.wilds.values()) occupied.set(a.home, (occupied.get(a.home) || 0) + 1);
    let cands = this.clusters.filter((c) => {
      const d = Math.hypot(c.x, c.z);
      if (opts.preferPond) return Math.hypot(c.x - POND.x, c.z - POND.z) < 26 && d > 26;
      return d >= dMin && d <= dMax;
    });
    if (!cands.length) cands = this.clusters.slice();
    // Regenerated wildlife prefers homes away from where the player is looking.
    if (opts.awayFrom) {
      const far = cands.filter((c) => Math.hypot(c.x - opts.awayFrom.x, c.z - opts.awayFrom.z) >= (opts.awayFrom.minDist || 10));
      if (far.length) cands = far;
    }
    // prefer homes that aren't crowded
    cands = cands.slice().sort((a, b) => {
      const da = Math.abs(Math.hypot(a.x, a.z) - (dMin + dMax) / 2) + (occupied.get(a) || 0) * 5 + Math.random() * 6;
      const db = Math.abs(Math.hypot(b.x, b.z) - (dMin + dMax) / 2) + (occupied.get(b) || 0) * 5 + Math.random() * 6;
      return da - db;
    });
    return cands[0];
  }

  spawnWild(wild, opts = {}) {
    if (this.wilds.has(wild.id)) return;
    const home = this._pickHome(wild.rarity, opts);
    const agent = new WildAgent(this, wild, home, opts);
    this.wilds.set(wild.id, agent);
  }

  removeWild(id) {
    const a = this.wilds.get(id);
    if (!a) return;
    a.dispose();
    this.wilds.delete(id);
    if (this.hovered === id) this.hovered = null;
    if (this.nearest === id) { this.nearest = null; this.nearestKind = null; }
  }

  getWildCount() { return this.wilds.size; }

  // ---- wild caterpillars ---------------------------------------------------
  spawnCaterpillar(critter, opts = {}) {
    if (this.caterpillars.has(critter.id)) return;
    const sp = SPECIES_BY_ID[critter.speciesId];
    const rarity = critter.rarity || (sp ? sp.rarity : 'common');
    const home = this._pickHome(rarity, opts);
    const agent = new WildCaterpillarAgent(this, { ...critter, rarity }, home);
    this.caterpillars.set(critter.id, agent);
  }

  removeCaterpillar(id) {
    const a = this.caterpillars.get(id);
    if (!a) return;
    a.dispose();
    this.caterpillars.delete(id);
    if (this.hovered === id) this.hovered = null;
    if (this.nearest === id) { this.nearest = null; this.nearestKind = null; }
  }

  getCaterpillarCount() { return this.caterpillars.size; }

  // ---- hidden chrysalises & cocoons ---------------------------------------
  _pickHideSpot(opts = {}) {
    const occupied = [...this.hiddenPupae.values()].map((a) => a.spot);
    const valid = (x, z) => {
      if (pondD(x, z) < 1.12) return false;
      if (Math.hypot(x, z) > BOUNDS_RADIUS + 1.5) return false;
      return !occupied.some((s) => Math.hypot(s.x - x, s.z - z) < 2.2);
    };
    const build = (type) => {
      const out = [];
      if (type === 'plant') {
        for (const n of this.nooks) {
          const x = n.x + rand(-0.32, 0.32), z = n.z + rand(-0.32, 0.32);
          if (valid(x, z)) out.push({ type, x, z, y: terrainHeight(x, z) + 0.45, rot: rand(0, Math.PI * 2) });
        }
      } else if (type === 'flower') {
        for (const c of this.clusters) {
          if (Math.random() > 0.4) continue;
          const a = rand(0, Math.PI * 2), rr = c.radius * rand(0.45, 0.95);
          const x = c.x + Math.cos(a) * rr, z = c.z + Math.sin(a) * rr;
          if (valid(x, z)) out.push({ type, x, z, y: terrainHeight(x, z) + 0.47, rot: rand(0, Math.PI * 2) });
        }
      } else {
        for (const t of this.treeSpecs) {
          if (Math.hypot(t.x, t.z) > 40) continue;
          const a = rand(0, Math.PI * 2), off = 1.05 * (t.scale || 1) + 0.4;
          const x = t.x + Math.cos(a) * off, z = t.z + Math.sin(a) * off;
          if (valid(x, z)) out.push({ type, x, z, y: terrainHeight(x, z) + 0.52, rot: a });
        }
      }
      return out;
    };
    const tryPick = (type) => {
      let c = build(type);
      if (!c.length) return null;
      if (opts.awayFrom) {
        const far = c.filter((s) => Math.hypot(s.x - opts.awayFrom.x, s.z - opts.awayFrom.z) >= (opts.awayFrom.minDist || 9));
        if (far.length) c = far;
      }
      if (opts.preferNear) {
        c = c.map((s) => ({ s, k: Math.abs(Math.hypot(s.x, s.z) - 17) + Math.random() * 9 }))
          .sort((a, b) => a.k - b.k).slice(0, Math.min(8, c.length)).map((o) => o.s);
      }
      return c[Math.floor(Math.random() * c.length)];
    };
    if (opts.spotType) return tryPick(opts.spotType);
    const r = Math.random();
    const order = r < 0.38 ? ['plant', 'tree', 'flower'] : r < 0.68 ? ['tree', 'flower', 'plant'] : ['flower', 'plant', 'tree'];
    for (const t of order) {
      const spot = tryPick(t);
      if (spot) return spot;
    }
    return null;
  }

  spawnHiddenPupa(pupa, opts = {}) {
    if (this.hiddenPupae.has(pupa.id)) return false;
    const spot = this._pickHideSpot(opts);
    if (!spot) return false;
    const agent = new HiddenPupaAgent(this, pupa, spot);
    this.hiddenPupae.set(pupa.id, agent);
    return true;
  }

  removeHiddenPupa(id) {
    const a = this.hiddenPupae.get(id);
    if (!a) return;
    a.dispose();
    this.hiddenPupae.delete(id);
    if (this.hovered === id) this.hovered = null;
    if (this.nearest === id) { this.nearest = null; this.nearestKind = null; }
  }

  getHiddenPupaCount() { return this.hiddenPupae.size; }

  setCompanion(bf) {
    if (this.companion) {
      this.companion.dispose();
      this.companion = null;
    }
    if (bf) {
      this.companion = new CompanionAgent(this, bf);
      this.companion.group.rotation.y = this.yaw + Math.PI;
    }
  }

  /** Show (or move/update) a remote friend visiting the meadow. */
  setRemoteFriend(info) {
    if (!this.remoteFriend) this.remoteFriend = new RemoteFriendAgent(this);
    this.remoteFriend.setInfo(info);
  }

  clearRemoteFriend() {
    if (!this.remoteFriend) return;
    this.remoteFriend.dispose();
    this.remoteFriend = null;
  }

  randomFlowerNear(x, z, radius, homeRadius) {
    const cands = [];
    const r2 = Math.max(radius * radius, homeRadius * homeRadius);
    for (let i = 0; i < this.flowers.length; i += 1) {
      const f = this.flowers[i];
      const dx = f.x - x, dz = f.z - z;
      if (dx * dx + dz * dz < r2 && f.type !== 'lavender') cands.push(f);
    }
    if (!cands.length) return null;
    return cands[Math.floor(Math.random() * cands.length)];
  }

  getNearestInRange() {
    return this.nearestKind === 'wild' && this.nearest && this.wilds.has(this.nearest) ? this.wilds.get(this.nearest) : null;
  }

  /** Unified nearest interactable: { kind: 'wild'|'caterpillar'|'pupa'|'friend', agent }. */
  getNearestTarget() {
    if (!this.nearest) return null;
    if (this.nearestKind === 'caterpillar' && this.caterpillars.has(this.nearest)) return { kind: 'caterpillar', agent: this.caterpillars.get(this.nearest) };
    if (this.nearestKind === 'pupa' && this.hiddenPupae.has(this.nearest)) return { kind: 'pupa', agent: this.hiddenPupae.get(this.nearest) };
    if (this.nearestKind === 'friend' && this.friends.has(this.nearest)) return { kind: 'friend', agent: this.friends.get(this.nearest) };
    if (this.wilds.has(this.nearest)) return { kind: 'wild', agent: this.wilds.get(this.nearest) };
    return null;
  }

  getSnapshots() {
    const wilds = [];
    for (const a of this.wilds.values()) {
      wilds.push({ id: a.wild.id, x: a.group.position.x, z: a.group.position.z, rarity: a.wild.rarity, level: a.wild.level, speciesId: a.wild.speciesId, calmed: a.wild.calmed, home: a.home });
    }
    const caterpillars = [];
    for (const a of this.caterpillars.values()) {
      caterpillars.push({ id: a.critter.id, x: a.group.position.x, z: a.group.position.z, rarity: a.critter.rarity, speciesId: a.critter.speciesId });
    }
    const specials = [];
    for (const a of this.friends.values()) {
      if (a.special && a.wild) {
        specials.push({ id: a.id, x: a.group.position.x, z: a.group.position.z, rarity: a.wild.rarity, speciesId: a.speciesId, kind: a.kind });
      }
    }
    const friends = [];
    for (const a of this.friends.values()) {
      if (!a.special) {
        friends.push({ id: a.id, x: a.group.position.x, z: a.group.position.z, kind: a.kind, happy: a.happy > 0 });
      }
    }
    return {
      focusX: this.focus.x, focusZ: this.focus.z, yaw: this.yaw, pitch: this.pitch, dist: this.dist,
      wilds, caterpillars, specials, friends,
      companion: this.companion ? { x: this.companion.group.position.x, z: this.companion.group.position.z, rarity: this.companion.bf.rarity } : null,
      remote: this.remoteFriend && this.remoteFriend.placed
        ? { x: this.remoteFriend.group.position.x, z: this.remoteFriend.group.position.z, name: this.remoteFriend.name }
        : null,
    };
  }

  // ---- interactions --------------------------------------------------------
  _raycastAt(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster = this.raycaster || new THREE.Raycaster();
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const targets = [];
    for (const a of this.wilds.values()) targets.push(...a.rig.pickTargets);
    for (const a of this.caterpillars.values()) targets.push(...a.pickTargets);
    for (const a of this.hiddenPupae.values()) targets.push(...a.pickTargets);
    for (const a of this.friends.values()) targets.push(...a.pickTargets);
    if (this.companion) targets.push(...this.companion.rig.pickTargets);
    const hits = this.raycaster.intersectObjects(targets, false);
    if (!hits.length) return null;
    const rig = hits[0].object.userData.rig;
    return rig?.pick ? { ...rig.pick, rig } : null;
  }

  _handleClick(e) {
    const hit = this._raycastAt(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.kind === 'wild') {
      const a = this.wilds.get(hit.id);
      if (!a) return;
      const d = Math.hypot(a.group.position.x - this.targetFocus.x, a.group.position.z - this.targetFocus.z);
      if (d <= APPROACH_RADIUS + 0.8) this.callbacks.onWildApproach?.(hit.id);
      else this.callbacks.onFarWild?.(hit.id, d);
    } else if (hit.kind === 'caterpillar') {
      const a = this.caterpillars.get(hit.id);
      if (!a) return;
      const d = Math.hypot(a.group.position.x - this.targetFocus.x, a.group.position.z - this.targetFocus.z);
      if (d <= CATERPILLAR_RADIUS + 0.8) this.callbacks.onCaterpillarApproach?.(hit.id);
      else this.callbacks.onFarWild?.(hit.id, d);
    } else if (hit.kind === 'pupa') {
      const a = this.hiddenPupae.get(hit.id);
      if (!a) return;
      const d = Math.hypot(a.group.position.x - this.targetFocus.x, a.group.position.z - this.targetFocus.z);
      if (d <= HIDDEN_PUPA_RADIUS + 0.8) this.callbacks.onHiddenPupaFound?.(hit.id);
      else this.callbacks.onFarWild?.(hit.id, d);
    } else if (hit.kind === 'friend') {
      const a = this.friends.get(hit.id);
      if (!a) return;
      const d = Math.hypot(a.group.position.x - this.targetFocus.x, a.group.position.z - this.targetFocus.z);
      if (d <= a.radius + 0.8) this.callbacks.onFriendInteract?.(hit.id);
      else this.callbacks.onFarWild?.(hit.id, d);
    } else if (hit.kind === 'companion') {
      this.callbacks.onCompanionClick?.(hit.id);
    }
  }

  // ---- per-frame -----------------------------------------------------------
  _updateCamera(dt, time) {
    if (this.attract) {
      this.yaw = 0.2 + Math.sin(time * 0.09) * 0.46;
      this.pitch = 0.31 + Math.sin(time * 0.065 + 1) * 0.026;
      this.dist = 18 + Math.sin(time * 0.11) * 1.2;
      this.focus.x = Math.sin(time * 0.045) * 1.3;
      this.focus.z = Math.cos(time * 0.038) * 0.9;
      this.focus.y = terrainHeight(this.focus.x, this.focus.z);
      this.targetYaw = this.yaw; this.targetPitch = this.pitch; this.targetDist = this.dist;
      this.targetFocus.set(this.focus.x, 0, this.focus.z);
    } else {
      // keyboard glide
      if (this.inputEnabled) {
        const k = this.keys;
        let mx = 0, mz = 0;
        if (k.has('KeyW') || k.has('ArrowUp')) mz += 1;
        if (k.has('KeyS') || k.has('ArrowDown')) mz -= 1;
        if (k.has('KeyD') || k.has('ArrowRight')) mx += 1;
        if (k.has('KeyA') || k.has('ArrowLeft')) mx -= 1;
        if (mx || mz) {
          const len = Math.hypot(mx, mz) || 1;
          mx /= len; mz /= len;
          const fwdX = -Math.sin(this.yaw), fwdZ = -Math.cos(this.yaw);
          const rightX = Math.cos(this.yaw), rightZ = -Math.sin(this.yaw);
          const boost = (k.has('ShiftLeft') || k.has('ShiftRight')) ? 1.85 : 1;
          const speed = (5.8 + (this.dist - 16.5) * 0.13) * boost;
          this.targetFocus.x += (fwdX * mz + rightX * mx) * speed * dt;
          this.targetFocus.z += (fwdZ * mz + rightZ * mx) * speed * dt;
          const rr = Math.hypot(this.targetFocus.x, this.targetFocus.z);
          if (rr > BOUNDS_RADIUS) {
            this.targetFocus.x *= BOUNDS_RADIUS / rr;
            this.targetFocus.z *= BOUNDS_RADIUS / rr;
          }
        }
      }
      this.focus.x = damp(this.focus.x, this.targetFocus.x, 6.5, dt);
      this.focus.z = damp(this.focus.z, this.targetFocus.z, 6.5, dt);
      this.focus.y = damp(this.focus.y, terrainHeight(this.focus.x, this.focus.z), 7, dt);
      this.yaw = damp(this.yaw, this.targetYaw, 7, dt);
      this.pitch = damp(this.pitch, this.targetPitch, 7, dt);
      this.dist = damp(this.dist, this.targetDist, 6.5, dt);
    }

    const cosP = Math.cos(this.pitch);
    let cx = this.focus.x + Math.sin(this.yaw) * cosP * this.dist;
    let cz = this.focus.z + Math.cos(this.yaw) * cosP * this.dist;
    let cy = this.focus.y + 1.05 + Math.sin(this.pitch) * this.dist;
    // keep camera above rolling terrain, trees ignored
    const floor = Math.max(terrainHeight(cx, cz), WATER_Y) + 1.7;
    if (cy < floor) cy = floor;
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.focus.x, this.focus.y + 2.4, this.focus.z);

    // Move sun shadow frustum with the player
    this.sun.position.set(this.focus.x - 26, 42, this.focus.z - 30);
    this.sun.target.position.set(this.focus.x, 0, this.focus.z - 4);
    this.sun.target.updateMatrixWorld();
  }

  _updateEcology(dt, time) {
    this.wind.value = time;
    this.water.material.uniforms.uTime.value = time;
    // clouds drift gently
    for (const c of this.clouds) {
      c.position.x = c.userData.baseX + Math.sin(time * 0.03 + c.userData.bob) * 17;
      c.position.y = c.userData.y + Math.sin(time * 0.08 + c.userData.bob) * 1.5;
    }
    // pollen motes
    const pos = this.pollen.geometry.attributes.position;
    for (let i = 0; i < this.pollenBase.length; i += 1) {
      const p = this.pollenBase[i];
      pos.setXYZ(i,
        p.x + Math.sin(time * p.sp + p.ph) * p.amp,
        p.y + Math.sin(time * p.sp * 1.6 + p.ph * 1.3) * 0.36,
        p.z + Math.cos(time * p.sp * 0.8 + p.ph) * p.amp);
    }
    pos.needsUpdate = true;
  }

  _updateInteractions(time) {
    if (!this.inputEnabled) {
      this.labelEl.style.display = 'none';
      this.ring.visible = false;
      return;
    }
    // Hover raycast
    let hover = null;
    if (this.pointer.inside && !this.drag) {
      hover = this._raycastAt(this.pointer.x, this.pointer.y);
      if (hover) {
        if (hover.kind === 'wild' && !this.wilds.has(hover.id)) hover = null;
        else if (hover.kind === 'caterpillar' && !this.caterpillars.has(hover.id)) hover = null;
        else if (hover.kind === 'pupa' && !this.hiddenPupae.has(hover.id)) hover = null;
        else if (hover.kind === 'friend' && !this.friends.has(hover.id)) hover = null;
        else if (hover.kind === 'companion' && !this.companion) hover = null;
      }
    }
    const prevHover = this.hovered;
    this.hovered = hover ? hover.id : null;
    if (prevHover !== this.hovered) this.callbacks.onHoverChange?.(this.hovered);
    this.renderer.domElement.style.cursor = this.drag ? 'grabbing' : (hover ? 'pointer' : 'grab');

    // Nearest interactable: butterflies/moths within APPROACH_RADIUS, caterpillars within CATERPILLAR_RADIUS.
    let nearest = null, nearestKind = null, bestRatio = 1;
    for (const a of this.wilds.values()) {
      const d = Math.hypot(a.group.position.x - this.targetFocus.x, a.group.position.z - this.targetFocus.z);
      const ratio = d / APPROACH_RADIUS;
      if (d <= APPROACH_RADIUS && ratio < bestRatio) { bestRatio = ratio; nearest = a; nearestKind = 'wild'; }
    }
    for (const a of this.caterpillars.values()) {
      const d = Math.hypot(a.group.position.x - this.targetFocus.x, a.group.position.z - this.targetFocus.z);
      const ratio = d / CATERPILLAR_RADIUS;
      if (d <= CATERPILLAR_RADIUS && ratio < bestRatio) { bestRatio = ratio; nearest = a; nearestKind = 'caterpillar'; }
    }
    for (const a of this.hiddenPupae.values()) {
      const d = Math.hypot(a.group.position.x - this.targetFocus.x, a.group.position.z - this.targetFocus.z);
      const ratio = d / HIDDEN_PUPA_RADIUS;
      if (d <= HIDDEN_PUPA_RADIUS && ratio < bestRatio) { bestRatio = ratio; nearest = a; nearestKind = 'pupa'; }
    }
    for (const a of this.friends.values()) {
      const d = Math.hypot(a.group.position.x - this.targetFocus.x, a.group.position.z - this.targetFocus.z);
      const ratio = d / a.radius;
      if (d <= a.radius && ratio < bestRatio) { bestRatio = ratio; nearest = a; nearestKind = 'friend'; }
    }
    const nearestId = nearest
      ? (nearestKind === 'wild' ? nearest.wild.id
        : nearestKind === 'caterpillar' ? nearest.critter.id
          : nearestKind === 'pupa' ? nearest.pupa.id : nearest.id)
      : null;
    const nearestKey = nearest
      ? `${nearestKind}:${nearestId}:${nearestKind === 'wild' && nearest.wild.calmed ? 1 : 0}${nearestKind === 'pupa' ? `:${nearest.spot.type}` : ''}`
      : '';
    if (nearestKey !== this._nearestKey) {
      this._nearestKey = nearestKey;
      this.nearest = nearestId;
      this.nearestKind = nearestKind;
      let info = null;
      if (nearestKind === 'wild' && nearest) {
        info = { kind: 'wild', id: nearest.wild.id, speciesId: nearest.wild.speciesId, rarity: nearest.wild.rarity, level: nearest.wild.level, calmed: nearest.wild.calmed };
      } else if (nearestKind === 'caterpillar' && nearest) {
        info = { kind: 'caterpillar', id: nearest.critter.id, speciesId: nearest.critter.speciesId, rarity: nearest.critter.rarity, level: 0, calmed: false };
      } else if (nearestKind === 'pupa' && nearest) {
        info = { kind: 'pupa', id: nearest.pupa.id, speciesId: nearest.pupa.speciesId, rarity: nearest.pupa.rarity, spotType: nearest.spot.type, level: 0, calmed: false };
      } else if (nearestKind === 'friend' && nearest) {
        info = {
          kind: 'friend', id: nearest.id, friendKind: nearest.kind,
          level: nearest.special ? nearest.wild.level : 0, calmed: false,
          special: nearest.special, speciesId: nearest.speciesId, rarity: nearest.wild?.rarity,
        };
      }
      this.callbacks.onProximity?.(info);
    }

    // Choose label target
    let target = null, targetKind = null, mode = 'near';
    if (hover) {
      targetKind = hover.kind; mode = 'hover';
      if (hover.kind === 'companion') target = this.companion;
      else if (hover.kind === 'wild') target = this.wilds.get(hover.id);
      else if (hover.kind === 'caterpillar') target = this.caterpillars.get(hover.id);
      else if (hover.kind === 'pupa') target = this.hiddenPupae.get(hover.id);
      else if (hover.kind === 'friend') target = this.friends.get(hover.id);
      if (!target) targetKind = null;
    }
    if (!target && nearest) { target = nearest; targetKind = nearestKind; mode = 'near'; }
    if (!target && this.companion) { target = this.companion; targetKind = 'companion'; mode = 'companion'; }
    if (!target) {
      if (this.labelEl.style.display !== 'none') this.labelEl.style.display = 'none';
      this.labelKey = '';
      this.ring.visible = false;
      return;
    }

    if (targetKind === 'wild') {
      const w = target.wild, sp = SPECIES_BY_ID[w.speciesId], r = RARITIES[w.rarity];
      const d = Math.hypot(target.group.position.x - this.targetFocus.x, target.group.position.z - this.targetFocus.z);
      const canInteract = mode === 'near' || d <= APPROACH_RADIUS + 0.8;
      const key = `wild:${w.id}:${mode}:${w.calmed ? 1 : 0}:${canInteract ? 1 : 0}`;
      if (key !== this.labelKey) {
        this.labelKey = key;
        this.labelEl.className = `world-label rarity-${w.rarity}${w.calmed ? ' calmed' : ''}`;
        this.labelEl.innerHTML = `<span class="wl-gem" style="--c:${r.color}"></span><span class="wl-name">${sp.name}</span><span class="wl-lv">Lv.${w.level}</span><span class="wl-rar">${w.calmed ? 'Calmed' : r.name}</span>${canInteract ? '<span class="wl-key">E</span>' : '<span class="wl-hint">glide closer</span>'}`;
      }
      _tmpAnchor.copy(target.group.position); _tmpAnchor.y += 1.05 + target.rig.baseScale * 0.35;
      this._placeLabel(_tmpAnchor);
      this.ring.material.color.set(r.color);
      this.ring.visible = true;
      this.ring.position.set(target.group.position.x, Math.max(terrainHeight(target.group.position.x, target.group.position.z), WATER_Y) + 0.07, target.group.position.z);
      const sc = 1.25 + Math.sin(time * 4.2) * 0.09;
      this.ring.scale.set(sc, sc, sc);
      this.ring.material.opacity = 0.62 + Math.sin(time * 4.2) * 0.16;
    } else if (targetKind === 'caterpillar') {
      const cr = target.critter, sp = SPECIES_BY_ID[cr.speciesId], r = RARITIES[cr.rarity];
      const d = Math.hypot(target.group.position.x - this.targetFocus.x, target.group.position.z - this.targetFocus.z);
      const canInteract = mode === 'near' || d <= CATERPILLAR_RADIUS + 0.8;
      const key = `cat:${cr.id}:${mode}:${canInteract ? 1 : 0}`;
      if (key !== this.labelKey) {
        this.labelKey = key;
        this.labelEl.className = `world-label cat-label rarity-${cr.rarity}`;
        this.labelEl.innerHTML = `<span class="wl-emoji">🐛</span><span class="wl-name">${sp.name}</span><span class="wl-rar">Caterpillar${sp.kind === 'moth' ? ' · Moth' : ''}</span><span class="wl-lv">${r.name}</span>${canInteract ? '<span class="wl-key">E</span>' : '<span class="wl-hint">glide closer</span>'}`;
      }
      _tmpAnchor.copy(target.group.position); _tmpAnchor.y += 0.9;
      this._placeLabel(_tmpAnchor);
      this.ring.material.color.set('#b8f27a');
      this.ring.visible = true;
      this.ring.position.set(target.group.position.x, terrainHeight(target.group.position.x, target.group.position.z) + 0.06, target.group.position.z);
      const sc = 0.95 + Math.sin(time * 4.2) * 0.07;
      this.ring.scale.set(sc, sc, sc);
      this.ring.material.opacity = 0.6 + Math.sin(time * 4.2) * 0.16;
    } else if (targetKind === 'pupa') {
      const d = Math.hypot(target.group.position.x - this.targetFocus.x, target.group.position.z - this.targetFocus.z);
      const canInteract = mode === 'near' || d <= HIDDEN_PUPA_RADIUS + 0.8;
      const spotLabel = SPOT_LABELS[target.spot.type] || 'leafy plant';
      const pupaName = `Hidden ${SPECIES_BY_ID[target.pupa.speciesId]?.kind === 'moth' ? 'Cocoon' : 'Chrysalis'}`;
      const key = `pupa:${target.pupa.id}:${mode}:${canInteract ? 1 : 0}`;
      if (key !== this.labelKey) {
        this.labelKey = key;
        this.labelEl.className = 'world-label pupa-label';
        this.labelEl.innerHTML = `<span class="wl-emoji">✨</span><span class="wl-name">${pupaName}</span><span class="wl-rar">Under a ${spotLabel}</span>${canInteract ? '<span class="wl-key">E</span>' : '<span class="wl-hint">glide closer</span>'}`;
      }
      _tmpAnchor.copy(target.group.position); _tmpAnchor.y += 0.82;
      this._placeLabel(_tmpAnchor);
      this.ring.material.color.set('#ffe08a');
      this.ring.visible = true;
      this.ring.position.set(target.group.position.x, Math.max(terrainHeight(target.group.position.x, target.group.position.z), WATER_Y) + 0.07, target.group.position.z);
      const sc = 0.88 + Math.sin(time * 4.2) * 0.07;
      this.ring.scale.set(sc, sc, sc);
      this.ring.material.opacity = 0.55 + Math.sin(time * 4.2) * 0.16;
    } else if (targetKind === 'friend') {
      if (target.special) {
        const w = target.wild, sp = target.species, r = RARITIES[w.rarity];
        const d = Math.hypot(target.group.position.x - this.targetFocus.x, target.group.position.z - this.targetFocus.z);
        const canInteract = mode === 'near' || d <= target.radius + 0.8;
        const key = `special:${target.id}:${mode}:${canInteract ? 1 : 0}:${w.calmed ? 1 : 0}`;
        if (key !== this.labelKey) {
          this.labelKey = key;
          this.labelEl.className = `world-label rarity-${w.rarity}${w.calmed ? ' calmed' : ''}`;
          this.labelEl.innerHTML = `<span class="wl-gem" style="--c:${r.color}"></span><span class="wl-name">${sp.name}</span><span class="wl-lv">Lv.${w.level}</span><span class="wl-rar">${w.calmed ? 'Calmed' : r.name}</span>${canInteract ? '<span class="wl-key">E</span>' : '<span class="wl-hint">glide closer</span>'}`;
        }
        _tmpAnchor.copy(target.group.position);
        _tmpAnchor.y += target.kind === 'snail' ? 0.85 : target.kind === 'bee' ? 1.12 : 1.2;
        this._placeLabel(_tmpAnchor);
        this.ring.material.color.set(r.color);
        this.ring.visible = true;
        this.ring.position.set(target.group.position.x, Math.max(terrainHeight(target.group.position.x, target.group.position.z), WATER_Y) + 0.07, target.group.position.z);
        const sc = (target.kind === 'snail' ? 0.82 : 0.95) + Math.sin(time * 4.2) * 0.07;
        this.ring.scale.set(sc, sc, sc);
        this.ring.material.opacity = 0.58 + Math.sin(time * 4.2) * 0.16;
        return;
      }
      const meta = FRIEND_LABELS[target.kind];
      const d = Math.hypot(target.group.position.x - this.targetFocus.x, target.group.position.z - this.targetFocus.z);
      const canInteract = mode === 'near' || d <= target.radius + 0.8;
      const key = `friend:${target.id}:${mode}:${canInteract ? 1 : 0}`;
      if (key !== this.labelKey) {
        this.labelKey = key;
        this.labelEl.className = 'world-label friend-label';
        this.labelEl.innerHTML = `<span class="wl-emoji">${meta.emoji}</span><span class="wl-name">${meta.name}</span><span class="wl-rar">${meta.sub}</span>${canInteract ? '<span class="wl-key">E</span>' : '<span class="wl-hint">glide closer</span>'}`;
      }
      _tmpAnchor.copy(target.group.position); _tmpAnchor.y += 0.7;
      this._placeLabel(_tmpAnchor);
      this.ring.material.color.set('#ffe6a0');
      this.ring.visible = true;
      this.ring.position.set(target.group.position.x, Math.max(terrainHeight(target.group.position.x, target.group.position.z), WATER_Y) + 0.06, target.group.position.z);
      const sc = 0.78 + Math.sin(time * 4.2) * 0.06;
      this.ring.scale.set(sc, sc, sc);
      this.ring.material.opacity = 0.5 + Math.sin(time * 4.2) * 0.15;
    } else if (targetKind === 'companion') {
      const sp = SPECIES_BY_ID[target.bf.speciesId];
      if (this.labelKey !== 'companion') {
        this.labelKey = 'companion';
        const r = RARITIES[target.bf.rarity];
        this.labelEl.className = `world-label companion rarity-${target.bf.rarity}`;
        this.labelEl.innerHTML = `<span class="wl-gem" style="--c:${r.color}"></span><span class="wl-name">${sp.name}</span><span class="wl-rar">Set out</span>`;
      }
      _tmpAnchor.copy(target.group.position); _tmpAnchor.y += 1.0 + target.rig.baseScale * 0.32;
      this._placeLabel(_tmpAnchor);
      this.ring.visible = false;
    }
  }

  _placeLabel(anchor) {
    const v = _tmpVec.copy(anchor).project(this.camera);
    const visible = v.z < 1 && v.x > -1.08 && v.x < 1.08 && v.y > -1.1 && v.y < 1.12;
    if (!visible) { this.labelEl.style.display = 'none'; return; }
    const x = (v.x * 0.5 + 0.5) * this.viewW;
    const y = (-v.y * 0.5 + 0.5) * this.viewH;
    this.labelEl.style.display = 'flex';
    this.labelEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
  }

  _autoAdjustQuality(fps) {
    const now = performance.now();
    const p = this.perf;
    p.cooldown = Math.max(0, p.cooldown - 0.6);
    if (fps < 30) p.lowFor += 0.95;
    else if (fps < 52) p.lowFor += 0.6;
    else p.lowFor = Math.max(0, p.lowFor - 0.35);
    if (fps >= 57) p.highFor += 0.6;
    else p.highFor = Math.max(0, p.highFor - 0.4);
    const tier = this.tierName;

    // Downgrades protect the 30 fps floor first, aiming for a smooth 60.
    if (tier === 'high' && p.lowFor >= 1.2) {
      this._applyTier('balanced');
      p.lockUntil = now + 45000; p.lowFor = 0; p.highFor = 0; p.cooldown = 2.5;
      p.avoidHighUntil = now + 300000; // don't retry a failing High tier every minute
      return;
    }
    if (tier === 'balanced' && (p.lowFor >= 1.2 || fps < 32)) {
      this._applyTier('low');
      p.lockUntil = now + 30000; p.lowFor = 0; p.highFor = 0; p.cooldown = 2.5;
      p.avoidBalancedUntil = now + 180000; // give Performance a long, stable run
      return;
    }
    if (now < p.lockUntil) return;
    // Upgrades only after sustained near-60 performance, a cool-down lock and no recent failure.
    if (tier === 'low' && p.highFor >= 5.0 && now >= p.avoidBalancedUntil) {
      this._applyTier('balanced');
      p.lockUntil = now + 12000; p.lowFor = 0; p.highFor = 0; p.cooldown = 2.5;
    } else if (tier === 'balanced' && p.highFor >= 4.0 && now >= p.avoidHighUntil) {
      this._applyTier('high');
      p.lockUntil = now + 12000; p.lowFor = 0; p.highFor = 0; p.cooldown = 2.5;
    }
  }

  _tick() {
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    this.frameCount += 1;
    this.time += dt;
    const t = this.time;
    const q = this.quality;

    // Frame-rate sampling for the adaptive quality controller.
    const perf = this.perf;
    perf.acc += rawDt; perf.frames += 1;
    if (perf.acc >= 0.6) {
      const fps = perf.frames / perf.acc;
      perf.fps = perf.fps ? perf.fps * 0.45 + fps * 0.55 : fps;
      perf.frames = 0; perf.acc = 0;
      if (this.monitor && !document.hidden && rawDt < 0.4) this._autoAdjustQuality(perf.fps);
    }
    const activeQ = this.quality;
    this.doSparkles = (this.frameCount % activeQ.sparkleEvery) === 0;

    this._updateEcology(dt, t);
    this._updateCamera(dt, t);
    for (const a of this.wilds.values()) a.update(dt, t);
    if (this.caterpillars.size) for (const a of this.caterpillars.values()) a.update(dt, t);
    if (this.hiddenPupae.size) for (const a of this.hiddenPupae.values()) a.update(dt, t);
    if (this.friends.size) for (const a of this.friends.values()) a.update(dt, t);
    if (this.companion) this.companion.update(dt, t);
    if (this.remoteFriend) this.remoteFriend.update(dt, t);
    this._updateInteractions(t);
    this.sky.position.copy(this.camera.position).setY(0);

    // Dynamic shadows update every frame on high, every other frame on balanced.
    if (activeQ.shadows) {
      this.renderer.shadowMap.needsUpdate = activeQ.shadowEvery === 1 || (this.frameCount % activeQ.shadowEvery) === 0;
    }
    this.renderer.info.reset();
    if (this.useComposer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  // ---- debug / dev ---------------------------------------------------------
  setTimeScale() { /* reserved for future */ }
}
