import * as THREE from 'three';
import { getTextureSuite } from './textures.js';
import { createRaytracedOcean, SUN_DIRECTION } from './raytracing.js';

export const MAP_HALF = 220;

export const POIS = [
  { name: 'CLOCK TOWER', x: 0, z: 0, radius: 36, color: 0xff9800 },
  { name: 'PEAK', x: -85, z: -75, radius: 40, color: 0xff5252 },
  { name: 'POCHINOK', x: 95, z: -65, radius: 38, color: 0x4caf50 },
  { name: 'MILL / HANGAR', x: -75, z: 95, radius: 40, color: 0x00bcd4 },
  { name: 'OBSERVATORY', x: 85, z: 85, radius: 36, color: 0xab47bc },
];

export function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getTerrainHeight(x, z) {
  const dist = Math.hypot(x, z);
  const edgeDrop = Math.max(0, (dist - (MAP_HALF - 38)) * 0.24);

  const peakDist = Math.hypot(x + 85, z + 75);
  const peakHill = Math.max(0, 1 - peakDist / 72) * 9.0;

  const hills =
    Math.sin(x * 0.024) * Math.cos(z * 0.024) * 2.1 +
    Math.sin((x + z) * 0.015) * 1.3;

  let flatWeight = 1;
  for (const poi of POIS) {
    const d = Math.hypot(x - poi.x, z - poi.z);
    if (d < 34) {
      flatWeight = Math.min(flatWeight, Math.max(0, (d - 22) / 12));
    }
  }

  const h = hills * (0.15 + 0.85 * flatWeight) + peakHill - edgeDrop;
  return Math.max(-2.5, h);
}

export class GameWorld {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.textures = getTextureSuite();
    this.matCache = new Map();
    this.lootMatCache = new Map();

    this.colliders = [];
    this.walkableSurfaces = [];
    this.raycastTargets = [];
    this.lootSpots = [];
    this.lootItems = [];
    this.glooWalls = [];
    this.propellers = [];
    this.clouds = [];
    this.dustMotes = null;
    this.sunLight = null;
    this.lastShadowPos = new THREE.Vector2(9999, 9999);
    this.oceanMat = null;
    this.oceanShaderMesh = null;
    this.oceanSimpleMesh = null;

    this.zoneCenter = new THREE.Vector2(0, 0);
    this.zoneRadius = 210;
    this.targetCenter = new THREE.Vector2(0, 0);
    this.targetRadius = 140;
    this.zonePhase = 1;
    this.zoneState = 'WAIT';
    this.zoneTimer = 35;
    this.zoneDamagePerSec = 5;

    this.zoneMesh = null;
    this.planeMesh = null;
    this.planePos = new THREE.Vector3(-240, 115, -180);
    this.planeDir = new THREE.Vector3(1, 0, 0.72).normalize();

    this.buildSkyAndLights();
    this.buildTerrain();
    this.buildPOIs();
    this.buildNature();
    this.buildAtmosphericDust();
    this.buildZoneWall();
    this.buildPlane();
  }

  buildSkyAndLights() {
    // Physical Atmospheric Scattering Sky Dome + HDR Solar Halo
    const skyGeo = new THREE.SphereGeometry(660, 40, 24);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x1353a8) },
        midColor: { value: new THREE.Color(0x63baf2) },
        bottomColor: { value: new THREE.Color(0xffe0b2) },
        sunDir: { value: SUN_DIRECTION.clone() },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 bottomColor;
        uniform vec3 sunDir;
        varying vec3 vWorldPos;
        void main() {
          vec3 dir = normalize(vWorldPos);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 sky = mix(bottomColor, midColor, smoothstep(0.0, 0.2, h));
          sky = mix(sky, topColor, smoothstep(0.2, 0.82, h));
          float sunDot = max(dot(dir, sunDir), 0.0);
          // Rayleigh/Mie solar glow
          sky += vec3(1.0, 0.86, 0.62) * pow(sunDot, 14.0) * 0.48;
          sky += vec3(1.8, 1.65, 1.35) * smoothstep(0.9965, 0.9993, sunDot) * 2.2;
          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));
    this.scene.fog = new THREE.FogExp2(0x9fd4f5, 0.0018);

    // Simulated Global Illumination (GI): Sky Hemisphere + Warm Ground Bounce + Cool Rim Fill
    const hemi = new THREE.HemisphereLight(0xdaf0ff, 0x4b5c36, 0.68);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff0cc, 2.5);
    sun.position.copy(SUN_DIRECTION).multiplyScalar(190);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.camera.near = 25;
    sun.shadow.camera.far = 360;
    const d = 54; // Tight 1K shadow frustum (~10cm/texel, 4x faster GPU shadow pass!)
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;

    // GI Secondary Bounce (Cool Sky Shadow Fill)
    const skyBounce = new THREE.DirectionalLight(0x6dbaff, 0.55);
    skyBounce.position.set(-110, 70, -110);
    this.scene.add(skyBounce);

    // GI Warm Sand/Sun Ground Bounce
    const groundBounce = new THREE.DirectionalLight(0xffcf96, 0.32);
    groundBounce.position.set(40, -60, 40);
    this.scene.add(groundBounce);

    // Multi-layered Volumetric Clouds
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.88,
    });
    for (let i = 0; i < 14; i++) {
      const cloud = new THREE.Group();
      const puffs = 3 + (i % 2);
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(new THREE.IcosahedronGeometry(7.5 + Math.random() * 6.5, 1), cloudMat);
        m.position.set((p - 1) * 8.5, (Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 6.5);
        m.scale.set(1.45, 0.55, 1.15);
        cloud.add(m);
      }
      cloud.position.set((Math.random() - 0.5) * 540, 128 + Math.random() * 35, (Math.random() - 0.5) * 540);
      this.scene.add(cloud);
      this.clouds.push(cloud);
    }
  }

  setGraphicsQuality(level) {
    const useFancy = level === 'high' || level === 'ultra';
    if (this.oceanShaderMesh) this.oceanShaderMesh.visible = useFancy;
    if (this.oceanSimpleMesh) this.oceanSimpleMesh.visible = !useFancy;
    if (this.dustMotes) this.dustMotes.visible = level === 'ultra';
  }

  // Keep shadow map sharp around active camera while moving in 2m steps
  updateSunShadowFocus(focusPos) {
    if (!this.sunLight) return;
    if (Math.hypot(focusPos.x - this.lastShadowPos.x, focusPos.z - this.lastShadowPos.y) < 2.0) return;
    const sx = Math.round(focusPos.x);
    const sz = Math.round(focusPos.z);
    this.lastShadowPos.set(sx, sz);
    this.sunLight.target.position.set(sx, 0, sz);
    this.sunLight.position.set(
      sx + SUN_DIRECTION.x * 165,
      SUN_DIRECTION.y * 165,
      sz + SUN_DIRECTION.z * 165
    );
    this.sunLight.target.updateMatrixWorld();
  }

  buildTerrain() {
    const ocean = createRaytracedOcean();
    this.oceanMat = ocean.material;
    this.oceanShaderMesh = ocean.mesh;
    this.oceanShaderMesh.visible = false; // Enabled in high/ultra modes
    this.group.add(this.oceanShaderMesh);

    // Lightweight ocean for medium/low PCs (zero per-pixel trigonometric waves!)
    const simpleGeo = new THREE.PlaneGeometry(1600, 1600);
    simpleGeo.rotateX(-Math.PI / 2);
    this.oceanSimpleMesh = new THREE.Mesh(
      simpleGeo,
      new THREE.MeshLambertMaterial({ color: 0x0e6b99 })
    );
    this.oceanSimpleMesh.position.y = -0.52;
    this.group.add(this.oceanSimpleMesh);

    const foam = new THREE.Mesh(
      new THREE.RingGeometry(193, 200, 48),
      new THREE.MeshBasicMaterial({ color: 0xdff8ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
    );
    foam.rotation.x = -Math.PI / 2;
    foam.position.y = -0.42;
    this.group.add(foam);

    const size = MAP_HALF * 2;
    const segs = 76;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = [];
    const cGrass = new THREE.Color(0x467935);
    const cLush = new THREE.Color(0x37662a);
    const cHill = new THREE.Color(0x618c42);
    const cSand = new THREE.Color(0xe0c88c);
    const cWetSand = new THREE.Color(0xb89c66);
    const cRoad = new THREE.Color(0x786750);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = getTerrainHeight(x, z);
      pos.setY(i, y);

      const dist = Math.hypot(x, z);
      let col = cGrass;
      if (y < 0.05) {
        col = cWetSand;
      } else if (y < 0.78 || dist > MAP_HALF - 42) {
        col = cSand;
      } else if (Math.abs(x) < 4.6 || Math.abs(z) < 4.6) {
        col = cRoad;
      } else if (y > 4.5) {
        col = cHill;
      } else if (Math.sin(x * 0.08) * Math.cos(z * 0.08) > 0.25) {
        col = cLush;
      }
      colors.push(col.r, col.g, col.b);
    }

    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.textures.terrain.map,
      normalMap: this.textures.terrain.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: this.textures.terrain.roughnessMap,
      roughness: 0.92,
      metalness: 0.04,
    });
    const terrain = new THREE.Mesh(geo, mat);
    terrain.receiveShadow = true;
    this.group.add(terrain);
    this.raycastTargets.push(terrain);
  }

  buildAtmosphericDust() {
    const count = 420;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 320;
      positions[i * 3 + 1] = 2 + Math.random() * 28;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 320;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffe8b6,
      size: 0.24,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    this.dustMotes = new THREE.Points(geo, mat);
    this.group.add(this.dustMotes);
  }

  getPooledMat(color, pbr, metalness, roughness) {
    const pbrId = pbr ? (pbr.map ? pbr.map.uuid : pbr.normalMap ? pbr.normalMap.uuid : 'none') : 'none';
    const key = `${color}_${pbrId}_${metalness}_${roughness}`;
    if (this.matCache.has(key)) return this.matCache.get(key);

    const matOpts = { color, metalness, roughness };
    if (pbr) {
      if (pbr.map) matOpts.map = pbr.map;
      if (pbr.normalMap) {
        matOpts.normalMap = pbr.normalMap;
        matOpts.normalScale = new THREE.Vector2(1.0, 1.0);
      }
      if (pbr.roughnessMap) matOpts.roughnessMap = pbr.roughnessMap;
    }
    const mat = new THREE.MeshStandardMaterial(matOpts);
    this.matCache.set(key, mat);
    return mat;
  }

  // PBR Box Helper with Pooled Standard Materials
  addBoxAtY(
    cx,
    yBottom,
    cz,
    w,
    h,
    d,
    color,
    {
      pbr = null,
      metalness = 0.08,
      roughness = 0.72,
      walkable = false,
      collide = true,
      castShadow = true,
    } = {}
  ) {
    const mat = this.getPooledMat(color, pbr, metalness, roughness);

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(cx, yBottom + h / 2, cz);
    mesh.castShadow = castShadow && !walkable;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.raycastTargets.push(mesh);

    if (collide) {
      this.colliders.push({
        minX: cx - w / 2,
        maxX: cx + w / 2,
        minZ: cz - d / 2,
        maxZ: cz + d / 2,
        minY: yBottom,
        maxY: yBottom + h,
        mesh,
      });
    }
    if (walkable) {
      this.walkableSurfaces.push({
        type: 'floor',
        minX: cx - w / 2,
        maxX: cx + w / 2,
        minZ: cz - d / 2,
        maxZ: cz + d / 2,
        y: yBottom + h,
      });
    }
    return mesh;
  }

  addBarrel(x, yBottom, z, color = 0xc62828) {
    const mat = this.getPooledMat(color, this.textures.metal, 0.72, 0.34);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.25, 12), mat);
    barrel.position.set(x, yBottom + 0.625, z);
    barrel.receiveShadow = true;
    this.group.add(barrel);
    this.raycastTargets.push(barrel);
    this.colliders.push({
      minX: x - 0.5,
      maxX: x + 0.5,
      minZ: z - 0.5,
      maxZ: z + 0.5,
      minY: yBottom,
      maxY: yBottom + 1.25,
    });
  }

  // Lightweight emissive ceiling fixture (no extra per-pixel dynamic PointLight shader cost!)
  addInteriorLamp(x, y, z, _intensity = 5.5, _distance = 15, color = 0xffd299) {
    const fixture = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.35, 0.14, 10),
      new THREE.MeshBasicMaterial({ color })
    );
    fixture.position.set(x, y, z);
    this.group.add(fixture);
  }

  addRamp(cx, cz, width, length, yStart, yEnd, axis = 'z', color = 0x7a7e85) {
    const rise = yEnd - yStart;
    const hyp = Math.hypot(length, rise);
    const angle = Math.atan2(rise, length);
    const midY = (yStart + yEnd) / 2;

    const geo =
      axis === 'z'
        ? new THREE.BoxGeometry(width, 0.25, hyp)
        : new THREE.BoxGeometry(hyp, 0.25, width);
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color,
        map: this.textures.concrete.map,
        normalMap: this.textures.concrete.normalMap,
        roughnessMap: this.textures.concrete.roughnessMap,
        roughness: 0.78,
      })
    );
    mesh.position.set(cx, midY - 0.12, cz);
    if (axis === 'z') mesh.rotation.x = -angle;
    else mesh.rotation.z = angle;

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.raycastTargets.push(mesh);

    const halfW = (axis === 'z' ? width : length) / 2;
    const halfD = (axis === 'z' ? length : width) / 2;
    this.walkableSurfaces.push({
      type: 'ramp',
      minX: cx - halfW,
      maxX: cx + halfW,
      minZ: cz - halfD,
      maxZ: cz + halfD,
      yStart,
      yEnd,
      axis,
    });
  }

  addWallWithOpening(cx, yBottom, cz, length, height, thickness, axis, openingType, color, pbr, metalness = 0.08) {
    if (openingType === 'solid') {
      const w = axis === 'x' ? length : thickness;
      const d = axis === 'x' ? thickness : length;
      this.addBoxAtY(cx, yBottom, cz, w, height, d, color, { pbr, metalness });
      return;
    }

    const openW = openingType === 'door' ? Math.min(2.6, length * 0.36) : Math.min(2.4, length * 0.36);
    const sideLen = (length - openW) / 2;
    const dirX = axis === 'x' ? 1 : 0;
    const dirZ = axis === 'z' ? 1 : 0;
    const offset = openW / 2 + sideLen / 2;

    [-1, 1].forEach((sign) => {
      const px = cx + dirX * offset * sign;
      const pz = cz + dirZ * offset * sign;
      const w = axis === 'x' ? sideLen : thickness;
      const d = axis === 'x' ? thickness : sideLen;
      this.addBoxAtY(px, yBottom, pz, w, height, d, color, { pbr, metalness });
    });

    if (openingType === 'door') {
      const lintelH = Math.max(0.4, height - 2.6);
      const w = axis === 'x' ? openW : thickness;
      const d = axis === 'x' ? thickness : openW;
      this.addBoxAtY(cx, yBottom + 2.6, cz, w, lintelH, d, color, { pbr, metalness });
    } else if (openingType === 'window') {
      const w = axis === 'x' ? openW : thickness;
      const d = axis === 'x' ? thickness : openW;
      this.addBoxAtY(cx, yBottom, cz, w, 1.05, d, color, { pbr, metalness });
      // Window sill trim in dark wood/steel
      const sillW = axis === 'x' ? openW + 0.2 : thickness + 0.14;
      const sillD = axis === 'x' ? thickness + 0.14 : openW + 0.2;
      this.addBoxAtY(cx, yBottom + 1.02, cz, sillW, 0.08, sillD, 0x3b2c22, { collide: false });
      if (height > 2.55) {
        this.addBoxAtY(cx, yBottom + 2.45, cz, w, height - 2.45, d, color, { pbr, metalness });
      }
    }
  }

  buildRoofCone(x, y, z, radius, height, color) {
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(radius, height, 4),
      this.getPooledMat(color, this.textures.roofTiles, 0.06, 0.68, 0)
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.set(x, y, z);
    roof.castShadow = true;
    roof.receiveShadow = true;
    this.group.add(roof);
  }

  buildEnterableHouse(x, z, w, d, wallColor, roofColor, hasSecondFloor = false) {
    const gy = getTerrainHeight(x, z);
    const floorY = gy + 0.28;
    const wallH = 3.5;
    const t = 0.36;

    // Polished reflective concrete floor slab
    this.addBoxAtY(x, gy - 0.3, z, w + 0.4, 0.58, d + 0.4, 0x7c828a, {
      pbr: this.textures.floor,
      roughness: 0.45,
      metalness: 0.18,
      clearcoat: 0.35,
      walkable: true,
      collide: false,
    });

    this.addWallWithOpening(x, floorY, z + d / 2 - t / 2, w, wallH, t, 'x', 'door', wallColor, this.textures.concrete);
    this.addWallWithOpening(x, floorY, z - d / 2 + t / 2, w, wallH, t, 'x', 'door', wallColor, this.textures.concrete);
    this.addWallWithOpening(x - w / 2 + t / 2, floorY, z, d - t * 2, wallH, t, 'z', 'window', wallColor, this.textures.concrete);
    this.addWallWithOpening(x + w / 2 - t / 2, floorY, z, d - t * 2, wallH, t, 'z', 'window', wallColor, this.textures.concrete);

    // Interior crate + barrel
    this.addBoxAtY(x - w * 0.18, floorY, z + d * 0.1, 1.5, 1.15, 1.5, 0xc2905c, {
      pbr: this.textures.wood,
      walkable: true,
    });
    this.addBarrel(x + w * 0.26, floorY, z + d * 0.22, 0xb71c1c);

    this.lootSpots.push({ x: x + w * 0.2, y: floorY, z: z - d * 0.15, priority: 'high' });
    this.lootSpots.push({ x: x - w * 0.2, y: floorY, z: z - d * 0.2, priority: 'normal' });

    if (hasSecondFloor) {
      const floor2Y = floorY + wallH;
      this.addInteriorLamp(x, floor2Y - 0.32, z, 5.0, 14, 0xffd6a0);

      this.addBoxAtY(x, floor2Y - 0.25, z, w + 0.8, 0.32, d + 0.8, 0x7c828a, {
        pbr: this.textures.floor,
        roughness: 0.48,
        clearcoat: 0.3,
        walkable: true,
        collide: false,
      });

      const stairX = x + w / 2 + 1.25;
      this.addBoxAtY(stairX, floor2Y - 0.25, z - d / 2 + 1.2, 2.1, 0.32, 2.4, 0x737880, {
        pbr: this.textures.concrete,
        walkable: true,
        collide: false,
      });
      this.addRamp(stairX, z + 1.2, 2.0, d - 1.2, gy, floor2Y + 0.05, 'z', 0x7f858d);

      const pH = 1.05;
      this.addWallWithOpening(x, floor2Y + 0.07, z + d / 2 - t / 2, w, pH, t, 'x', 'door', wallColor, this.textures.concrete);
      this.addWallWithOpening(x, floor2Y + 0.07, z - d / 2 + t / 2, w, pH, t, 'x', 'door', wallColor, this.textures.concrete);
      this.addBoxAtY(x - w / 2 + t / 2, floor2Y + 0.07, z, t, pH, d - 1.0, wallColor, { pbr: this.textures.concrete });
      this.addBoxAtY(x + w / 2 - t / 2, floor2Y + 0.07, z + 1.4, t, pH, d * 0.45, wallColor, { pbr: this.textures.concrete });

      const roofBaseY = floor2Y + 3.2;
      [
        [x - w / 2 + 0.4, z - d / 2 + 0.4],
        [x + w / 2 - 0.4, z - d / 2 + 0.4],
        [x - w / 2 + 0.4, z + d / 2 - 0.4],
        [x + w / 2 - 0.4, z + d / 2 - 0.4],
      ].forEach(([px, pz]) => {
        this.addBoxAtY(px, floor2Y, pz, 0.45, 3.2, 0.45, 0x5c4738, { pbr: this.textures.wood });
      });
      this.buildRoofCone(x, roofBaseY + 1.4, z, Math.max(w, d) * 0.82, 2.8, roofColor);
      this.lootSpots.push({ x, y: floor2Y + 0.08, z, priority: 'high' });
    } else {
      this.buildRoofCone(x, floorY + wallH + 1.35, z, Math.max(w, d) * 0.82, 2.7, roofColor);
    }
  }

  buildHangar(x, z, w = 16, d = 22, color = 0x455a64) {
    const gy = getTerrainHeight(x, z);
    const floorY = gy + 0.25;
    const h = 6.2;
    const t = 0.45;

    // Glossy Industrial Concrete Floor catching sky/lamp reflections!
    this.addBoxAtY(x, gy - 0.3, z, w, 0.55, d, 0x676f78, {
      pbr: this.textures.floor,
      roughness: 0.38,
      metalness: 0.22,
      clearcoat: 0.45,
      walkable: true,
      collide: false,
    });

    this.addWallWithOpening(x - w / 2 + t / 2, floorY, z, d, h, t, 'z', 'door', color, this.textures.metal, 0.58);
    this.addWallWithOpening(x + w / 2 - t / 2, floorY, z, d, h, t, 'z', 'door', color, this.textures.metal, 0.58);

    const gateW = w * 0.52;
    const sideW = (w - gateW) / 2;
    [z - d / 2 + t / 2, z + d / 2 - t / 2].forEach((wz) => {
      this.addBoxAtY(x - gateW / 2 - sideW / 2, floorY, wz, sideW, h, t, color, { pbr: this.textures.metal, metalness: 0.58, roughness: 0.4 });
      this.addBoxAtY(x + gateW / 2 + sideW / 2, floorY, wz, sideW, h, t, color, { pbr: this.textures.metal, metalness: 0.58, roughness: 0.4 });
      this.addBoxAtY(x, floorY + 3.8, wz, gateW, h - 3.8, t, 0x2f3b44, { pbr: this.textures.metal, metalness: 0.62, roughness: 0.38 });
    });

    this.addBoxAtY(x, floorY + h, z, w + 0.8, 0.4, d + 0.8, 0x37474f, {
      pbr: this.textures.metal,
      metalness: 0.6,
      roughness: 0.38,
      collide: false,
    });

    // Overhead industrial floodlights inside hangar
    this.addInteriorLamp(x, floorY + h - 0.15, z - 4.5, 9.0, 22, 0xd8f0ff);
    this.addInteriorLamp(x, floorY + h - 0.15, z + 4.5, 9.0, 22, 0xd8f0ff);

    const mezY = floorY + 2.8;
    this.addBoxAtY(x - w * 0.26, mezY - 0.22, z - d * 0.2, w * 0.4, 0.25, d * 0.45, 0x607d8b, {
      pbr: this.textures.metal,
      metalness: 0.6,
      roughness: 0.35,
      walkable: true,
      collide: false,
    });
    this.addRamp(x - w * 0.26, z + d * 0.16, 2.2, 5.2, floorY, mezY + 0.03, 'z', 0x546e7a);

    this.addBoxAtY(x + 2.5, floorY, z - 3.5, 2.4, 1.6, 2.4, 0xc2905c, { pbr: this.textures.wood, walkable: true });
    this.addBoxAtY(x + 2.8, floorY, z + 3.5, 2.2, 2.2, 2.2, 0xc83a2b, { pbr: this.textures.metal, metalness: 0.58, roughness: 0.38, clearcoat: 0.3, walkable: true });
    this.addBoxAtY(x - 1.5, floorY, z + 5.0, 1.8, 1.3, 1.8, 0xb88652, { pbr: this.textures.wood, walkable: true });
    this.addBarrel(x + 4.4, floorY, z - 1.2, 0x1565c0);
    this.addBarrel(x + 4.4, floorY, z - 2.3, 0xc62828);

    this.lootSpots.push({ x: x + 2.5, y: floorY, z, priority: 'high' });
    this.lootSpots.push({ x: x - 2.0, y: floorY, z: z - 4.0, priority: 'normal' });
    this.lootSpots.push({ x: x - w * 0.26, y: mezY + 0.03, z: z - d * 0.22, priority: 'high' });
  }

  buildOpenContainer(x, z, color = 0xc83a2b, openAxis = 'z') {
    const gy = getTerrainHeight(x, z);
    const floorY = gy + 0.2;
    const w = openAxis === 'z' ? 3.8 : 8.5;
    const d = openAxis === 'z' ? 8.5 : 3.8;
    const h = 3.2;
    const t = 0.22;

    const opts = { pbr: this.textures.metal, metalness: 0.62, roughness: 0.36, clearcoat: 0.28 };
    this.addBoxAtY(x, gy - 0.2, z, w, 0.4, d, color, { ...opts, walkable: true, collide: false });
    this.addBoxAtY(x, floorY + h, z, w, 0.25, d, color, { ...opts, walkable: true, collide: false });

    if (openAxis === 'z') {
      this.addBoxAtY(x - w / 2 + t / 2, floorY, z, t, h, d, color, opts);
      this.addBoxAtY(x + w / 2 - t / 2, floorY, z, t, h, d, color, opts);
      this.addBoxAtY(x, floorY, z - d / 2 + t / 2, w, h, t, color, opts);
    } else {
      this.addBoxAtY(x, floorY, z - d / 2 + t / 2, w, h, t, color, opts);
      this.addBoxAtY(x, floorY, z + d / 2 - t / 2, w, h, t, color, opts);
      this.addBoxAtY(x - w / 2 + t / 2, floorY, z, t, h, d, color, opts);
    }

    this.lootSpots.push({ x, y: floorY, z, priority: 'high' });
  }

  buildWatchtower(x, z) {
    const gy = getTerrainHeight(x, z);
    const platY = gy + 2.3;
    [
      [x - 1.8, z - 1.8],
      [x + 1.8, z - 1.8],
      [x - 1.8, z + 1.8],
      [x + 1.8, z + 1.8],
    ].forEach(([px, pz]) => {
      this.addBoxAtY(px, gy - 0.3, pz, 0.45, 2.6, 0.45, 0x6b523d, { pbr: this.textures.wood });
    });

    this.addBoxAtY(x, platY - 0.25, z, 4.4, 0.3, 4.4, 0x7a7e85, {
      pbr: this.textures.floor,
      walkable: true,
      collide: false,
    });
    this.addRamp(x, z + 4.1, 1.8, 3.8, gy, platY + 0.05, 'z', 0x8b6a45);

    this.addBoxAtY(x, platY + 0.05, z - 2.0, 4.4, 1.05, 0.3, 0x8e959c, { pbr: this.textures.concrete });
    this.addBoxAtY(x - 2.0, platY + 0.05, z, 0.3, 1.05, 4.0, 0x8e959c, { pbr: this.textures.concrete });
    this.addBoxAtY(x + 2.0, platY + 0.05, z, 0.3, 1.05, 4.0, 0x8e959c, { pbr: this.textures.concrete });

    [
      [x - 1.9, z - 1.9],
      [x + 1.9, z - 1.9],
      [x - 1.9, z + 1.9],
      [x + 1.9, z + 1.9],
    ].forEach(([px, pz]) => {
      this.addBoxAtY(px, platY, pz, 0.28, 2.6, 0.28, 0x4b535d, { pbr: this.textures.metal, metalness: 0.6 });
    });
    this.buildRoofCone(x, platY + 3.4, z, 3.6, 1.6, 0x7c2921);
    this.lootSpots.push({ x, y: platY + 0.05, z, priority: 'high' });
  }

  buildClockTower() {
    const gy = getTerrainHeight(0, 0);
    const floor1Y = gy + 0.25;
    const floor2Y = floor1Y + 4.4;

    this.addBoxAtY(0, gy - 0.3, 0, 14, 0.55, 14, 0x9c9284, {
      pbr: this.textures.floor,
      roughness: 0.42,
      clearcoat: 0.35,
      walkable: true,
      collide: false,
    });

    // Warm golden hall illumination inside Clock Tower arches
    this.addInteriorLamp(0, floor2Y - 0.45, 0, 8.5, 18, 0xffcc80);

    // 4 Carved Stone Archway Pillars
    [
      [-5.5, -5.5],
      [5.5, -5.5],
      [-5.5, 5.5],
      [5.5, 5.5],
    ].forEach(([px, pz]) => {
      this.addBoxAtY(px, floor1Y, pz, 2.2, 4.4, 2.2, 0xd4c2a4, { pbr: this.textures.stone, roughness: 0.72 });
    });

    this.addBoxAtY(0, floor2Y - 0.35, 0, 14.4, 0.4, 14.4, 0x806d58, {
      pbr: this.textures.stone,
      walkable: true,
      collide: false,
    });

    this.addBoxAtY(8.4, floor2Y - 0.35, -4.5, 2.4, 0.4, 3.0, 0x806d58, {
      pbr: this.textures.stone,
      walkable: true,
      collide: false,
    });
    this.addRamp(8.4, 1.5, 2.3, 9.0, gy, floor2Y + 0.05, 'z', 0x9c907e);

    this.addWallWithOpening(0, floor2Y + 0.05, -6.9, 14, 1.15, 0.4, 'x', 'door', 0xbca68a, this.textures.stone);
    this.addWallWithOpening(0, floor2Y + 0.05, 6.9, 14, 1.15, 0.4, 'x', 'door', 0xbca68a, this.textures.stone);
    this.addWallWithOpening(-6.9, floor2Y + 0.05, 0, 13.2, 1.15, 0.4, 'z', 'door', 0xbca68a, this.textures.stone);

    // Carved Stone Clock Shaft
    this.addBoxAtY(0, floor2Y, 0, 6.4, 13.5, 6.4, 0xd6c3a5, { pbr: this.textures.stone, roughness: 0.7 });

    // 4 Illuminated Monumental Clocks with Clearcoat Glass & Brass Trim
    const clockMat = new THREE.MeshPhysicalMaterial({
      map: this.textures.clockMap,
      emissive: 0xffe4b5,
      emissiveIntensity: 0.45,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    const brassMat = new THREE.MeshPhysicalMaterial({
      color: 0xd4a028,
      metalness: 0.92,
      roughness: 0.22,
      clearcoat: 0.8,
    });
    [
      [0, 3.26, 0],
      [0, -3.26, Math.PI],
      [3.26, 0, Math.PI / 2],
      [-3.26, 0, -Math.PI / 2],
    ].forEach(([ox, oz, ry]) => {
      const face = new THREE.Mesh(new THREE.CircleGeometry(1.55, 32), clockMat);
      face.position.set(ox, floor2Y + 10.2, oz);
      face.rotation.y = ry;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(1.58, 0.1, 10, 32), brassMat);
      rim.position.copy(face.position);
      rim.rotation.y = ry;
      this.group.add(face, rim);
    });

    this.buildRoofCone(0, floor2Y + 16.4, 0, 5.8, 5.8, 0x7c2921);

    this.lootSpots.push({ x: 0, y: floor1Y, z: 0, priority: 'high' });
    this.lootSpots.push({ x: -3.2, y: floor1Y, z: 2.5, priority: 'normal' });
    this.lootSpots.push({ x: 0, y: floor2Y + 0.05, z: 4.8, priority: 'high' });
    this.lootSpots.push({ x: -4.8, y: floor2Y + 0.05, z: 0, priority: 'high' });

    this.addBoxAtY(-17, getTerrainHeight(-17, 12) - 0.2, 12, 7, 2.6, 1.1, 0x8c929a, { pbr: this.textures.concrete });
    this.addBoxAtY(17, getTerrainHeight(17, -12) - 0.2, -12, 7, 2.6, 1.1, 0x8c929a, { pbr: this.textures.concrete });
    this.addBoxAtY(13, getTerrainHeight(13, 14) - 0.2, 14, 3.4, 2.2, 2.8, 0xc2905c, { pbr: this.textures.wood, walkable: true });
    this.buildWatchtower(-22, -20);
  }

  buildPOIs() {
    this.buildClockTower();

    // PEAK
    this.buildEnterableHouse(-85, -75, 13, 10, 0xe2d8ca, 0x8f2c24, true);
    this.buildEnterableHouse(-106, -62, 9.5, 8.5, 0xd4c7b4, 0x5c3d2e, false);
    this.buildEnterableHouse(-70, -96, 9, 8, 0xd9cbb8, 0x456b48, false);
    this.buildWatchtower(-62, -62);

    // POCHINOK
    this.buildEnterableHouse(95, -65, 10, 8.5, 0xdfb182, 0x8f3a2b, true);
    this.buildEnterableHouse(114, -50, 9, 8, 0xd1bd98, 0x456b48, false);
    this.buildEnterableHouse(78, -48, 9.5, 8.5, 0xd8c7aa, 0x7a4b2a, false);
    this.buildOpenContainer(95, -42, 0x266ab5, 'x');

    // MILL / HANGAR
    this.buildHangar(-75, 95, 16, 22, 0x455a64);
    this.buildOpenContainer(-96, 84, 0xc83a2b, 'z');
    this.buildOpenContainer(-96, 104, 0x266ab5, 'z');
    this.buildOpenContainer(-56, 108, 0xdfa228, 'x');
    this.buildWatchtower(-54, 78);

    // OBSERVATORY
    this.buildEnterableHouse(85, 85, 12, 11, 0xd8e0e6, 0x3b4d5e, true);
    this.buildHangar(106, 62, 12, 15, 0x546e7a);
    this.buildOpenContainer(66, 92, 0xc83a2b, 'x');

    // Outskirts houses & roadside watchtowers
    this.buildEnterableHouse(-125, 18, 9, 8, 0xd9cbb8, 0x8f3a2b, false);
    this.buildEnterableHouse(125, 18, 9, 8, 0xd4c7b4, 0x456b48, false);
    this.buildEnterableHouse(12, -125, 9.5, 8.5, 0xdfb182, 0x7a4b2a, true);
    this.buildEnterableHouse(-12, 125, 9.5, 8.5, 0xe2d8ca, 0x8f2c24, false);

    this.buildWatchtower(42, 6);
    this.buildWatchtower(-42, -6);

    for (let i = -140; i <= 140; i += 45) {
      if (Math.abs(i) < 28) continue;
      this.addBoxAtY(i, getTerrainHeight(i, 6.5) - 0.2, 6.5, 3.4, 1.5, 1.0, 0x868c94, { pbr: this.textures.concrete });
      this.addBoxAtY(-6.5, getTerrainHeight(-6.5, i) - 0.2, i, 1.0, 1.5, 3.4, 0x868c94, { pbr: this.textures.concrete });
    }
  }

  buildNature() {
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x6b4b30,
      map: this.textures.bark.map,
      normalMap: this.textures.bark.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughness: 0.92,
    });
    const leafMat1 = new THREE.MeshStandardMaterial({
      color: 0x2c6c30,
      normalMap: this.textures.terrain.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.78,
    });
    const leafMat2 = new THREE.MeshStandardMaterial({
      color: 0x3d853a,
      normalMap: this.textures.terrain.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.76,
    });
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x7a8088,
      map: this.textures.concrete.map,
      normalMap: this.textures.concrete.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughnessMap: this.textures.concrete.roughnessMap,
      roughness: 0.85,
    });

    const rand = mulberry32(42);
    const dummy = new THREE.Object3D();

    // Collect tree transforms first -> render all trees in just 3 InstancedMeshes!
    const treeTransforms = [];
    for (let i = 0; i < 85; i++) {
      const angle = rand() * Math.PI * 2;
      const dist = 28 + rand() * (MAP_HALF - 62);
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      if (Math.abs(x) < 10 || Math.abs(z) < 10) continue;

      let nearPoi = false;
      for (const p of POIS) {
        if (Math.hypot(x - p.x, z - p.z) < 26) nearPoi = true;
      }
      if (nearPoi) continue;

      const y = getTerrainHeight(x, z);
      if (y < 0.6) continue;

      const scale = 0.85 + rand() * 0.55;
      treeTransforms.push({ x, y, z, scale });
      this.colliders.push({
        minX: x - 0.55,
        maxX: x + 0.55,
        minZ: z - 0.55,
        maxZ: z + 0.55,
        minY: y,
        maxY: y + 4.5,
      });
    }

    if (treeTransforms.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.48, 4.4, 8);
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeTransforms.length);
      trunkInst.castShadow = true;
      trunkInst.receiveShadow = true;

      const crownGeo = new THREE.IcosahedronGeometry(1, 1);
      const crownInst1 = new THREE.InstancedMesh(crownGeo, leafMat1, treeTransforms.length);
      crownInst1.castShadow = true;
      crownInst1.receiveShadow = true;

      const crownInst2 = new THREE.InstancedMesh(crownGeo, leafMat2, treeTransforms.length * 2);
      crownInst2.castShadow = true;
      crownInst2.receiveShadow = true;

      treeTransforms.forEach((t, idx) => {
        dummy.position.set(t.x, t.y + 2.2 * t.scale, t.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(t.scale, t.scale, t.scale);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(t.x, t.y + 5.2 * t.scale, t.z);
        dummy.scale.setScalar(2.35 * t.scale);
        dummy.updateMatrix();
        crownInst1.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(t.x - 1.15 * t.scale, t.y + 4.4 * t.scale, t.z + 0.7 * t.scale);
        dummy.scale.setScalar(1.7 * t.scale);
        dummy.updateMatrix();
        crownInst2.setMatrixAt(idx * 2, dummy.matrix);

        dummy.position.set(t.x + 1.15 * t.scale, t.y + 4.5 * t.scale, t.z - 0.6 * t.scale);
        dummy.scale.setScalar(1.78 * t.scale);
        dummy.updateMatrix();
        crownInst2.setMatrixAt(idx * 2 + 1, dummy.matrix);
      });

      this.group.add(trunkInst, crownInst1, crownInst2);
      this.raycastTargets.push(trunkInst);
    }

    // Batch 110 Bushes into 1 InstancedMesh!
    const bushTransforms = [];
    for (let i = 0; i < 110; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = 14 + rand() * (MAP_HALF - 52);
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist;
      const y = getTerrainHeight(x, z);
      if (y < 0.8) continue;
      bushTransforms.push({ x, y, z, r: 0.65 + rand() * 0.5 });
    }
    if (bushTransforms.length > 0) {
      const bushInst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), leafMat2, bushTransforms.length);
      bushInst.receiveShadow = true;
      bushTransforms.forEach((b, idx) => {
        dummy.position.set(b.x, b.y + 0.25, b.z);
        dummy.rotation.set(0, idx * 0.7, 0);
        dummy.scale.set(b.r * 1.3, b.r * 0.68, b.r * 1.3);
        dummy.updateMatrix();
        bushInst.setMatrixAt(idx, dummy.matrix);
      });
      this.group.add(bushInst);
    }

    // Batch 45 Tactical Boulders into 1 InstancedMesh (supports raycasting!)
    const rockTransforms = [];
    for (let i = 0; i < 45; i++) {
      const angle = rand() * Math.PI * 2;
      const dist = 24 + rand() * (MAP_HALF - 54);
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      let nearPoi = false;
      for (const p of POIS) {
        if (Math.hypot(x - p.x, z - p.z) < 26) nearPoi = true;
      }
      if (nearPoi) continue;
      const y = getTerrainHeight(x, z);
      if (y < 0.4) continue;
      const r = 1.4 + rand() * 1.7;
      rockTransforms.push({ x, y, z, r, rx: rand(), ry: rand(), rz: rand() });
      this.colliders.push({
        minX: x - r * 0.9,
        maxX: x + r * 0.9,
        minZ: z - r * 0.9,
        maxZ: z + r * 0.9,
        minY: y,
        maxY: y + r * 1.3,
      });
    }
    if (rockTransforms.length > 0) {
      const rockInst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 1), rockMat, rockTransforms.length);
      rockInst.castShadow = true;
      rockInst.receiveShadow = true;
      rockTransforms.forEach((rk, idx) => {
        dummy.position.set(rk.x, rk.y + rk.r * 0.45, rk.z);
        dummy.rotation.set(rk.rx, rk.ry, rk.rz);
        dummy.scale.set(rk.r * 1.15, rk.r * 0.85, rk.r);
        dummy.updateMatrix();
        rockInst.setMatrixAt(idx, dummy.matrix);
      });
      this.group.add(rockInst);
      this.raycastTargets.push(rockInst);
    }
  }

  buildZoneWall() {
    const geo = new THREE.CylinderGeometry(1, 1, 95, 72, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x00b0ff,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.zoneMesh = new THREE.Mesh(geo, mat);
    this.zoneMesh.position.set(0, 38, 0);
    this.zoneMesh.scale.set(this.zoneRadius, 1, this.zoneRadius);
    this.group.add(this.zoneMesh);
  }

  buildPlane() {
    // AAA PBR Military C-130 with Riveted Aluminum Hull, Glass Cockpit, Motion-Blur Prop Discs & Wingtip Contrails!
    const plane = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x4b5868,
      map: this.textures.aircraftHull.map,
      normalMap: this.textures.aircraftHull.normalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: this.textures.aircraftHull.roughnessMap,
      metalness: 0.78,
      roughness: 0.3,
    });
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0x3b4554,
      map: this.textures.aircraftHull.map,
      normalMap: this.textures.aircraftHull.normalMap,
      metalness: 0.74,
      roughness: 0.34,
    });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xff9800,
      emissive: 0xff6a00,
      emissiveIntensity: 0.45,
      roughness: 0.28,
      metalness: 0.35,
    });
    const cockpitMat = new THREE.MeshStandardMaterial({
      color: 0x0a1c2e,
      metalness: 0.95,
      roughness: 0.06,
    });

    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 15, 24), hullMat);
    fuselage.rotation.x = Math.PI / 2;
    const nose = new THREE.Mesh(new THREE.SphereGeometry(1.75, 24, 16), hullMat);
    nose.scale.set(1, 0.95, 1.8);
    nose.position.set(0, -0.1, 7.5);
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.85, 1.8), cockpitMat);
    windshield.position.set(0, 0.72, 8.2);
    windshield.rotation.x = 0.32;

    const tailCone = new THREE.Mesh(new THREE.ConeGeometry(1.72, 6.2, 24), hullMat);
    tailCone.rotation.x = -Math.PI / 2;
    tailCone.position.set(0, 0.35, -10.5);

    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(1.78, 1.78, 11, 24, 1, true), stripeMat);
    stripe.rotation.x = Math.PI / 2;
    stripe.position.set(0, 0, -0.5);

    const wing = new THREE.Mesh(new THREE.BoxGeometry(26, 0.45, 4.4), wingMat);
    wing.position.set(0, 1.35, 0.5);
    const wingTipL = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 12), new THREE.MeshBasicMaterial({ color: 0xff2e4c }));
    wingTipL.position.set(-13, 1.35, 0.5);
    const wingTipR = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 12), new THREE.MeshBasicMaterial({ color: 0x22e58a }));
    wingTipR.position.set(13, 1.35, 0.5);

    // Subtle atmospheric wingtip contrails
    const contrailMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false });
    [-12.8, 12.8].forEach((cx) => {
      const trail = new THREE.Mesh(new THREE.ConeGeometry(0.9, 32, 8, 1, true), contrailMat);
      trail.rotation.x = Math.PI / 2;
      trail.position.set(cx, 1.35, -16);
      plane.add(trail);
    });

    this.propellers = [];
    const propMat = new THREE.MeshPhysicalMaterial({ color: 0x111418, metalness: 0.85, roughness: 0.25 });
    const discMat = new THREE.MeshBasicMaterial({ color: 0xdfe8f0, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
    [-9.2, -5.2, 5.2, 9.2].forEach((ex) => {
      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.48, 3.0, 16), hullMat);
      nacelle.rotation.x = Math.PI / 2;
      nacelle.position.set(ex, 0.95, 1.6);
      const propGroup = new THREE.Group();
      propGroup.position.set(ex, 0.95, 3.2);
      const blade1 = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 0.05), propMat);
      const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.6, 0.05), propMat);
      const blurDisc = new THREE.Mesh(new THREE.CircleGeometry(1.3, 20), discMat);
      propGroup.add(blade1, blade2, blurDisc);
      plane.add(nacelle, propGroup);
      this.propellers.push(propGroup);
    });

    const hStab = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.35, 2.4), wingMat);
    hStab.position.set(0, 1.3, -10.5);
    const vFin = new THREE.Mesh(new THREE.BoxGeometry(0.42, 4.5, 3.2), stripeMat);
    vFin.position.set(0, 3.4, -10.4);
    vFin.rotation.x = -0.25;

    const rampGlow = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 1.1, 0.6),
      new THREE.MeshBasicMaterial({ color: 0xffaa00 })
    );
    rampGlow.position.set(0, -0.8, -7.8);

    plane.add(fuselage, nose, windshield, tailCone, stripe, wing, wingTipL, wingTipR, hStab, vFin, rampGlow);
    plane.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    plane.position.set(-28, 36, -55);
    plane.lookAt(45, 36, -30);
    this.planeMesh = plane;
    this.group.add(plane);
  }

  resetMatch(seed = Math.floor(Math.random() * 1000000), planeAngle = Math.random() * Math.PI * 2) {
    for (const item of this.lootItems) {
      if (item.mesh) this.group.remove(item.mesh);
    }
    this.lootItems = [];

    for (const gw of this.glooWalls) {
      this.group.remove(gw.mesh);
      const rIdx = this.raycastTargets.indexOf(gw.mesh);
      if (rIdx >= 0) this.raycastTargets.splice(rIdx, 1);
      const cIdx = this.colliders.indexOf(gw.collider);
      if (cIdx >= 0) this.colliders.splice(cIdx, 1);
    }
    this.glooWalls = [];

    const rand = mulberry32(seed);

    this.planePos.set(Math.cos(planeAngle) * -230, 108, Math.sin(planeAngle) * -230);
    const exit = new THREE.Vector3(Math.cos(planeAngle) * 230, 108, Math.sin(planeAngle) * 230);
    this.planeDir.copy(exit).sub(this.planePos).normalize();
    this.planeMesh.position.copy(this.planePos);
    this.planeMesh.lookAt(exit);
    this.planeMesh.visible = true;

    this.zoneCenter.set(0, 0);
    this.zoneRadius = 210;
    this.targetCenter.set((rand() - 0.5) * 60, (rand() - 0.5) * 60);
    this.targetRadius = 135;
    this.zonePhase = 1;
    this.zoneState = 'WAIT';
    this.zoneTimer = 30;
    this.zoneDamagePerSec = 4;
    this.updateZoneMesh();

    this.spawnInitialLoot(rand);
  }

  updateZoneMesh() {
    this.zoneMesh.position.set(this.zoneCenter.x, 38, this.zoneCenter.y);
    this.zoneMesh.scale.set(Math.max(1, this.zoneRadius), 1, Math.max(1, this.zoneRadius));
  }

  updateZone(dt, randFn = Math.random) {
    this.zoneTimer -= dt;
    if (this.zoneState === 'WAIT') {
      if (this.zoneTimer <= 0) {
        this.zoneState = 'SHRINK';
        this.zoneTimer = 28;
      }
    } else {
      const shrinkSpeed = Math.min(1, dt / Math.max(1, this.zoneTimer + dt));
      this.zoneCenter.lerp(this.targetCenter, shrinkSpeed);
      this.zoneRadius += (this.targetRadius - this.zoneRadius) * shrinkSpeed;
      this.updateZoneMesh();

      if (this.zoneTimer <= 0) {
        this.zoneCenter.copy(this.targetCenter);
        this.zoneRadius = this.targetRadius;
        this.zonePhase++;
        this.zoneState = 'WAIT';
        this.zoneTimer = Math.max(14, 26 - this.zonePhase * 3);
        this.zoneDamagePerSec = 4 + this.zonePhase * 4;
        const nextR = Math.max(14, this.zoneRadius * 0.55);
        const offsetMax = Math.max(0, this.zoneRadius - nextR - 5);
        const ang = randFn() * Math.PI * 2;
        const d = randFn() * offsetMax * 0.65;
        this.targetCenter.set(
          this.zoneCenter.x + Math.cos(ang) * d,
          this.zoneCenter.y + Math.sin(ang) * d
        );
        this.targetRadius = nextR;
      }
    }
  }

  isInsideZone(x, z) {
    return Math.hypot(x - this.zoneCenter.x, z - this.zoneCenter.y) <= this.zoneRadius;
  }

  spawnLootItem(type, subType, amount, x, z, customId = null, floorYOverride = null) {
    const baseGround = floorYOverride !== null ? floorYOverride : getTerrainHeight(x, z);
    const y = baseGround + 0.45;
    let color = 0xffffff;
    if (type === 'weapon') {
      color =
        subType === 'awm'
          ? 0xab47bc
          : subType === 'scar'
          ? 0x4caf50
          : subType === 'm4a1'
          ? 0x29b6f6
          : subType === 'katana'
          ? 0x00e5ff
          : subType === 'm1887'
          ? 0xff3d57
          : 0xffb300;
    } else if (type === 'medkit') {
      color = 0x22e58a;
    } else if (type === 'gloowall') {
      color = 0x00e5ff;
    } else if (type === 'helmet' || type === 'vest') {
      color = subType >= 3 ? 0xffc400 : subType === 2 ? 0x29b6f6 : 0xb0bec5;
    } else if (type === 'ammo') {
      color = 0xffd54f;
    }

    const holder = new THREE.Group();
    let itemMat = this.lootMatCache.get(color);
    if (!itemMat) {
      itemMat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.65,
        metalness: 0.72,
        roughness: 0.18,
      });
      this.lootMatCache.set(color, itemMat);
    }

    if (type === 'weapon') {
      const gun = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.22, 0.18), itemMat);
      const stock = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.28, 0.14), itemMat);
      stock.position.set(-0.35, -0.08, 0);
      holder.add(gun, stock);
    } else if (type === 'medkit') {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.38, 0.45),
        new THREE.MeshPhysicalMaterial({ color: 0xf4f7fa, roughness: 0.22, clearcoat: 0.7 })
      );
      const cross1 = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.47), itemMat);
      const cross2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.47), itemMat);
      holder.add(box, cross1, cross2);
    } else if (type === 'gloowall') {
      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.52, 12), itemMat);
      holder.add(core);
    } else if (type === 'helmet') {
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), itemMat);
      holder.add(dome);
    } else if (type === 'vest') {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.46, 0.24), itemMat);
      holder.add(plate);
    } else {
      const gear = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), itemMat);
      holder.add(gear);
    }

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.56, 24),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.38;
    holder.add(ring);

    holder.position.set(x, y, z);
    this.group.add(holder);

    const id = customId || `loot_${this.lootItems.length}_${Math.round(x * 10)}_${Math.round(z * 10)}`;
    const item = {
      id,
      type,
      subType,
      amount,
      x,
      y,
      z,
      mesh: holder,
      active: true,
    };
    this.lootItems.push(item);
    return item;
  }

  spawnInitialLoot(rand) {
    const weaponPool = ['mp40', 'mp40', 'scar', 'm4a1', 'm1887', 'm1887', 'katana', 'awm'];
    let idx = 0;

    for (const spot of this.lootSpots) {
      const w = weaponPool[Math.floor(rand() * weaponPool.length)];
      this.spawnLootItem('weapon', w, 1, spot.x - 0.7, spot.z, `loot_${idx++}`, spot.y);

      const roll = rand();
      if (roll < 0.28) {
        this.spawnLootItem('helmet', rand() < 0.2 ? 3 : rand() < 0.55 ? 2 : 1, 1, spot.x + 0.7, spot.z + 0.4, `loot_${idx++}`, spot.y);
      } else if (roll < 0.56) {
        this.spawnLootItem('vest', rand() < 0.2 ? 3 : rand() < 0.55 ? 2 : 1, 1, spot.x + 0.7, spot.z + 0.4, `loot_${idx++}`, spot.y);
      } else if (roll < 0.78) {
        this.spawnLootItem('medkit', 'medkit', 1, spot.x + 0.7, spot.z + 0.4, `loot_${idx++}`, spot.y);
      } else {
        this.spawnLootItem('gloowall', 'gloowall', 1, spot.x + 0.7, spot.z + 0.4, `loot_${idx++}`, spot.y);
      }
    }

    for (const poi of POIS) {
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + rand() * 0.4;
        const r = 14 + rand() * 18;
        const x = poi.x + Math.cos(ang) * r;
        const z = poi.z + Math.sin(ang) * r;
        const roll = rand();
        if (roll < 0.4) {
          this.spawnLootItem('weapon', weaponPool[Math.floor(rand() * weaponPool.length)], 1, x, z, `loot_${idx++}`);
        } else if (roll < 0.65) {
          this.spawnLootItem('medkit', 'medkit', 1, x, z, `loot_${idx++}`);
        } else if (roll < 0.85) {
          this.spawnLootItem('gloowall', 'gloowall', 1, x, z, `loot_${idx++}`);
        } else {
          this.spawnLootItem(rand() < 0.5 ? 'helmet' : 'vest', rand() < 0.4 ? 2 : 1, 1, x, z, `loot_${idx++}`);
        }
      }
    }
  }

  deployGlooWall(x, z, yaw, customId = null, baseY = null) {
    const dist = 2.8;
    const gx = x + Math.sin(yaw) * dist;
    const gz = z + Math.cos(yaw) * dist;
    const gy = baseY !== null ? baseY : this.getWalkableHeight(gx, gz, getTerrainHeight(gx, gz) + 2);

    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(3.6, 2.7, 0.42),
      new THREE.MeshStandardMaterial({
        map: this.textures.gloo.map,
        normalMap: this.textures.gloo.normalMap,
        normalScale: new THREE.Vector2(1.4, 1.4),
        roughnessMap: this.textures.gloo.roughnessMap,
        color: 0x70f8ff,
        emissive: 0x0088cc,
        emissiveIntensity: 0.65,
        roughness: 0.12,
        metalness: 0.25,
        transparent: true,
        opacity: 0.88,
      })
    );
    mesh.position.set(gx, gy + 1.35, gz);
    mesh.rotation.y = yaw;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.raycastTargets.push(mesh);

    const half = 1.65;
    const collider = {
      minX: gx - half,
      maxX: gx + half,
      minZ: gz - half,
      maxZ: gz + half,
      minY: gy,
      maxY: gy + 2.7,
      isGloo: true,
    };
    this.colliders.push(collider);

    const id = customId || `gloo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const gw = { id, mesh, collider, hp: 320 };
    mesh.userData.glooWall = gw;
    this.glooWalls.push(gw);
    return gw;
  }

  damageGlooWallById(glooId, dmg) {
    const gw = this.glooWalls.find((g) => g.id === glooId);
    if (gw) this.damageGlooWall(gw, dmg);
  }

  damageGlooWall(gw, dmg) {
    gw.hp -= dmg;
    gw.mesh.material.opacity = Math.max(0.32, (gw.hp / 320) * 0.88);
    if (gw.hp <= 0) {
      this.group.remove(gw.mesh);
      const rIdx = this.raycastTargets.indexOf(gw.mesh);
      if (rIdx >= 0) this.raycastTargets.splice(rIdx, 1);
      const cIdx = this.colliders.indexOf(gw.collider);
      if (cIdx >= 0) this.colliders.splice(cIdx, 1);
      const gIdx = this.glooWalls.indexOf(gw);
      if (gIdx >= 0) this.glooWalls.splice(gIdx, 1);
    }
  }

  getWalkableHeight(x, z, feetY = 0) {
    let bestY = getTerrainHeight(x, z);
    const stepUp = 0.85;

    for (const s of this.walkableSurfaces) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      let surfY = s.y;
      if (s.type === 'ramp') {
        const t =
          s.axis === 'z'
            ? (s.maxZ - z) / Math.max(0.01, s.maxZ - s.minZ)
            : (x - s.minX) / Math.max(0.01, s.maxX - s.minX);
        surfY = s.yStart + Math.max(0, Math.min(1, t)) * (s.yEnd - s.yStart);
      }
      if (surfY <= feetY + stepUp && surfY > bestY) {
        bestY = surfY;
      }
    }
    return bestY;
  }

  resolveMovement(x, z, radius = 0.52, charY = 0) {
    let nx = Math.max(-MAP_HALF + 8, Math.min(MAP_HALF - 8, x));
    let nz = Math.max(-MAP_HALF + 8, Math.min(MAP_HALF - 8, z));

    for (const c of this.colliders) {
      const minY = c.minY ?? -10;
      const maxY = c.maxY ?? 999;
      if (charY + 1.55 <= minY + 0.12 || charY >= maxY - 0.25) continue;

      const closestX = Math.max(c.minX, Math.min(nx, c.maxX));
      const closestZ = Math.max(c.minZ, Math.min(nz, c.maxZ));
      const dx = nx - closestX;
      const dz = nz - closestZ;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        const d = Math.sqrt(d2);
        if (d > 0.0001) {
          const push = radius - d;
          nx += (dx / d) * push;
          nz += (dz / d) * push;
        } else {
          nx += radius;
        }
      }
    }
    return { x: nx, z: nz };
  }

  updateEnvironment(time, dt) {
    for (const item of this.lootItems) {
      if (!item.active) continue;
      item.mesh.children.forEach((child, idx) => {
        if (idx === 0) child.rotation.y = time * 2.4;
      });
      item.mesh.position.y = item.y + Math.sin(time * 3 + item.x) * 0.08;
    }

    for (const prop of this.propellers) {
      prop.rotation.z += dt * 36;
    }

    if (this.oceanMat && this.oceanShaderMesh?.visible) {
      this.oceanMat.uniforms.uTime.value = time;
    }

    if (this.dustMotes && this.dustMotes.visible) {
      this.dustMotes.rotation.y = time * 0.012;
    }

    for (const cloud of this.clouds) {
      cloud.position.x += dt * 1.4;
      if (cloud.position.x > 290) cloud.position.x = -290;
    }
  }

  getNearestPOI(x, z) {
    let best = 'BERMUDA';
    let bestDist = 42;
    for (const poi of POIS) {
      const d = Math.hypot(x - poi.x, z - poi.z);
      if (d < bestDist) {
        bestDist = d;
        best = poi.name;
      }
    }
    return best;
  }
}
