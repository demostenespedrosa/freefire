import { MAP_HALF, POIS } from './world.js';

export class HudManager {
  constructor() {
    this.minimapCanvas = document.getElementById('minimap-canvas');
    this.minimapCtx = this.minimapCanvas.getContext('2d');
    this.poiLabel = document.getElementById('poi-label');
    this.zoneTimerBox = document.getElementById('zone-timer-box');
    this.zoneStatusText = document.getElementById('zone-status-text');
    this.matchBanner = document.getElementById('match-banner');
    this.compassBar = document.getElementById('compass-bar');

    this.aliveEl = document.getElementById('hud-alive');
    this.killsEl = document.getElementById('hud-kills');
    this.killFeedEl = document.getElementById('kill-feed');

    this.crosshairEl = document.getElementById('crosshair');
    this.hitmarkerEl = document.getElementById('hitmarker');
    this.damageNumbersEl = document.getElementById('damage-numbers');
    this.scopeOverlay = document.getElementById('scope-overlay');
    this.damageVignette = document.getElementById('damage-vignette');
    this.zoneVignette = document.getElementById('zone-vignette');

    this.planePrompt = document.getElementById('plane-prompt');
    this.parachuteHud = document.getElementById('parachute-hud');
    this.altitudeEl = document.getElementById('hud-altitude');
    this.lootPrompt = document.getElementById('loot-prompt');
    this.channelBar = document.getElementById('channel-bar');
    this.channelFill = document.getElementById('channel-fill');

    this.hpFill = document.getElementById('hud-hp-fill');
    this.hpText = document.getElementById('hud-hp-text');
    this.helmetEl = document.getElementById('hud-helmet');
    this.vestEl = document.getElementById('hud-vest');
    this.stanceEl = document.getElementById('hud-stance');
    this.medkitsEl = document.getElementById('hud-medkits');
    this.glooWallsEl = document.getElementById('hud-gloowalls');

    this.slotEls = [0, 1, 2].map((i) => ({
      box: document.getElementById(`slot-${i}`),
      name: document.getElementById(`slot-${i}-name`),
      ammo: document.getElementById(`slot-${i}-ammo`),
    }));

    this.hitmarkerTimer = 0;
    this.bannerTimer = 0;
  }

  showBanner(text, duration = 3.0) {
    this.matchBanner.textContent = text;
    this.matchBanner.hidden = false;
    this.bannerTimer = duration;
  }

  triggerHitmarker(isHeadshot) {
    this.hitmarkerTimer = 0.16;
    this.hitmarkerEl.style.opacity = '1';
    this.hitmarkerEl.classList.toggle('is-headshot', isHeadshot);
  }

  spawnDamageNumber(worldPos, camera, amount, isHeadshot) {
    const proj = worldPos.clone().project(camera);
    if (proj.z > 1) return;
    const x = (proj.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-proj.y * 0.5 + 0.5) * window.innerHeight;

    const el = document.createElement('span');
    el.className = isHeadshot ? 'dmg-pop is-head' : 'dmg-pop';
    el.textContent = isHeadshot ? `${amount} CAPA!` : `${amount}`;
    el.style.left = `${x + (Math.random() - 0.5) * 18}px`;
    el.style.top = `${y - 10}px`;
    this.damageNumbersEl.appendChild(el);
    setTimeout(() => el.remove(), 650);
  }

  addKillFeed(killerName, victimName, isHeadshot, isPlayerInvolved) {
    const li = document.createElement('li');
    if (isPlayerInvolved) li.classList.add('is-player-kill');
    const icon = isHeadshot ? '🎯' : '💀';
    li.textContent = `${killerName} ${icon} ${victimName}`;
    this.killFeedEl.prepend(li);
    while (this.killFeedEl.children.length > 5) {
      this.killFeedEl.lastElementChild.remove();
    }
  }

  clearKillFeed() {
    this.killFeedEl.innerHTML = '';
  }

  update(dt, player, world, bots, nearestLoot, targetingEnemy, remotePlayers = null, isSquad = false) {
    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0) {
        this.hitmarkerEl.style.opacity = '0';
      }
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.matchBanner.hidden = true;
      }
    }

    // Alive counter (local player + remote players + bots)
    let aliveCount = player.alive ? 1 : 0;
    if (remotePlayers) {
      for (const rp of remotePlayers.values()) {
        if (rp.alive) aliveCount++;
      }
    }
    for (const b of bots) if (b.alive) aliveCount++;
    this.aliveEl.textContent = aliveCount;
    this.killsEl.textContent = player.kills;

    // Prompts by state
    this.planePrompt.hidden = player.state !== 'PLANE';
    this.parachuteHud.hidden = player.state !== 'PARACHUTE';
    if (player.state === 'PARACHUTE') {
      this.altitudeEl.textContent = `${Math.max(0, Math.round(player.position.y))}m`;
    }

    // Sniper scope
    const w = player.getActiveWeapon();
    const showScope = Boolean(player.isAiming && w && w.def.isSniper && player.state === 'GROUND');
    this.scopeOverlay.hidden = !showScope;
    this.crosshairEl.hidden = showScope || player.state !== 'GROUND';

    // Dynamic crosshair spread
    const spreadPx = player.isAiming ? 4 : player.isCrouching ? 7 : 11;
    this.crosshairEl.style.setProperty('--spread', `${spreadPx}px`);
    this.crosshairEl.classList.toggle('is-target', targetingEnemy);

    // Vignettes
    this.damageVignette.style.opacity = player.damageFlash > 0 ? '0.9' : '0';
    const outsideZone = player.state === 'GROUND' && !world.isInsideZone(player.position.x, player.position.z);
    this.zoneVignette.style.opacity = outsideZone ? '0.85' : '0';

    // Zone Timer
    const secs = Math.max(0, Math.ceil(world.zoneTimer));
    this.zoneTimerBox.classList.toggle('is-shrinking', world.zoneState === 'SHRINK');
    this.zoneStatusText.textContent =
      world.zoneState === 'SHRINK' ? `Zona encolhendo (${secs}s)` : `Zona ${world.zonePhase} em ${secs}s`;

    // Compass
    const deg = ((Math.round((-player.yaw * 180) / Math.PI) % 360) + 360) % 360;
    const dirs = ['S', 'SO', 'O', 'NO', 'N', 'NE', 'L', 'SE'];
    const cardinal = dirs[Math.round(deg / 45) % 8];
    this.compassBar.textContent = `${cardinal} • ${deg}°`;

    // POI
    this.poiLabel.textContent = world.getNearestPOI(player.position.x, player.position.z);

    // Loot Prompt
    if (nearestLoot && player.state === 'GROUND') {
      const label =
        nearestLoot.type === 'weapon'
          ? nearestLoot.subType.toUpperCase()
          : nearestLoot.type === 'medkit'
          ? 'Kit Médico'
          : nearestLoot.type === 'gloowall'
          ? 'Parede de Gel'
          : nearestLoot.type === 'helmet'
          ? `Capacete Lv.${nearestLoot.subType}`
          : `Colete Lv.${nearestLoot.subType}`;
      this.lootPrompt.innerHTML = `<kbd>F</kbd> Pegar <strong>${label}</strong>`;
      this.lootPrompt.hidden = false;
    } else {
      this.lootPrompt.hidden = true;
    }

    // Channel bar (Medkit or Reload)
    if (player.healTimer > 0) {
      this.channelBar.hidden = false;
      document.getElementById('channel-label').textContent = 'Aplicando Kit Médico...';
      this.channelFill.style.width = `${Math.min(100, ((2.4 - player.healTimer) / 2.4) * 100)}%`;
    } else if (player.reloadTimer > 0 && w) {
      this.channelBar.hidden = false;
      document.getElementById('channel-label').textContent = `Recarregando ${w.def.name}...`;
      this.channelFill.style.width = `${Math.min(100, ((w.def.reloadTime - player.reloadTimer) / w.def.reloadTime) * 100)}%`;
    } else {
      this.channelBar.hidden = true;
    }

    // Vitals & Gear
    this.hpFill.style.width = `${(player.hp / player.maxHp) * 100}%`;
    this.hpText.textContent = `${Math.ceil(player.hp)} / ${player.maxHp}`;
    this.helmetEl.textContent = `Capacete Lv.${player.helmetLv}`;
    this.vestEl.textContent = `Colete Lv.${player.vestLv}`;
    this.stanceEl.textContent = player.isCrouching ? 'AGACHADO' : 'EM PÉ';
    this.medkitsEl.textContent = player.medkits;
    this.glooWallsEl.textContent = player.glooWalls;

    // Weapon slots
    for (let i = 0; i < 3; i++) {
      const slot = player.slots[i];
      const ui = this.slotEls[i];
      ui.box.classList.toggle('is-active', player.activeSlot === i);
      if (!slot) {
        ui.name.textContent = 'Vazio';
        ui.ammo.textContent = '-- / --';
      } else if (slot.def.isMelee) {
        ui.name.textContent = slot.def.name;
        ui.ammo.textContent = '∞';
      } else {
        ui.name.textContent = slot.def.name;
        ui.ammo.textContent = `${slot.mag} / ${slot.reserve}`;
      }
    }

    this.drawMinimap(player, world, bots, remotePlayers, isSquad);
  }

  drawMinimap(player, world, bots, remotePlayers = null, isSquad = false) {
    const ctx = this.minimapCtx;
    const size = 170;
    const scale = size / (MAP_HALF * 2);
    const toMap = (wx, wz) => [
      (wx + MAP_HALF) * scale,
      (wz + MAP_HALF) * scale,
    ];

    // Water & Island circle
    ctx.fillStyle = '#0e496b';
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = '#3c6832';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, (MAP_HALF - 28) * scale, 0, Math.PI * 2);
    ctx.fill();

    // Roads
    ctx.strokeStyle = '#736149';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(size / 2, 10);
    ctx.lineTo(size / 2, size - 10);
    ctx.moveTo(10, size / 2);
    ctx.lineTo(size - 10, size / 2);
    ctx.stroke();

    // POIs
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.font = 'bold 7px sans-serif';
    ctx.textAlign = 'center';
    for (const poi of POIS) {
      const [px, pz] = toMap(poi.x, poi.z);
      ctx.fillRect(px - 3, pz - 3, 6, 6);
      ctx.fillText(poi.name.split(' ')[0], px, pz - 5);
    }

    // Next Safe Zone (white dashed)
    const [tx, tz] = toMap(world.targetCenter.x, world.targetCenter.y);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(tx, tz, world.targetRadius * scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Current Blue Zone
    const [zx, zz] = toMap(world.zoneCenter.x, world.zoneCenter.y);
    ctx.strokeStyle = '#00b0ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(zx, zz, world.zoneRadius * scale, 0, Math.PI * 2);
    ctx.stroke();

    // Nearby firing bots blip (brief radar awareness within 65m)
    ctx.fillStyle = '#ff3d57';
    for (const b of bots) {
      if (!b.alive || b.isParachuting) continue;
      if (b.fireCooldown > 0.08 && b.position.distanceTo(player.position) < 65) {
        const [bx, bz] = toMap(b.position.x, b.position.z);
        ctx.beginPath();
        ctx.arc(bx, bz, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Squad teammates (blue/cyan dots)
    if (remotePlayers && isSquad) {
      ctx.fillStyle = '#00e5ff';
      for (const rp of remotePlayers.values()) {
        if (!rp.alive) continue;
        const [rx, rz] = toMap(rp.position.x, rp.position.z);
        ctx.beginPath();
        ctx.arc(rx, rz, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Player arrow
    const [plx, plz] = toMap(player.position.x, player.position.z);
    ctx.save();
    ctx.translate(plx, plz);
    ctx.rotate(-player.yaw + Math.PI);
    ctx.fillStyle = '#ffc400';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
