import * as THREE from 'three';

function makeCanvas(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }), size };
}

function toTexture(canvas, repeatX = 1, repeatY = 1, isColor = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Fast Sobel filter converting a grayscale height canvas into a tangent-space RGB Normal Map!
function heightToNormalCanvas(heightCanvas, strength = 2.6) {
  const size = heightCanvas.width;
  const srcCtx = heightCanvas.getContext('2d', { willReadFrequently: true });
  const src = srcCtx.getImageData(0, 0, size, size).data;

  const { canvas: outCanvas, ctx: outCtx } = makeCanvas(size);
  const outImg = outCtx.createImageData(size, size);
  const dst = outImg.data;

  const sample = (x, y) => {
    const wx = (x + size) & (size - 1);
    const wy = (y + size) & (size - 1);
    return src[(wy * size + wx) * 4] / 255;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dZ = 1.0;

      const invLen = 1 / Math.hypot(dX, dY, dZ);
      const idx = (y * size + x) * 4;
      dst[idx] = Math.round((-dX * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dY * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dZ * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

// Deterministic fast pseudo-random for reproducible studio PBR maps
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let cachedSuite = null;

export function getTextureSuite() {
  if (cachedSuite) return cachedSuite;

  // 256px PBR maps: 4x faster boot & 4x less VRAM while keeping crisp Sobel normal detail
  const S = 256;

  // =========================================================================
  // 1. TERRAIN DETAIL (Organic soil/grass micro-grain + normal + roughness)
  // =========================================================================
  const terA = makeCanvas(S);
  const terH = makeCanvas(S);
  const terR = makeCanvas(S);
  {
    const rand = rng(101);
    terA.ctx.fillStyle = '#dcdcdc';
    terA.ctx.fillRect(0, 0, S, S);
    terH.ctx.fillStyle = '#808080';
    terH.ctx.fillRect(0, 0, S, S);
    terR.ctx.fillStyle = '#d8d8d8';
    terR.ctx.fillRect(0, 0, S, S);

    // Organic blotches
    for (let i = 0; i < 420; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const r = 10 + rand() * 34;
      const bright = rand() > 0.5 ? 238 : 192;
      const g = terA.ctx.createRadialGradient(x, y, 1, x, y, r);
      g.addColorStop(0, `rgba(${bright},${bright},${bright},0.22)`);
      g.addColorStop(1, 'rgba(215,215,215,0)');
      terA.ctx.fillStyle = g;
      terA.ctx.beginPath();
      terA.ctx.arc(x, y, r, 0, Math.PI * 2);
      terA.ctx.fill();
    }

    // Grass blades / pebbles micro-relief
    for (let i = 0; i < 16000; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const v = 165 + Math.floor(rand() * 88);
      const hv = 80 + Math.floor(rand() * 145);
      terA.ctx.fillStyle = `rgb(${v},${v},${v})`;
      terA.ctx.fillRect(x, y, 2, 4);
      terH.ctx.fillStyle = `rgb(${hv},${hv},${hv})`;
      terH.ctx.fillRect(x, y, 2, 4);
      const rv = 175 + Math.floor(rand() * 70);
      terR.ctx.fillStyle = `rgb(${rv},${rv},${rv})`;
      terR.ctx.fillRect(x, y, 3, 3);
    }
  }
  const terrain = {
    map: toTexture(terA.canvas, 34, 34, true),
    normalMap: toTexture(heightToNormalCanvas(terH.canvas, 2.2), 34, 34, false),
    roughnessMap: toTexture(terR.canvas, 34, 34, false),
  };

  // =========================================================================
  // 2. ARCHITECTURAL CONCRETE / STUCCO (Walls, barriers, interiors)
  // =========================================================================
  const conA = makeCanvas(S);
  const conH = makeCanvas(S);
  const conR = makeCanvas(S);
  {
    const rand = rng(202);
    conA.ctx.fillStyle = '#d4cfc7';
    conA.ctx.fillRect(0, 0, S, S);
    conH.ctx.fillStyle = '#909090';
    conH.ctx.fillRect(0, 0, S, S);
    conR.ctx.fillStyle = '#c8c8c8';
    conR.ctx.fillRect(0, 0, S, S);

    // Subtle weathering & rain streaks
    for (let i = 0; i < 160; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const w = 18 + rand() * 64;
      const h = 30 + rand() * 110;
      const shade = 185 + Math.floor(rand() * 45);
      conA.ctx.fillStyle = `rgba(${shade},${shade - 3},${shade - 6},0.16)`;
      conA.ctx.fillRect(x, y, w, h);
    }
    // Aggregate grain
    for (let i = 0; i < 12000; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const s = 175 + Math.floor(rand() * 65);
      conA.ctx.fillStyle = `rgba(${s},${s - 2},${s - 4},0.4)`;
      conA.ctx.fillRect(x, y, 2, 2);
      const hs = 100 + Math.floor(rand() * 110);
      conH.ctx.fillStyle = `rgb(${hs},${hs},${hs})`;
      conH.ctx.fillRect(x, y, 2, 2);
    }
    // Expansion panel seams & tie-rod holes
    conA.ctx.strokeStyle = 'rgba(35,32,28,0.22)';
    conH.ctx.strokeStyle = '#303030';
    conA.ctx.lineWidth = 3;
    conH.ctx.lineWidth = 4;
    for (let p = 0; p < S; p += 128) {
      conA.ctx.beginPath();
      conA.ctx.moveTo(0, p);
      conA.ctx.lineTo(S, p);
      conA.ctx.moveTo(p, 0);
      conA.ctx.lineTo(p, S);
      conA.ctx.stroke();

      conH.ctx.beginPath();
      conH.ctx.moveTo(0, p);
      conH.ctx.lineTo(S, p);
      conH.ctx.moveTo(p, 0);
      conH.ctx.lineTo(p, S);
      conH.ctx.stroke();
    }
    // Hairline fractures
    conA.ctx.strokeStyle = 'rgba(40,35,30,0.28)';
    conH.ctx.strokeStyle = '#222222';
    conA.ctx.lineWidth = 1.5;
    conH.ctx.lineWidth = 2;
    for (let c = 0; c < 14; c++) {
      let cx = rand() * S;
      let cy = rand() * S;
      conA.ctx.beginPath();
      conH.ctx.beginPath();
      conA.ctx.moveTo(cx, cy);
      conH.ctx.moveTo(cx, cy);
      for (let s = 0; s < 7; s++) {
        cx += (rand() - 0.5) * 26;
        cy += rand() * 22;
        conA.ctx.lineTo(cx, cy);
        conH.ctx.lineTo(cx, cy);
      }
      conA.ctx.stroke();
      conH.ctx.stroke();
    }
  }
  const concrete = {
    map: toTexture(conA.canvas, 2, 2, true),
    normalMap: toTexture(heightToNormalCanvas(conH.canvas, 3.0), 2, 2, false),
    roughnessMap: toTexture(conR.canvas, 2, 2, false),
  };

  // =========================================================================
  // 3. CLOCK TOWER CARVED STONE BLOCKS
  // =========================================================================
  const stA = makeCanvas(S);
  const stH = makeCanvas(S);
  const stR = makeCanvas(S);
  {
    const rand = rng(303);
    stA.ctx.fillStyle = '#5a5248';
    stA.ctx.fillRect(0, 0, S, S);
    stH.ctx.fillStyle = '#252525';
    stH.ctx.fillRect(0, 0, S, S);
    stR.ctx.fillStyle = '#e0e0e0';
    stR.ctx.fillRect(0, 0, S, S);

    const rows = 8;
    const cols = 4;
    const rh = S / rows;
    const cw = S / cols;

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const bx = c * cw + offset + 3;
        const by = r * rh + 3;
        const bw = cw - 6;
        const bh = rh - 6;
        const tone = 185 + Math.floor(rand() * 42);
        stA.ctx.fillStyle = `rgb(${tone},${tone - 10},${tone - 22})`;
        stA.ctx.fillRect(bx, by, bw, bh);

        const hTone = 170 + Math.floor(rand() * 55);
        stH.ctx.fillStyle = `rgb(${hTone},${hTone},${hTone})`;
        stH.ctx.fillRect(bx + 2, by + 2, bw - 4, bh - 4);

        const rTone = 140 + Math.floor(rand() * 80);
        stR.ctx.fillStyle = `rgb(${rTone},${rTone},${rTone})`;
        stR.ctx.fillRect(bx, by, bw, bh);
      }
    }
    for (let i = 0; i < 8000; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const d = rand() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.14)';
      stA.ctx.fillStyle = d;
      stA.ctx.fillRect(x, y, 2, 2);
      stH.ctx.fillStyle = d;
      stH.ctx.fillRect(x, y, 2, 2);
    }
  }
  const stone = {
    map: toTexture(stA.canvas, 2, 3, true),
    normalMap: toTexture(heightToNormalCanvas(stH.canvas, 4.2), 2, 3, false),
    roughnessMap: toTexture(stR.canvas, 2, 3, false),
  };

  // =========================================================================
  // 4. CERAMIC ROOF TILES (Terracotta / Slate overlapping waves)
  // =========================================================================
  const rfA = makeCanvas(S);
  const rfH = makeCanvas(S);
  const rfR = makeCanvas(S);
  {
    const rand = rng(404);
    rfA.ctx.fillStyle = '#c8c8c8';
    rfA.ctx.fillRect(0, 0, S, S);
    rfH.ctx.fillStyle = '#404040';
    rfH.ctx.fillRect(0, 0, S, S);
    rfR.ctx.fillStyle = '#b0b0b0';
    rfR.ctx.fillRect(0, 0, S, S);

    const rows = 12;
    const cols = 16;
    const rh = S / rows;
    const cw = S / cols;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cw;
        const y = r * rh;
        const gradA = rfA.ctx.createLinearGradient(x, y, x + cw, y);
        const shade = 185 + Math.floor(rand() * 48);
        gradA.addColorStop(0, `rgb(${shade - 45},${shade - 45},${shade - 45})`);
        gradA.addColorStop(0.5, `rgb(${shade + 18},${shade + 18},${shade + 18})`);
        gradA.addColorStop(1, `rgb(${shade - 50},${shade - 50},${shade - 50})`);
        rfA.ctx.fillStyle = gradA;
        rfA.ctx.fillRect(x, y, cw, rh - 2);

        // Shadow seam under overlapping tile row
        rfA.ctx.fillStyle = 'rgba(0,0,0,0.42)';
        rfA.ctx.fillRect(x, y + rh - 5, cw, 5);

        const gradH = rfH.ctx.createLinearGradient(x, y, x + cw, y);
        gradH.addColorStop(0, '#555555');
        gradH.addColorStop(0.5, '#f0f0f0');
        gradH.addColorStop(1, '#444444');
        rfH.ctx.fillStyle = gradH;
        rfH.ctx.fillRect(x, y, cw, rh - 3);
      }
    }
  }
  const roofTiles = {
    map: toTexture(rfA.canvas, 3, 3, true),
    normalMap: toTexture(heightToNormalCanvas(rfH.canvas, 4.5), 3, 3, false),
    roughnessMap: toTexture(rfR.canvas, 3, 3, false),
  };

  // =========================================================================
  // 5. CORRUGATED INDUSTRIAL METAL (Hangars & Shipping Containers)
  // =========================================================================
  const mtA = makeCanvas(S);
  const mtH = makeCanvas(S);
  const mtR = makeCanvas(S);
  {
    const rand = rng(505);
    mtA.ctx.fillStyle = '#d4dae0';
    mtA.ctx.fillRect(0, 0, S, S);
    mtH.ctx.fillStyle = '#808080';
    mtH.ctx.fillRect(0, 0, S, S);
    mtR.ctx.fillStyle = '#8a8a8a';
    mtR.ctx.fillRect(0, 0, S, S);

    for (let x = 0; x < S; x += 24) {
      const ga = mtA.ctx.createLinearGradient(x, 0, x + 24, 0);
      ga.addColorStop(0, '#96a0ac');
      ga.addColorStop(0.45, '#f2f6fa');
      ga.addColorStop(1, '#858f9c');
      mtA.ctx.fillStyle = ga;
      mtA.ctx.fillRect(x, 0, 24, S);

      const gh = mtH.ctx.createLinearGradient(x, 0, x + 24, 0);
      gh.addColorStop(0, '#303030');
      gh.addColorStop(0.5, '#f4f4f4');
      gh.addColorStop(1, '#303030');
      mtH.ctx.fillStyle = gh;
      mtH.ctx.fillRect(x, 0, 24, S);
    }
    // Top/bottom steel beams & subtle scratches
    mtA.ctx.fillStyle = 'rgba(0,0,0,0.22)';
    mtA.ctx.fillRect(0, 14, S, 16);
    mtA.ctx.fillRect(0, S - 30, S, 16);
    for (let i = 0; i < 240; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const l = 10 + rand() * 45;
      mtA.ctx.fillStyle = 'rgba(255,255,255,0.25)';
      mtA.ctx.fillRect(x, y, l, 1.5);
      mtR.ctx.fillStyle = '#404040'; // Scratches are shinier raw metal!
      mtR.ctx.fillRect(x, y, l, 2);
    }
  }
  const metal = {
    map: toTexture(mtA.canvas, 2, 1, true),
    normalMap: toTexture(heightToNormalCanvas(mtH.canvas, 4.0), 2, 1, false),
    roughnessMap: toTexture(mtR.canvas, 2, 1, false),
  };

  // =========================================================================
  // 6. C-130 AIRCRAFT RIVETED ALUMINUM HULL
  // =========================================================================
  const acA = makeCanvas(S);
  const acH = makeCanvas(S);
  const acR = makeCanvas(S);
  {
    const rand = rng(606);
    acA.ctx.fillStyle = '#cfd6de';
    acA.ctx.fillRect(0, 0, S, S);
    acH.ctx.fillStyle = '#b0b0b0';
    acH.ctx.fillRect(0, 0, S, S);
    acR.ctx.fillStyle = '#686868';
    acR.ctx.fillRect(0, 0, S, S);

    // Panel grid + rivets
    acA.ctx.strokeStyle = 'rgba(20,28,36,0.45)';
    acH.ctx.strokeStyle = '#303030';
    acA.ctx.lineWidth = 2;
    acH.ctx.lineWidth = 3;
    for (let p = 0; p < S; p += 64) {
      acA.ctx.beginPath();
      acA.ctx.moveTo(0, p);
      acA.ctx.lineTo(S, p);
      acA.ctx.moveTo(p, 0);
      acA.ctx.lineTo(p, S);
      acA.ctx.stroke();

      acH.ctx.beginPath();
      acH.ctx.moveTo(0, p);
      acH.ctx.lineTo(S, p);
      acH.ctx.moveTo(p, 0);
      acH.ctx.lineTo(p, S);
      acH.ctx.stroke();

      for (let q = 8; q < S; q += 16) {
        acA.ctx.fillStyle = 'rgba(30,38,46,0.45)';
        acA.ctx.fillRect(p + 5, q, 2, 2);
        acA.ctx.fillRect(q, p + 5, 2, 2);
        acH.ctx.fillStyle = '#f8f8f8';
        acH.ctx.fillRect(p + 5, q, 2, 2);
        acH.ctx.fillRect(q, p + 5, 2, 2);
      }
    }
    // Slight brushed streaks
    for (let i = 0; i < 400; i++) {
      const y = rand() * S;
      const v = 90 + Math.floor(rand() * 60);
      acR.ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
      acR.ctx.fillRect(0, y, S, 1.5);
    }
  }
  const aircraftHull = {
    map: toTexture(acA.canvas, 3, 2, true),
    normalMap: toTexture(heightToNormalCanvas(acH.canvas, 3.2), 3, 2, false),
    roughnessMap: toTexture(acR.canvas, 3, 2, false),
  };

  // =========================================================================
  // 7. MILITARY CRATE WOOD (Planks, wood grain, diagonal brace, bolts)
  // =========================================================================
  const wdA = makeCanvas(S);
  const wdH = makeCanvas(S);
  const wdR = makeCanvas(S);
  {
    const rand = rng(707);
    wdA.ctx.fillStyle = '#a37246';
    wdA.ctx.fillRect(0, 0, S, S);
    wdH.ctx.fillStyle = '#909090';
    wdH.ctx.fillRect(0, 0, S, S);
    wdR.ctx.fillStyle = '#c4c4c4';
    wdR.ctx.fillRect(0, 0, S, S);

    for (let y = 0; y < S; y += 64) {
      const tint = (rand() - 0.5) * 22;
      wdA.ctx.fillStyle = `rgb(${164 + tint},${114 + tint * 0.7},${70 + tint * 0.5})`;
      wdA.ctx.fillRect(0, y, S, 64);

      // Fine wood fibers
      for (let g = 0; g < 64; g += 2) {
        const dark = Math.sin((y + g) * 0.35 + rand() * 0.5) * 14;
        wdA.ctx.fillStyle = `rgba(45,24,8,${0.08 + Math.abs(dark) * 0.008})`;
        wdA.ctx.fillRect(0, y + g, S, 1.5);
        const hv = Math.round(135 + dark * 3);
        wdH.ctx.fillStyle = `rgb(${hv},${hv},${hv})`;
        wdH.ctx.fillRect(0, y + g, S, 2);
      }
      // Plank seam
      wdA.ctx.fillStyle = 'rgba(28,14,4,0.7)';
      wdA.ctx.fillRect(0, y, S, 4);
      wdH.ctx.fillStyle = '#181818';
      wdH.ctx.fillRect(0, y, S, 5);
    }

    // Outer wooden reinforcement frame + diagonal beam
    wdA.ctx.strokeStyle = '#754b28';
    wdA.ctx.lineWidth = 34;
    wdA.ctx.strokeRect(17, 17, S - 34, S - 34);
    wdH.ctx.strokeStyle = '#ececec';
    wdH.ctx.lineWidth = 34;
    wdH.ctx.strokeRect(17, 17, S - 34, S - 34);

    wdA.ctx.beginPath();
    wdA.ctx.moveTo(28, 28);
    wdA.ctx.lineTo(S - 28, S - 28);
    wdA.ctx.stroke();
    wdH.ctx.beginPath();
    wdH.ctx.moveTo(28, 28);
    wdH.ctx.lineTo(S - 28, S - 28);
    wdH.ctx.stroke();
  }
  const wood = {
    map: toTexture(wdA.canvas, 1, 1, true),
    normalMap: toTexture(heightToNormalCanvas(wdH.canvas, 3.6), 1, 1, false),
    roughnessMap: toTexture(wdR.canvas, 1, 1, false),
  };

  // =========================================================================
  // 8. POLISHED TACTICAL INTERIOR FLOOR (Reflective concrete tiles)
  // =========================================================================
  const flA = makeCanvas(S);
  const flH = makeCanvas(S);
  const flR = makeCanvas(S);
  {
    const rand = rng(808);
    flA.ctx.fillStyle = '#a8aeb5';
    flA.ctx.fillRect(0, 0, S, S);
    flH.ctx.fillStyle = '#c8c8c8';
    flH.ctx.fillRect(0, 0, S, S);
    flR.ctx.fillStyle = '#606060'; // Glossy floor catches raytraced reflections!
    flR.ctx.fillRect(0, 0, S, S);

    const step = 128;
    for (let y = 0; y < S; y += step) {
      for (let x = 0; x < S; x += step) {
        const t = 158 + Math.floor(rand() * 26);
        flA.ctx.fillStyle = `rgb(${t},${t + 2},${t + 6})`;
        flA.ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
        const r = 75 + Math.floor(rand() * 60);
        flR.ctx.fillStyle = `rgb(${r},${r},${r})`;
        flR.ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
      }
    }
    flH.ctx.strokeStyle = '#202020';
    flH.ctx.lineWidth = 4;
    for (let p = 0; p < S; p += step) {
      flH.ctx.beginPath();
      flH.ctx.moveTo(0, p);
      flH.ctx.lineTo(S, p);
      flH.ctx.moveTo(p, 0);
      flH.ctx.lineTo(p, S);
      flH.ctx.stroke();
    }
  }
  const floor = {
    map: toTexture(flA.canvas, 3, 3, true),
    normalMap: toTexture(heightToNormalCanvas(flH.canvas, 2.5), 3, 3, false),
    roughnessMap: toTexture(flR.canvas, 3, 3, false),
  };

  // =========================================================================
  // 9. TACTICAL RIPSTOP FABRIC (Character Jackets, Pants & Parachutes)
  // =========================================================================
  const fbH = makeCanvas(256);
  const fbR = makeCanvas(256);
  {
    fbH.ctx.fillStyle = '#808080';
    fbH.ctx.fillRect(0, 0, 256, 256);
    fbR.ctx.fillStyle = '#c8c8c8';
    fbR.ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 4) {
      for (let x = 0; x < 256; x += 4) {
        const checker = ((x + y) / 4) % 2 === 0;
        fbH.ctx.fillStyle = checker ? '#a8a8a8' : '#646464';
        fbH.ctx.fillRect(x, y, 4, 4);
      }
    }
    // Ripstop grid reinforcement threads
    fbH.ctx.strokeStyle = '#e0e0e0';
    fbH.ctx.lineWidth = 1.5;
    for (let p = 0; p < 256; p += 16) {
      fbH.ctx.beginPath();
      fbH.ctx.moveTo(0, p);
      fbH.ctx.lineTo(256, p);
      fbH.ctx.moveTo(p, 0);
      fbH.ctx.lineTo(p, 256);
      fbH.ctx.stroke();
    }
  }
  const fabric = {
    normalMap: toTexture(heightToNormalCanvas(fbH.canvas, 2.4), 6, 6, false),
    roughnessMap: toTexture(fbR.canvas, 6, 6, false),
  };

  // =========================================================================
  // 10. KEVLAR / CARBON HEX ARMOR (Vests, Helmets, Pauldrons, Weapons)
  // =========================================================================
  const kvH = makeCanvas(256);
  const kvR = makeCanvas(256);
  {
    kvH.ctx.fillStyle = '#505050';
    kvH.ctx.fillRect(0, 0, 256, 256);
    kvR.ctx.fillStyle = '#707070';
    kvR.ctx.fillRect(0, 0, 256, 256);
    const step = 16;
    for (let y = 0; y <= 256 + step; y += step) {
      for (let x = 0; x <= 256 + step; x += step) {
        const ox = (Math.floor(y / step) % 2) * (step / 2);
        kvH.ctx.fillStyle = '#d0d0d0';
        kvH.ctx.beginPath();
        kvH.ctx.arc(x + ox, y, 6, 0, Math.PI * 2);
        kvH.ctx.fill();
        kvR.ctx.fillStyle = '#505050';
        kvR.ctx.beginPath();
        kvR.ctx.arc(x + ox, y, 5, 0, Math.PI * 2);
        kvR.ctx.fill();
      }
    }
  }
  const kevlar = {
    normalMap: toTexture(heightToNormalCanvas(kvH.canvas, 2.8), 4, 4, false),
    roughnessMap: toTexture(kvR.canvas, 4, 4, false),
  };

  // =========================================================================
  // 11. BRUSHED GUNMETAL (Weapons AAA finish)
  // =========================================================================
  const gmH = makeCanvas(256);
  const gmR = makeCanvas(256);
  {
    const rand = rng(1111);
    gmH.ctx.fillStyle = '#808080';
    gmH.ctx.fillRect(0, 0, 256, 256);
    gmR.ctx.fillStyle = '#585858';
    gmR.ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y++) {
      const v = 105 + Math.floor(rand() * 55);
      gmH.ctx.fillStyle = `rgb(${v},${v},${v})`;
      gmH.ctx.fillRect(0, y, 256, 1);
      const r = 45 + Math.floor(rand() * 65);
      gmR.ctx.fillStyle = `rgb(${r},${r},${r})`;
      gmR.ctx.fillRect(0, y, 256, 1);
    }
  }
  const weaponMetal = {
    normalMap: toTexture(heightToNormalCanvas(gmH.canvas, 1.8), 2, 2, false),
    roughnessMap: toTexture(gmR.canvas, 2, 2, false),
  };

  // =========================================================================
  // 12. HEXAGONAL CRYSTAL GLOO WALL (Refractive ice/energy shield)
  // =========================================================================
  const glA = makeCanvas(S);
  const glH = makeCanvas(S);
  const glR = makeCanvas(S);
  {
    const gGrad = glA.ctx.createLinearGradient(0, 0, S, S);
    gGrad.addColorStop(0, '#4ff8ff');
    gGrad.addColorStop(0.5, '#00b4ff');
    gGrad.addColorStop(1, '#005eb8');
    glA.ctx.fillStyle = gGrad;
    glA.ctx.fillRect(0, 0, S, S);
    glH.ctx.fillStyle = '#404040';
    glH.ctx.fillRect(0, 0, S, S);
    glR.ctx.fillStyle = '#383838';
    glR.ctx.fillRect(0, 0, S, S);

    const step = 48;
    for (let y = 0; y <= S + step; y += step) {
      for (let x = 0; x <= S + step; x += step) {
        const ox = (Math.floor(y / step) % 2) * (step / 2);
        const cx = x + ox;
        const cy = y;
        glA.ctx.beginPath();
        glH.ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3;
          const px = cx + Math.cos(a) * 26;
          const py = cy + Math.sin(a) * 26;
          if (k === 0) {
            glA.ctx.moveTo(px, py);
            glH.ctx.moveTo(px, py);
          } else {
            glA.ctx.lineTo(px, py);
            glH.ctx.lineTo(px, py);
          }
        }
        glA.ctx.closePath();
        glH.ctx.closePath();

        glH.ctx.fillStyle = '#e0e0e0';
        glH.ctx.fill();
        glH.ctx.strokeStyle = '#101010';
        glH.ctx.lineWidth = 4;
        glH.ctx.stroke();

        glA.ctx.strokeStyle = 'rgba(230,255,255,0.85)';
        glA.ctx.lineWidth = 3;
        glA.ctx.stroke();
      }
    }
  }
  const gloo = {
    map: toTexture(glA.canvas, 2, 2, true),
    normalMap: toTexture(heightToNormalCanvas(glH.canvas, 4.8), 2, 2, false),
    roughnessMap: toTexture(glR.canvas, 2, 2, false),
  };

  // =========================================================================
  // 13. TREE BARK & NATURAL ROCK
  // =========================================================================
  const bkA = makeCanvas(256);
  const bkH = makeCanvas(256);
  {
    const rand = rng(1313);
    bkA.ctx.fillStyle = '#5c3f28';
    bkA.ctx.fillRect(0, 0, 256, 256);
    bkH.ctx.fillStyle = '#808080';
    bkH.ctx.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 256; x += 4) {
      const shade = 75 + Math.floor(rand() * 45);
      bkA.ctx.fillStyle = `rgb(${shade + 22},${shade},${shade - 22})`;
      bkA.ctx.fillRect(x, 0, 4, 256);
      const hv = 40 + Math.floor(rand() * 175);
      bkH.ctx.fillStyle = `rgb(${hv},${hv},${hv})`;
      bkH.ctx.fillRect(x, 0, 3, 256);
    }
  }
  const bark = {
    map: toTexture(bkA.canvas, 2, 3, true),
    normalMap: toTexture(heightToNormalCanvas(bkH.canvas, 4.5), 2, 3, false),
  };

  // =========================================================================
  // 14. MONUMENTAL CLOCK FACE (Gold Roman Numerals + Ornate Hands)
  // =========================================================================
  const cl = makeCanvas(512);
  {
    const c = cl.ctx;
    const rad = c.createRadialGradient(256, 256, 20, 256, 256, 240);
    rad.addColorStop(0, '#fff9eb');
    rad.addColorStop(0.85, '#ead8b8');
    rad.addColorStop(1, '#bfa57c');
    c.fillStyle = rad;
    c.fillRect(0, 0, 512, 512);

    c.strokeStyle = '#3b2416';
    c.lineWidth = 22;
    c.beginPath();
    c.arc(256, 256, 226, 0, Math.PI * 2);
    c.stroke();

    c.strokeStyle = '#c89b3c';
    c.lineWidth = 6;
    c.beginPath();
    c.arc(256, 256, 206, 0, Math.PI * 2);
    c.stroke();

    const romans = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
    c.fillStyle = '#2b1b12';
    c.font = 'bold 34px Georgia, serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    romans.forEach((txt, i) => {
      const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
      c.fillText(txt, 256 + Math.cos(a) * 165, 256 + Math.sin(a) * 165);
    });

    // Ornate Hands
    c.strokeStyle = '#1b1410';
    c.lineCap = 'round';
    c.lineWidth = 14;
    c.beginPath();
    c.moveTo(256, 256);
    c.lineTo(256, 118);
    c.stroke();

    c.lineWidth = 10;
    c.beginPath();
    c.moveTo(256, 256);
    c.lineTo(364, 292);
    c.stroke();

    c.fillStyle = '#d4a028';
    c.beginPath();
    c.arc(256, 256, 18, 0, Math.PI * 2);
    c.fill();
  }
  const clockMap = toTexture(cl.canvas, 1, 1, true);

  // =========================================================================
  // 15. RADIAL BRUSHED STUDIO PEDESTAL
  // =========================================================================
  const pdH = makeCanvas(512);
  const pdR = makeCanvas(512);
  {
    pdH.ctx.fillStyle = '#808080';
    pdH.ctx.fillRect(0, 0, 512, 512);
    pdR.ctx.fillStyle = '#383838'; // Ultra glossy metallic reflections!
    pdR.ctx.fillRect(0, 0, 512, 512);
    for (let r = 10; r < 250; r += 3) {
      const v = r % 24 === 0 ? '#d8d8d8' : '#707070';
      pdH.ctx.strokeStyle = v;
      pdH.ctx.lineWidth = 1.5;
      pdH.ctx.beginPath();
      pdH.ctx.arc(256, 256, r, 0, Math.PI * 2);
      pdH.ctx.stroke();
    }
  }
  const pedestal = {
    normalMap: toTexture(heightToNormalCanvas(pdH.canvas, 2.2), 1, 1, false),
    roughnessMap: toTexture(pdR.canvas, 1, 1, false),
  };

  cachedSuite = {
    terrain,
    concrete,
    stone,
    roofTiles,
    metal,
    aircraftHull,
    wood,
    floor,
    fabric,
    kevlar,
    weaponMetal,
    gloo,
    bark,
    clockMap,
    pedestal,
  };
  return cachedSuite;
}

export function createTextures() {
  return getTextureSuite();
}
