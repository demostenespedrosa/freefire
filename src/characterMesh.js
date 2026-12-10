import * as THREE from 'three';
import { SKIN_PALETTES } from './weapons.js';
import { getTextureSuite } from './textures.js';

// Shared PBR Material Pool (prevents WebGL shader bloat & GPU crashes with 20+ characters!)
let sharedMats = null;
const paletteCache = new Map();

function getSharedMaterials() {
  if (sharedMats) return sharedMats;
  const tex = getTextureSuite();

  sharedMats = {
    gunmetal: new THREE.MeshStandardMaterial({
      color: 0x202630,
      metalness: 0.85,
      roughness: 0.26,
      normalMap: tex.weaponMetal.normalMap,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughnessMap: tex.weaponMetal.roughnessMap,
    }),
    polymer: new THREE.MeshStandardMaterial({
      color: 0x282d36,
      metalness: 0.22,
      roughness: 0.6,
      normalMap: tex.kevlar.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: tex.kevlar.roughnessMap,
    }),
    scarTan: new THREE.MeshStandardMaterial({
      color: 0xc4a46d,
      metalness: 0.44,
      roughness: 0.38,
      normalMap: tex.weaponMetal.normalMap,
      normalScale: new THREE.Vector2(0.5, 0.5),
    }),
    awmChassis: new THREE.MeshStandardMaterial({
      color: 0x3b5439,
      roughness: 0.48,
      metalness: 0.32,
      normalMap: tex.kevlar.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
    }),
    wood: new THREE.MeshStandardMaterial({
      color: 0x8a522e,
      map: tex.wood.map,
      normalMap: tex.wood.normalMap,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 0.55,
    }),
    blade: new THREE.MeshStandardMaterial({
      color: 0xf0f6ff,
      metalness: 0.96,
      roughness: 0.08,
      normalMap: tex.weaponMetal.normalMap,
      normalScale: new THREE.Vector2(0.25, 0.25),
    }),
    lens: new THREE.MeshStandardMaterial({
      color: 0x051828,
      emissive: 0x00d4ff,
      emissiveIntensity: 0.65,
      metalness: 0.96,
      roughness: 0.06,
    }),
    holoDot: new THREE.MeshBasicMaterial({ color: 0xff2e4c }),
    pants: new THREE.MeshStandardMaterial({
      color: 0x1a1f29,
      roughness: 0.72,
      metalness: 0.08,
      normalMap: tex.fabric.normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: tex.fabric.roughnessMap,
    }),
    armor: new THREE.MeshStandardMaterial({
      color: 0x181d25,
      roughness: 0.36,
      metalness: 0.56,
      normalMap: tex.kevlar.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: tex.kevlar.roughnessMap,
    }),
    metalTrim: new THREE.MeshStandardMaterial({
      color: 0xb2bfd0,
      roughness: 0.2,
      metalness: 0.92,
      normalMap: tex.weaponMetal.normalMap,
    }),
    visorGlass: new THREE.MeshStandardMaterial({
      color: 0x0a2238,
      metalness: 0.95,
      roughness: 0.06,
      envMapIntensity: 1.5,
      side: THREE.DoubleSide,
    }),
    vestLevels: {
      1: new THREE.MeshStandardMaterial({ color: 0x4b5668, roughness: 0.44, metalness: 0.45, normalMap: tex.kevlar.normalMap }),
      2: new THREE.MeshStandardMaterial({ color: 0x1e4d78, roughness: 0.38, metalness: 0.54, normalMap: tex.kevlar.normalMap }),
      3: new THREE.MeshStandardMaterial({ color: 0x171a20, roughness: 0.3, metalness: 0.7, normalMap: tex.kevlar.normalMap }),
    },
    helmetLevels: {
      1: new THREE.MeshStandardMaterial({ color: 0x4b5869, roughness: 0.32, metalness: 0.62, normalMap: tex.kevlar.normalMap }),
      2: new THREE.MeshStandardMaterial({ color: 0x1f4b75, roughness: 0.26, metalness: 0.72, normalMap: tex.kevlar.normalMap }),
      3: new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.2, metalness: 0.84, normalMap: tex.kevlar.normalMap }),
    },
    canopyStripe: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      roughness: 0.48,
      normalMap: tex.fabric.normalMap,
    }),
    cordMat: new THREE.LineBasicMaterial({ color: 0xeeeeee, transparent: true, opacity: 0.85 }),
  };

  return sharedMats;
}

function getPaletteMaterials(key) {
  const k = SKIN_PALETTES[key] ? key : 'classic';
  if (paletteCache.has(k)) return paletteCache.get(k);

  const p = SKIN_PALETTES[k];
  const tex = getTextureSuite();
  const pack = {
    body: new THREE.MeshStandardMaterial({
      color: p.body,
      roughness: 0.56,
      metalness: 0.16,
      normalMap: tex.fabric.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: tex.fabric.roughnessMap,
    }),
    accent: new THREE.MeshStandardMaterial({
      color: p.accent,
      roughness: 0.22,
      metalness: 0.7,
      emissive: p.accent,
      emissiveIntensity: 0.75,
    }),
    skin: new THREE.MeshStandardMaterial({
      color: p.skin,
      roughness: 0.55,
      metalness: 0.0,
    }),
    hair: new THREE.MeshStandardMaterial({
      color: p.hair,
      roughness: 0.52,
      metalness: 0.08,
    }),
    canopy: new THREE.MeshStandardMaterial({
      color: p.accent,
      side: THREE.DoubleSide,
      roughness: 0.46,
      metalness: 0.08,
      normalMap: tex.fabric.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
    }),
  };

  paletteCache.set(k, pack);
  return pack;
}

function buildWeaponModel(accentMat, shared) {
  const { gunmetal, polymer, scarTan, awmChassis, wood, blade, lens, holoDot } = shared;
  const container = new THREE.Group();
  const variants = {};

  // 1. MP40
  const mp40 = new THREE.Group();
  const mpBody = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.105, 0.42), gunmetal);
  const mpBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.28, 10), gunmetal);
  mpBarrel.rotation.x = Math.PI / 2;
  mpBarrel.position.set(0, 0.02, 0.3);
  const mpMag = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.24, 0.052), polymer);
  mpMag.position.set(0, -0.14, 0.1);
  mpMag.rotation.x = 0.12;
  const mpGrip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.12, 0.058), polymer);
  mpGrip.position.set(0, -0.09, -0.1);
  mpGrip.rotation.x = -0.25;
  const mpAccent = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.032, 0.18), accentMat);
  mpAccent.position.set(0, 0.045, 0.04);
  mp40.add(mpBody, mpBarrel, mpMag, mpGrip, mpAccent);
  variants.mp40 = mp40;

  // 2. M1887
  const m1887 = new THREE.Group();
  const sgStock = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.34), wood);
  sgStock.position.set(0, -0.03, -0.16);
  sgStock.rotation.x = -0.15;
  const sgReceiver = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.11, 0.22), gunmetal);
  const sgBarrel1 = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.52, 10), gunmetal);
  sgBarrel1.rotation.x = Math.PI / 2;
  sgBarrel1.position.set(0, 0.03, 0.32);
  const sgBarrel2 = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.46, 10), accentMat);
  sgBarrel2.rotation.x = Math.PI / 2;
  sgBarrel2.position.set(0, -0.015, 0.29);
  m1887.add(sgStock, sgReceiver, sgBarrel1, sgBarrel2);
  variants.m1887 = m1887;

  // 3. SCAR (Multi-part AAA tactical rifle with stock, picatinny rail, foregrip, holo optic & suppressor!)
  const scar = new THREE.Group();
  const scUpper = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.085, 0.46), scarTan);
  scUpper.position.set(0, 0.02, 0.06);
  const scLower = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.065, 0.3), polymer);
  scLower.position.set(0, -0.04, 0.0);
  const scRail = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.022, 0.44), gunmetal);
  scRail.position.set(0, 0.072, 0.07);
  const scStock = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.095, 0.24), scarTan);
  scStock.position.set(0, -0.01, -0.25);
  const scButt = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.13, 0.045), polymer);
  scButt.position.set(0, -0.025, -0.37);
  const scPistolGrip = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.12, 0.058), polymer);
  scPistolGrip.position.set(0, -0.105, -0.09);
  scPistolGrip.rotation.x = -0.28;
  const scForegrip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.1, 8), polymer);
  scForegrip.position.set(0, -0.065, 0.22);
  const scBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.34, 10), gunmetal);
  scBarrel.rotation.x = Math.PI / 2;
  scBarrel.position.set(0, 0.02, 0.4);
  const scSuppressor = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.16, 12), gunmetal);
  scSuppressor.rotation.x = Math.PI / 2;
  scSuppressor.position.set(0, 0.02, 0.56);
  const scMag = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.2, 0.078), polymer);
  scMag.position.set(0, -0.14, 0.08);
  scMag.rotation.x = 0.22;
  // Detailed EOTech / Holographic Sight
  const scOpticFrame = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.06, 0.12), gunmetal);
  scOpticFrame.position.set(0, 0.105, 0.04);
  const scLens = new THREE.Mesh(new THREE.CircleGeometry(0.022, 12), lens);
  scLens.position.set(0, 0.105, 0.102);
  const scDot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 6), holoDot);
  scDot.position.set(0, 0.105, 0.05);
  const scTrim = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.018, 0.22), accentMat);
  scTrim.position.set(0, 0.04, 0.14);
  scar.add(
    scUpper, scLower, scRail, scStock, scButt, scPistolGrip, scForegrip,
    scBarrel, scSuppressor, scMag, scOpticFrame, scLens, scDot, scTrim
  );
  variants.scar = scar;

  // 4. M4A1
  const m4a1 = new THREE.Group();
  const m4Body = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.105, 0.5), gunmetal);
  const m4Barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.36, 10), gunmetal);
  m4Barrel.rotation.x = Math.PI / 2;
  m4Barrel.position.set(0, 0.02, 0.38);
  const m4Stock = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.098, 0.24), polymer);
  m4Stock.position.set(0, -0.01, -0.32);
  const m4Mag = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.19, 0.074), polymer);
  m4Mag.position.set(0, -0.14, 0.08);
  m4Mag.rotation.x = 0.2;
  const m4Sight = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.05, 0.12), accentMat);
  m4Sight.position.set(0, 0.08, 0.02);
  m4a1.add(m4Body, m4Barrel, m4Stock, m4Mag, m4Sight);
  variants.m4a1 = m4a1;

  // 5. AWM
  const awm = new THREE.Group();
  const awStock = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.115, 0.68), awmChassis);
  const awBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.62, 12), gunmetal);
  awBarrel.rotation.x = Math.PI / 2;
  awBarrel.position.set(0, 0.03, 0.55);
  const awBrake = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.08), gunmetal);
  awBrake.position.set(0, 0.03, 0.85);
  const awScope = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.031, 0.28, 12), gunmetal);
  awScope.rotation.x = Math.PI / 2;
  awScope.position.set(0, 0.115, 0.08);
  const awLens = new THREE.Mesh(new THREE.CircleGeometry(0.03, 12), lens);
  awLens.position.set(0, 0.115, 0.225);
  awm.add(awStock, awBarrel, awBrake, awScope, awLens);
  variants.awm = awm;

  // 6. Katana
  const katana = new THREE.Group();
  const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 10), polymer);
  hilt.rotation.x = Math.PI / 2;
  hilt.position.set(0, 0, -0.05);
  const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.018, 14), accentMat);
  tsuba.rotation.x = Math.PI / 2;
  tsuba.position.set(0, 0, 0.08);
  const swordBlade = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.055, 0.94), blade);
  swordBlade.position.set(0, 0.01, 0.55);
  katana.add(hilt, tsuba, swordBlade);
  variants.katana = katana;

  Object.values(variants).forEach((v) => {
    v.visible = false;
    v.traverse((obj) => {
      if (obj.isMesh) obj.castShadow = true;
    });
    container.add(v);
  });

  return { container, variants, accentMeshes: [mpAccent, sgBarrel2, scTrim, m4Sight, tsuba] };
}

export function createCharacterRig(paletteKey = 'classic', entityRef = null) {
  const shared = getSharedMaterials();
  let pal = getPaletteMaterials(paletteKey);
  const root = new THREE.Group();

  const bodyMeshes = [];
  const accentMeshes = [];
  const skinMeshes = [];
  const hairMeshes = [];

  const hitMeshes = [];
  const tagHit = (mesh, part) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.hitPart = part;
    mesh.userData.entity = entityRef;
    hitMeshes.push(mesh);
    return mesh;
  };

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Pelvis & Tactical Belt
  const pelvis = tagHit(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.22, 14), shared.pants), 'body');
  pelvis.position.set(0, 0.88, 0);
  bodyPivot.add(pelvis);

  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.238, 0.238, 0.08, 14), shared.armor);
  belt.position.set(0, 0.94, 0);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.045), pal.accent);
  buckle.position.set(0, 0.94, 0.225);
  accentMeshes.push(buckle);
  bodyPivot.add(belt, buckle);

  // Upper Torso
  const chest = tagHit(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.21, 0.54, 16), pal.body), 'body');
  chest.scale.set(1.12, 1, 0.72);
  chest.position.set(0, 1.24, 0);
  bodyMeshes.push(chest);
  bodyPivot.add(chest);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.21, 0.12, 14), pal.body);
  collar.position.set(0, 1.52, 0);
  bodyMeshes.push(collar);
  const chestTrim = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.055, 0.34), pal.accent);
  chestTrim.position.set(0, 1.38, 0.02);
  accentMeshes.push(chestTrim);
  bodyPivot.add(collar, chestTrim);

  // Tactical Kevlar Backpack
  const backpack = new THREE.Group();
  backpack.position.set(0, 1.24, -0.23);
  const packMain = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.16), shared.armor);
  const packPocket = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.06), pal.body);
  packPocket.position.set(0, -0.07, -0.1);
  bodyMeshes.push(packPocket);
  const packStrip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.02), pal.accent);
  packStrip.position.set(0, 0.12, -0.09);
  accentMeshes.push(packStrip);
  backpack.add(packMain, packPocket, packStrip);
  backpack.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  bodyPivot.add(backpack);

  // Tactical Ballistic Vest
  const vestGroup = new THREE.Group();
  const vestCore = tagHit(new THREE.Mesh(new THREE.CylinderGeometry(0.305, 0.245, 0.46, 14), shared.vestLevels[1]), 'body');
  vestCore.scale.set(1.14, 1, 0.8);
  vestCore.position.set(0, 1.24, 0);
  const vestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.05), shared.metalTrim);
  vestPlate.position.set(0, 1.26, 0.21);
  vestGroup.add(vestCore, vestPlate);
  vestGroup.visible = false;
  bodyPivot.add(vestGroup);

  // Neck & Head
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.14, 12), pal.skin);
  neck.position.set(0, 1.56, 0);
  skinMeshes.push(neck);
  bodyPivot.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.73, 0);
  bodyPivot.add(headGroup);

  const cranium = tagHit(new THREE.Mesh(new THREE.SphereGeometry(0.18, 18, 14), pal.skin), 'head');
  cranium.scale.set(0.92, 1.08, 0.98);
  skinMeshes.push(cranium);
  headGroup.add(cranium);

  const hairTop = tagHit(new THREE.Mesh(new THREE.SphereGeometry(0.195, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), pal.hair), 'head');
  hairTop.position.set(0, 0.03, -0.02);
  hairTop.rotation.x = -0.18;
  const hairFringe = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.16, 8), pal.hair);
  hairFringe.rotation.x = Math.PI * 0.65;
  hairFringe.position.set(0, 0.14, 0.12);
  hairMeshes.push(hairTop, hairFringe);
  headGroup.add(hairTop, hairFringe);

  // Curved Mirror-Iridescent Tactical Visor + Thin Neon Rim (replaces matte block!)
  const visorGlass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.185, 0.185, 0.068, 18, 1, true, -0.88, 1.76),
    shared.visorGlass
  );
  visorGlass.position.set(0, 0.02, 0.015);
  const visorRim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.188, 0.188, 0.014, 18, 1, true, -0.86, 1.72),
    pal.accent
  );
  visorRim.position.set(0, 0.056, 0.015);
  accentMeshes.push(visorRim);

  const headset = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.04, 12), shared.armor);
  headset.rotation.z = Math.PI / 2;
  headset.position.set(0.178, 0.02, 0);
  headGroup.add(visorGlass, visorRim, headset);

  // Ballistic Helmet
  const helmetGroup = new THREE.Group();
  const helmetShell = tagHit(
    new THREE.Mesh(new THREE.SphereGeometry(0.225, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), shared.helmetLevels[1]),
    'head'
  );
  helmetShell.position.set(0, 0.03, -0.01);
  const helmetShield = new THREE.Mesh(
    new THREE.CylinderGeometry(0.228, 0.228, 0.09, 18, 1, true, -0.9, 1.8),
    shared.visorGlass
  );
  helmetShield.position.set(0, 0.02, 0.01);
  helmetGroup.add(helmetShell, helmetShield);
  helmetGroup.visible = false;
  headGroup.add(helmetGroup);

  // Arms — Clean non-overlapping sleeve, cuff & forearm (ZERO z-fighting!)
  function makeArm(sideSign) {
    const pivot = new THREE.Group();
    pivot.position.set(sideSign * 0.34, 1.44, 0);
    bodyPivot.add(pivot);

    const pauldron = tagHit(new THREE.Mesh(new THREE.SphereGeometry(0.115, 12, 10), shared.armor), 'body');
    const upper = tagHit(new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.07, 0.24, 12), pal.body), 'body');
    upper.position.set(0, -0.14, 0);
    bodyMeshes.push(upper);

    // Distinct tactical elbow cuff cleanly separating jacket sleeve from skin forearm
    const elbowCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.072, 0.085, 12), shared.armor);
    elbowCuff.position.set(0, -0.27, 0);
    const elbowAccent = new THREE.Mesh(new THREE.TorusGeometry(0.077, 0.011, 8, 16), pal.accent);
    elbowAccent.rotation.x = Math.PI / 2;
    elbowAccent.position.set(0, -0.27, 0);
    accentMeshes.push(elbowAccent);

    const forearm = tagHit(new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.048, 0.24, 12), pal.skin), 'body');
    forearm.position.set(0, -0.42, 0.035);
    forearm.rotation.x = -0.22;
    skinMeshes.push(forearm);

    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), shared.armor);
    glove.position.set(0, -0.55, 0.065);

    pivot.add(pauldron, upper, elbowCuff, elbowAccent, forearm, glove);
    return pivot;
  }

  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);

  const { container: weaponContainer, variants: weaponVariants, accentMeshes: weaponAccentMeshes } = buildWeaponModel(pal.accent, shared);
  accentMeshes.push(...weaponAccentMeshes);
  weaponContainer.position.set(-0.04, -0.54, 0.14);
  rightArmPivot.add(weaponContainer);

  const muzzleMarker = new THREE.Object3D();
  muzzleMarker.position.set(0, 0.03, 0.56);
  weaponContainer.add(muzzleMarker);

  function makeLeg(sideSign) {
    const pivot = new THREE.Group();
    pivot.position.set(sideSign * 0.13, 0.8, 0);
    bodyPivot.add(pivot);

    const thigh = tagHit(new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.088, 0.4, 12), shared.pants), 'body');
    thigh.position.set(0, -0.19, 0);
    const knee = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.11, 0.14), shared.armor);
    knee.position.set(0, -0.4, 0.03);
    const shin = tagHit(new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.068, 0.34, 12), shared.pants), 'body');
    shin.position.set(0, -0.56, 0);
    const boot = tagHit(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.13, 0.24), shared.armor), 'body');
    boot.position.set(0, -0.73, 0.04);
    const bootSole = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.04, 0.25), pal.accent);
    bootSole.position.set(0, -0.78, 0.04);
    accentMeshes.push(bootSole);

    pivot.add(thigh, knee, shin, boot, bootSole);
    return pivot;
  }

  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);

  // Ripstop Parachute
  const parachuteGroup = new THREE.Group();
  parachuteGroup.position.set(0, 2.0, 0);
  parachuteGroup.visible = false;

  const canopyMain = new THREE.Mesh(
    new THREE.SphereGeometry(2.1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.42),
    pal.canopy
  );
  canopyMain.scale.set(1.2, 0.72, 0.85);
  canopyMain.position.set(0, 1.75, 0);
  canopyMain.castShadow = true;

  const canopyStripe = new THREE.Mesh(
    new THREE.SphereGeometry(2.13, 20, 10, Math.PI * 0.35, Math.PI * 0.3, 0, Math.PI * 0.41),
    shared.canopyStripe
  );
  canopyStripe.scale.set(1.2, 0.72, 0.85);
  canopyStripe.position.copy(canopyMain.position);
  parachuteGroup.add(canopyMain, canopyStripe);

  [
    [-1.9, 1.95, -0.5],
    [1.9, 1.95, -0.5],
    [-1.9, 1.95, 0.5],
    [1.9, 1.95, 0.5],
    [-0.9, 2.15, -0.7],
    [0.9, 2.15, -0.7],
    [-0.9, 2.15, 0.7],
    [0.9, 2.15, 0.7],
  ].forEach(([cx, cy, cz]) => {
    const geom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -0.65, -0.2),
      new THREE.Vector3(cx, cy, cz),
    ]);
    parachuteGroup.add(new THREE.Line(geom, shared.cordMat));
  });
  root.add(parachuteGroup);

  let walkCycle = 0;
  let idleTime = Math.random() * 10;

  function setPalette(newKey) {
    pal = getPaletteMaterials(newKey);
    bodyMeshes.forEach((m) => (m.material = pal.body));
    accentMeshes.forEach((m) => (m.material = pal.accent));
    skinMeshes.forEach((m) => (m.material = pal.skin));
    hairMeshes.forEach((m) => (m.material = pal.hair));
    canopyMain.material = pal.canopy;
  }

  function setGear(helmetLv, vestLv) {
    helmetGroup.visible = helmetLv > 0;
    helmetShield.visible = helmetLv >= 3;
    if (helmetLv > 0) helmetShell.material = shared.helmetLevels[Math.min(3, helmetLv)];

    vestGroup.visible = vestLv > 0;
    if (vestLv > 0) vestCore.material = shared.vestLevels[Math.min(3, vestLv)];
  }

  function setWeaponAppearance(weapon) {
    Object.values(weaponVariants).forEach((v) => {
      v.visible = false;
    });
    if (!weapon || weapon.def.isFists) {
      weaponContainer.visible = false;
      return;
    }
    weaponContainer.visible = true;
    const v = weaponVariants[weapon.id] || weaponVariants.scar;
    v.visible = true;
  }

  function getMuzzleWorldPosition(target = new THREE.Vector3()) {
    return muzzleMarker.getWorldPosition(target);
  }

  function updateAnimation(dt, speed, { isAiming = false, isCrouching = false, isParachuting = false, swingTimer = 0 } = {}) {
    parachuteGroup.visible = isParachuting;
    idleTime += dt;

    const targetY = isCrouching ? -0.34 : 0;
    bodyPivot.position.y += (targetY - bodyPivot.position.y) * Math.min(1, dt * 14);

    if (isParachuting) {
      leftArmPivot.rotation.set(-2.55, 0, -0.3);
      rightArmPivot.rotation.set(-2.55, 0, 0.3);
      leftLegPivot.rotation.x = 0.28 + Math.sin(idleTime * 3) * 0.08;
      rightLegPivot.rotation.x = -0.18 - Math.sin(idleTime * 3) * 0.08;
      bodyPivot.rotation.x = 0.12;
      return;
    }

    const targetLean = speed > 7 ? 0.14 : isCrouching ? 0.12 : 0.02;
    bodyPivot.rotation.x += (targetLean - bodyPivot.rotation.x) * Math.min(1, dt * 10);

    if (speed > 0.3) {
      walkCycle += dt * Math.min(15, speed * 1.5);
      const swing = Math.sin(walkCycle) * (speed > 7 ? 0.78 : 0.52);
      leftLegPivot.rotation.x = swing;
      rightLegPivot.rotation.x = -swing;
      leftArmPivot.rotation.x = isAiming ? -1.32 : -swing * 0.75;
      leftArmPivot.rotation.y = isAiming ? 0.45 : 0;
    } else {
      leftLegPivot.rotation.x *= 0.82;
      rightLegPivot.rotation.x *= 0.82;
      const breath = Math.sin(idleTime * 2.2) * 0.03;
      leftArmPivot.rotation.x += ((isAiming ? -1.32 : -0.12 + breath) - leftArmPivot.rotation.x) * 0.2;
      leftArmPivot.rotation.y += ((isAiming ? 0.45 : -0.08) - leftArmPivot.rotation.y) * 0.2;
    }

    if (swingTimer > 0) {
      rightArmPivot.rotation.x = -1.65 + Math.sin(swingTimer * 26) * 1.15;
      rightArmPivot.rotation.y = -0.3;
    } else {
      const targetArmX = isAiming ? -1.46 : speed > 0.3 ? -0.65 : -0.35;
      const targetArmY = isAiming ? -0.18 : 0.05;
      rightArmPivot.rotation.x += (targetArmX - rightArmPivot.rotation.x) * 0.26;
      rightArmPivot.rotation.y += (targetArmY - rightArmPivot.rotation.y) * 0.26;
    }
  }

  return {
    root,
    hitMeshes,
    headGroup,
    setPalette,
    setGear,
    setWeaponAppearance,
    getMuzzleWorldPosition,
    updateAnimation,
  };
}
