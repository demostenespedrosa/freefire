import * as THREE from 'three';
import {
  createHDRSkyEnvironment,
  createRaytracingComposer,
} from './raytracing.js';
import { getTextureSuite } from './textures.js';
import { GameWorld, getTerrainHeight } from './world.js';
import { PlayerController } from './player.js';
import { BotManager } from './bots.js';
import { EffectsManager } from './effects.js';
import { HudManager } from './hud.js';
import { MultiplayerClient } from './multiplayer.js';
import { createCharacterRig } from './characterMesh.js';
import { createWeaponInstance } from './weapons.js';
import { sound } from './audio.js';

const canvas = document.getElementById('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = false;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.outputColorSpace = THREE.SRGBColorSpace;

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
});

const scene = new THREE.Scene();

const hdrEnvTex = createHDRSkyEnvironment(renderer);
scene.environment = hdrEnvTex;
scene.environmentIntensity = 0.45;

const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 600);

const world = new GameWorld(scene);
const rtPipeline = createRaytracingComposer(renderer, scene, camera, (level) => {
  world.setGraphicsQuality(level);
  scene.environmentIntensity = level === 'medium' ? 0.45 : 0.88;
});
world.setGraphicsQuality('medium');
const effects = new EffectsManager(scene);
const player = new PlayerController(scene, world, 'classic');
const botManager = new BotManager(scene, world, effects);
const hud = new HudManager();
const mp = new MultiplayerClient(scene);
const texSuite = getTextureSuite();

// Lobby 3D Titanium Mirror Pedestal reflecting the HDR Sky & Sunlight
const lobbyPedestal = new THREE.Group();
const pedBase = new THREE.Mesh(
  new THREE.CylinderGeometry(1.58, 1.95, 0.36, 36),
  new THREE.MeshStandardMaterial({
    color: 0x3b485c,
    normalMap: texSuite.pedestal.normalMap,
    roughnessMap: texSuite.pedestal.roughnessMap,
    roughness: 0.22,
    metalness: 0.85,
    envMapIntensity: 1.6,
  })
);
pedBase.receiveShadow = true;

const pedInner = new THREE.Mesh(
  new THREE.CylinderGeometry(1.36, 1.36, 0.38, 36),
  new THREE.MeshStandardMaterial({
    color: 0x6c7f99,
    normalMap: texSuite.pedestal.normalMap,
    roughness: 0.14,
    metalness: 0.9,
    envMapIntensity: 1.9,
  })
);
pedInner.receiveShadow = true;

const pedRing = new THREE.Mesh(
  new THREE.TorusGeometry(1.58, 0.052, 16, 64),
  new THREE.MeshStandardMaterial({
    color: 0xffb300,
    emissive: 0xff8f00,
    emissiveIntensity: 1.4,
    metalness: 0.6,
    roughness: 0.2,
  })
);
pedRing.rotation.x = Math.PI / 2;
pedRing.position.y = 0.19;

const pedOuterRing = new THREE.Mesh(
  new THREE.TorusGeometry(1.98, 0.028, 12, 64),
  new THREE.MeshStandardMaterial({
    color: 0x00e5ff,
    emissive: 0x00c8ff,
    emissiveIntensity: 1.3,
    transparent: true,
    opacity: 0.85,
  })
);
pedOuterRing.rotation.x = Math.PI / 2;
pedOuterRing.position.y = -0.14;

const lobbySpot = new THREE.SpotLight(0xffe6bd, 20, 18, Math.PI * 0.32, 0.5, 1.0);
lobbySpot.position.set(2.4, 5.8, 3.6);
lobbySpot.target = pedBase;

const lobbyRim = new THREE.PointLight(0x00d9ff, 7.5, 12);
lobbyRim.position.set(-2.2, 2.5, -2.0);

lobbyPedestal.add(pedBase, pedInner, pedRing, pedOuterRing, lobbySpot, lobbyRim);

const lobbyAvatar = createCharacterRig('classic');
lobbyAvatar.setGear(0, 1);
lobbyAvatar.setWeaponAppearance(createWeaponInstance('scar'));
lobbyAvatar.root.position.y = 0.19;
lobbyPedestal.add(lobbyAvatar.root);

// Cinematic Lobby Stage framing the full Clock Tower (Roman clock faces + spire) & C-130 soaring overhead!
const lobbyPos = new THREE.Vector3(10, getTerrainHeight(10, 42), 42);
lobbyPedestal.position.copy(lobbyPos);
scene.add(lobbyPedestal);

// Game State
let gameMode = 'LOBBY';
let selectedSkin = 'classic';
let playerName = (localStorage.getItem('ff_nickname') || 'SOBREVIVENTE').slice(0, 14).toUpperCase();
let sensitivity = 1.0;
let autoLootEnabled = true;
let matchElapsed = 0;
let prevZoneState = 'WAIT';
let lobbyYaw = 0.25;
let isDraggingLobby = false;
let botSyncTimer = 0;
let deathReported = false;
let lastAttacker = { id: null, name: 'Zona Segura', isHeadshot: false };

const keys = {};
let isMouseDown = false;
const shootRaycaster = new THREE.Raycaster();

// DOM elements
const lobbyScreen = document.getElementById('lobby-screen');
const hudScreen = document.getElementById('hud-screen');
const resultScreen = document.getElementById('result-screen');
const pointerHint = document.getElementById('pointer-lock-hint');
const settingsDialog = document.getElementById('settings-dialog');
const btnQuitMatch = document.getElementById('btn-quit-match');
const btnStartMatch = document.getElementById('btn-start-match');

const inputName = document.getElementById('input-player-name');
const inputSens = document.getElementById('input-sensitivity');
const sensVal = document.getElementById('sens-value');
const inputVol = document.getElementById('input-volume');
const volVal = document.getElementById('vol-value');
const inputAutoLoot = document.getElementById('input-autoloot');
const lobbyPlayerNameEl = document.getElementById('lobby-player-name');

// Sync saved nickname to both Lobby input & Settings input
inputName.value = playerName;
lobbyPlayerNameEl.value = playerName;

function setPlayerNickname(raw) {
  const clean = String(raw || '').trim().toUpperCase().slice(0, 14);
  playerName = clean || 'SOBREVIVENTE';
  localStorage.setItem('ff_nickname', playerName);
  if (inputName.value.toUpperCase() !== playerName) inputName.value = playerName;
  if (lobbyPlayerNameEl.value.toUpperCase() !== playerName) lobbyPlayerNameEl.value = playerName;
  mp.updateProfile(playerName, selectedSkin);
}

lobbyPlayerNameEl.addEventListener('input', () => {
  const val = lobbyPlayerNameEl.value.toUpperCase().slice(0, 14);
  playerName = val.trim() || 'SOBREVIVENTE';
  inputName.value = val;
  localStorage.setItem('ff_nickname', playerName);
  mp.updateProfile(playerName, selectedSkin);
});
lobbyPlayerNameEl.addEventListener('blur', () => setPlayerNickname(lobbyPlayerNameEl.value));

// Multiplayer DOM
const mpStatusDot = document.getElementById('mp-status-dot');
const mpNoRoom = document.getElementById('mp-no-room');
const mpInRoom = document.getElementById('mp-in-room');
const mpErrorMsg = document.getElementById('mp-error-msg');
const inputRoomCode = document.getElementById('input-room-code');
const roomCodeDisplay = document.getElementById('room-code-display');
const roomPlayersList = document.getElementById('room-players-list');

// Wire player loot & gloo wall hooks for multiplayer synchronization
player.onRequestPickup = (item) => {
  if (mp.isInRoom()) {
    mp.send({ type: 'pickup_loot', lootId: item.id });
  } else {
    player.applyPickedItem(item);
  }
};

player.onDeployGloo = (gw, x, z, yaw) => {
  if (mp.isInRoom()) {
    mp.send({ type: 'gloo_spawn', glooId: gw.id, x, z, yaw });
  }
};

// Multiplayer Events
const inviteRoomCode = new URLSearchParams(location.search).get('sala');

mp.on('connection', ({ online, mode }) => {
  mpStatusDot.textContent = online ? `● Online (${mode})` : '● Offline (Solo)';
  mpStatusDot.classList.toggle('is-online', online);
  if (!online) renderRoomUI(null);
});

mp.on('welcome', () => {
  if (inviteRoomCode && !mp.isInRoom()) {
    setTimeout(() => {
      if (!mp.isInRoom()) mp.joinRoom(inviteRoomCode, playerName, selectedSkin);
    }, 300);
  }
});

mp.on('room', (room) => {
  mpErrorMsg.hidden = true;
  renderRoomUI(room);
});

mp.on('error', (message) => {
  mpErrorMsg.textContent = message;
  mpErrorMsg.hidden = false;
});

mp.on('match_start', (msg) => {
  beginMatchRuntime(msg.seed, msg.planeAngle, msg.botCount, true);
});

mp.on('loot_confirmed', (lootId) => {
  const item = world.lootItems.find((i) => i.id === lootId);
  if (item) player.applyPickedItem(item);
});

mp.on('loot_taken', (lootId) => {
  const item = world.lootItems.find((i) => i.id === lootId);
  if (item && item.active) {
    item.active = false;
    world.group.remove(item.mesh);
  }
});

mp.on('remote_loot_spawn', (items) => {
  for (const it of items) {
    world.spawnLootItem(it.type, it.subType, it.amount, it.x, it.z, it.id || null, it.y);
  }
});

mp.on('remote_gloo_spawn', (msg) => {
  world.deployGlooWall(msg.x, msg.z, msg.yaw, msg.glooId);
});

mp.on('remote_gloo_damage', (msg) => {
  world.damageGlooWallById(msg.glooId, msg.damage);
});

mp.on('remote_shoot', (msg) => {
  const start = new THREE.Vector3(msg.start[0], msg.start[1], msg.start[2]);
  const end = new THREE.Vector3(msg.end[0], msg.end[1], msg.end[2]);
  effects.spawnMuzzleFlash(start, msg.color);
  effects.spawnTracer(start, end, msg.color);
  const d = start.distanceTo(player.position);
  if (d < 85) sound.playShot(msg.weaponId, Math.max(0.1, 1 - d / 90));
});

mp.on('take_damage', (msg) => {
  if (gameMode !== 'PLAYING' || !player.alive) return;
  lastAttacker = { id: msg.attackerId, name: msg.attackerName, isHeadshot: msg.hitPart === 'head' };
  player.takeDamage(msg.damage, msg.hitPart);
  sound.playHit(msg.hitPart === 'head');
  if (!player.alive && !deathReported) {
    deathReported = true;
    mp.send({
      type: 'player_died',
      attackerId: msg.attackerId,
      attackerName: msg.attackerName,
      isHeadshot: msg.hitPart === 'head',
    });
  }
});

mp.on('kill_event', (msg) => {
  const involved = msg.killerId === mp.myId || msg.victimId === mp.myId;
  if (msg.killerId === mp.myId && msg.isBotVictim) {
    if (!mp.isHost()) {
      player.kills++;
      if (msg.isHeadshot) player.headshots++;
    }
  } else if (msg.killerId === mp.myId && !msg.isBotVictim) {
    player.kills++;
    if (msg.isHeadshot) player.headshots++;
  }
  hud.addKillFeed(msg.killerName, msg.victimName, msg.isHeadshot, involved);
});

mp.on('remote_bots_sync', (msg) => {
  if (mp.isHost()) return;
  botManager.applyNetworkSnapshot(0.05, msg.bots);
  if (msg.zone) {
    world.zoneCenter.set(msg.zone.cx, msg.zone.cz);
    world.zoneRadius = msg.zone.r;
    world.targetCenter.set(msg.zone.tx, msg.zone.tz);
    world.targetRadius = msg.zone.tr;
    world.zoneState = msg.zone.st;
    world.zoneTimer = msg.zone.tm;
    world.zonePhase = msg.zone.ph;
    world.updateZoneMesh();
  }
});

mp.on('remote_bot_hit', (msg) => {
  if (!mp.isHost()) return;
  const bot = botManager.bots.find((b) => b.id === msg.botId);
  if (!bot || !bot.alive) return;
  botManager.takeDamage(bot, msg.damage, msg.hitPart, { name: msg.attackerName, position: bot.position }, (att, victim, isHead, drops) => {
    const aliveBots = botManager.bots.filter((b) => b.alive).length;
    if (drops && drops.length > 0) {
      mp.send({ type: 'spawn_loot_drop', items: drops });
    }
    mp.send({
      type: 'bot_killed',
      botId: victim.id,
      killerId: msg.attackerId,
      killerName: msg.attackerName,
      victimName: victim.name,
      isHeadshot: isHead,
      aliveCount: aliveBots,
    });
  });
});

mp.on('match_end', (msg) => {
  if (gameMode !== 'PLAYING') return;
  const victory = Boolean(msg.victory && (msg.winnerId ? msg.winnerId === mp.myId : player.alive));
  const rank = victory ? 1 : Math.max(2, parseInt(hud.aliveEl.textContent, 10) || 2);
  endMatch(victory, rank);
});

mp.connect();

function renderRoomUI(room) {
  if (!room) {
    mpNoRoom.hidden = false;
    mpInRoom.hidden = true;
    btnStartMatch.disabled = false;
    btnStartMatch.textContent = 'JOGAR SOLO (BOTS)';
    return;
  }

  mpNoRoom.hidden = true;
  mpInRoom.hidden = false;
  roomCodeDisplay.textContent = room.code;

  const isHost = room.hostId === mp.myId;

  roomPlayersList.innerHTML = '';
  for (const p of room.players) {
    const li = document.createElement('li');
    const roleTag = p.id === room.hostId ? '👑 Líder' : 'Pronto';
    li.innerHTML = `<span>${p.name}${p.id === mp.myId ? ' (Você)' : ''}</span><span>${roleTag}</span>`;
    roomPlayersList.appendChild(li);
  }

  btnStartMatch.disabled = !isHost;
  btnStartMatch.textContent = isHost ? `COMEÇAR COM SALA (${room.players.length}/50)` : `AGUARDANDO LÍDER (${room.players.length}/50)...`;
}

document.getElementById('btn-create-room').addEventListener('click', () => {
  mpErrorMsg.hidden = true;
  mp.createRoom(playerName, selectedSkin, 'pvp');
});

document.getElementById('btn-join-room').addEventListener('click', () => {
  mpErrorMsg.hidden = true;
  const code = inputRoomCode.value.trim().toUpperCase();
  if (!code) return;
  mp.joinRoom(code, playerName, selectedSkin);
});

document.getElementById('btn-leave-room').addEventListener('click', () => {
  mp.leaveRoom();
});

document.getElementById('btn-copy-invite').addEventListener('click', () => {
  if (!mp.room) return;
  const url = `${location.origin}/?sala=${mp.room.code}`;
  navigator.clipboard?.writeText(url).catch(() => {});
  const btn = document.getElementById('btn-copy-invite');
  btn.textContent = 'Copiado!';
  setTimeout(() => {
    btn.textContent = 'Copiar Link';
  }, 1800);
});

// Window resize & Graphics quality selector
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  rtPipeline.setSize(window.innerWidth, window.innerHeight);
});

const inputGraphics = document.getElementById('input-graphics-quality');
if (inputGraphics) {
  inputGraphics.addEventListener('change', () => {
    rtPipeline.setQuality(inputGraphics.value);
  });
}

document.getElementById('skin-selector').addEventListener('click', (e) => {
  const btn = e.target.closest('.skin-btn');
  if (!btn) return;
  selectedSkin = btn.dataset.skin;
  document.querySelectorAll('.skin-btn').forEach((b) => b.classList.remove('is-selected'));
  btn.classList.add('is-selected');
  lobbyAvatar.setPalette(selectedSkin);
  mp.updateProfile(playerName, selectedSkin);
});

function safeRequestPointerLock() {
  try {
    const res = canvas.requestPointerLock?.();
    if (res && typeof res.catch === 'function') res.catch(() => {});
  } catch {
    // Ignore pointer lock rejection in embedded frames
  }
}

canvas.addEventListener('pointerdown', (e) => {
  if (gameMode === 'LOBBY') {
    isDraggingLobby = true;
  } else if (gameMode === 'PLAYING' && !settingsDialog.open) {
    if (document.pointerLockElement !== canvas) safeRequestPointerLock();
    if (e.button === 0) {
      isMouseDown = true;
      tryPlayerShoot(true);
    }
    if (e.button === 2 && player.state === 'GROUND' && player.alive) {
      player.isAiming = !player.isAiming;
      if (player.isAiming) player.healTimer = 0;
    }
  }
});

window.addEventListener('pointerup', (e) => {
  isDraggingLobby = false;
  if (e.button === 0) isMouseDown = false;
});

window.addEventListener('pointermove', (e) => {
  if (gameMode === 'LOBBY' && isDraggingLobby) {
    lobbyYaw += e.movementX * 0.01;
    return;
  }
  if (gameMode === 'PLAYING' && !settingsDialog.open) {
    if (document.pointerLockElement === canvas || e.buttons > 0) {
      const scopeMul = player.isAiming && player.getActiveWeapon()?.def.isSniper ? 0.35 : player.isAiming ? 0.65 : 1;
      const sens = 0.0022 * sensitivity * scopeMul;
      player.yaw -= e.movementX * sens;
      player.pitch = Math.max(-1.05, Math.min(0.85, player.pitch - e.movementY * sens));
    }
  }
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  pointerHint.hidden = locked || gameMode !== 'PLAYING' || settingsDialog.open;
  if (!locked) isMouseDown = false;
});

window.addEventListener('wheel', (e) => {
  if (gameMode !== 'PLAYING' || player.state !== 'GROUND' || settingsDialog.open) return;
  const dir = e.deltaY > 0 ? 1 : -1;
  for (let step = 1; step <= 3; step++) {
    const idx = (player.activeSlot + dir * step + 3) % 3;
    if (player.slots[idx]) {
      player.switchSlot(idx);
      break;
    }
  }
});

window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (gameMode !== 'PLAYING') return;

  if (e.code === 'Escape') {
    if (!settingsDialog.open) openSettings(true);
    return;
  }
  if (settingsDialog.open) return;

  if (player.state === 'PLANE' && (e.code === 'KeyF' || e.code === 'Space')) {
    player.jumpFromPlane();
    hud.showBanner('PARAQUEDAS ABERTO — CAIA PERTO DE CASAS PARA LOOTEAR!', 3.0);
    return;
  }

  if (player.state === 'GROUND' && player.alive) {
    if (e.code === 'Digit1') player.switchSlot(0);
    if (e.code === 'Digit2') player.switchSlot(1);
    if (e.code === 'Digit3') player.switchSlot(2);
    if (e.code === 'KeyR') player.startReload();
    if (e.code === 'KeyC') player.isCrouching = !player.isCrouching;
    if (e.code === 'KeyH' || e.code === 'Digit5') player.startMedkit();
    if (e.code === 'KeyG' || e.code === 'Digit4') player.useGlooWall();
    if (e.code === 'KeyF') {
      const loot = player.findNearestLoot();
      if (loot) player.pickupItem(loot);
    }
  }
});

window.addEventListener('keyup', (e) => {
  keys[e.code] = false;
});

document.getElementById('btn-medkit').addEventListener('click', () => player.startMedkit());
document.getElementById('btn-gloowall').addEventListener('click', () => player.useGlooWall());
document.getElementById('btn-pause-hud').addEventListener('click', () => openSettings(true));

function openSettings(inMatch) {
  btnQuitMatch.hidden = !inMatch;
  if (document.pointerLockElement) document.exitPointerLock?.();
  settingsDialog.showModal();
  pointerHint.hidden = true;
}

document.getElementById('btn-open-settings-lobby').addEventListener('click', () => openSettings(false));

inputName.addEventListener('input', () => {
  const val = inputName.value.toUpperCase().slice(0, 14);
  playerName = val.trim() || 'SOBREVIVENTE';
  lobbyPlayerNameEl.value = val;
  localStorage.setItem('ff_nickname', playerName);
  mp.updateProfile(playerName, selectedSkin);
});

inputSens.addEventListener('input', () => {
  sensitivity = parseFloat(inputSens.value);
  sensVal.textContent = sensitivity.toFixed(1);
});

inputVol.addEventListener('input', () => {
  const v = parseFloat(inputVol.value);
  sound.setVolume(v);
  volVal.textContent = `${Math.round(v * 100)}%`;
});

inputAutoLoot.addEventListener('change', () => {
  autoLootEnabled = inputAutoLoot.checked;
});

settingsDialog.addEventListener('close', () => {
  settingsDialog.returnValue = '';
  if (gameMode === 'PLAYING') {
    pointerHint.hidden = document.pointerLockElement === canvas;
  }
});

btnQuitMatch.addEventListener('click', () => {
  settingsDialog.close();
  if (mp.isInRoom() && player.alive && !deathReported) {
    deathReported = true;
    mp.send({ type: 'player_died', attackerName: 'Desistiu' });
  }
  returnToLobby();
});

btnStartMatch.addEventListener('click', () => {
  if (mp.isInRoom()) {
    if (mp.isHost()) mp.startMatch();
  } else {
    beginMatchRuntime(Math.floor(Math.random() * 1000000), Math.random() * Math.PI * 2, 19, false);
  }
});

document.getElementById('btn-play-again').addEventListener('click', () => {
  if (mp.isInRoom()) {
    returnToLobby();
  } else {
    beginMatchRuntime(Math.floor(Math.random() * 1000000), Math.random() * Math.PI * 2, 19, false);
  }
});

document.getElementById('btn-back-lobby').addEventListener('click', returnToLobby);

function beginMatchRuntime(seed, planeAngle, botCount, isMultiplayer) {
  sound.ensureContext();
  gameMode = 'PLAYING';
  matchElapsed = 0;
  prevZoneState = 'WAIT';
  botSyncTimer = 0;
  deathReported = false;
  lastAttacker = { id: null, name: 'Zona Segura', isHeadshot: false };

  lobbyPedestal.visible = false;
  lobbyScreen.hidden = true;
  resultScreen.hidden = true;
  hudScreen.hidden = false;
  hud.clearKillFeed();

  world.resetMatch(seed, planeAngle);
  player.reset(selectedSkin, playerName);
  botManager.spawnBots(botCount, seed);

  if (isMultiplayer) {
    hud.showBanner('PARTIDA MULTIPLAYER INICIADA — ENTRE NAS CASAS PARA LOOTEAR!', 3.5);
  } else {
    hud.showBanner('AVIÃO DECOLOU — CAIA NAS CASAS E GALPÕES PARA PEGAR ARMAS!', 3.5);
  }

  pointerHint.hidden = false;
  safeRequestPointerLock();
}

function returnToLobby() {
  gameMode = 'LOBBY';
  if (document.pointerLockElement) document.exitPointerLock?.();
  botManager.clear();
  mp.clearRemotePlayers();
  player.rig.root.visible = false;
  lobbyPedestal.visible = true;
  hudScreen.hidden = true;
  resultScreen.hidden = true;
  pointerHint.hidden = true;
  document.getElementById('scope-overlay').hidden = true;
  lobbyScreen.hidden = false;
  renderRoomUI(mp.room);
}

function endMatch(victory, rank) {
  gameMode = 'ENDED';
  isMouseDown = false;
  if (document.pointerLockElement) document.exitPointerLock?.();
  pointerHint.hidden = true;
  document.getElementById('scope-overlay').hidden = true;
  hudScreen.hidden = true;
  resultScreen.hidden = false;

  const totalCount = 1 + (mp.room ? mp.room.players.length - 1 : 0) + botManager.bots.length;
  const titleEl = document.getElementById('result-title');
  const subEl = document.getElementById('result-subtitle');
  document.getElementById('result-rank-badge').textContent = `#${rank} / ${totalCount}`;

  if (victory) {
    titleEl.textContent = 'BOOYAH!';
    titleEl.classList.remove('is-defeat');
    subEl.textContent = mp.room?.mode === 'squad' ? 'Seu esquadrão dominou Bermuda!' : 'Você foi o último sobrevivente!';
  } else {
    titleEl.textContent = 'ELIMINADO';
    titleEl.classList.add('is-defeat');
    subEl.textContent = rank <= 5 ? 'Quase lá! Excelente colocação.' : 'Procure abrigo nas casas e galpões na próxima!';
  }

  document.getElementById('stat-kills').textContent = player.kills;
  document.getElementById('stat-damage').textContent = Math.round(player.damageDealt);
  document.getElementById('stat-headshots').textContent = player.headshots;

  const mins = String(Math.floor(matchElapsed / 60)).padStart(2, '0');
  const secs = String(Math.floor(matchElapsed % 60)).padStart(2, '0');
  document.getElementById('stat-time').textContent = `${mins}:${secs}`;

  sound.playBooyah(victory);
}

function handleLocalBotKill(attacker, victim, isHeadshot, drops) {
  const killerName = attacker ? attacker.name : 'Zona Segura';
  const involved = attacker === player;
  if (attacker === player) {
    player.kills++;
    if (isHeadshot) player.headshots++;
  }
  if (mp.isInRoom() && mp.isHost()) {
    const aliveBots = botManager.bots.filter((b) => b.alive).length;
    if (drops && drops.length > 0) {
      mp.send({ type: 'spawn_loot_drop', items: drops });
    }
    mp.send({
      type: 'bot_killed',
      botId: victim.id,
      killerId: attacker === player ? mp.myId : null,
      killerName,
      victimName: victim.name,
      isHeadshot,
      aliveCount: aliveBots,
    });
  } else {
    hud.addKillFeed(killerName, victim.name, isHeadshot, involved);
  }
}

function tryPlayerShoot(isInitialClick) {
  if (gameMode !== 'PLAYING' || !player.alive || player.state !== 'GROUND') return;
  const w = player.getActiveWeapon();
  if (!w) return;
  if (!isInitialClick && !w.def.auto) return;
  if (player.fireCooldown > 0 || player.reloadTimer > 0) return;

  player.healTimer = 0;

  if (w.def.isMelee) {
    player.fireCooldown = 1 / w.def.fireRate;
    player.swingTimer = 0.25;
    sound.playMelee();
    const fwd = new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw));

    for (const bot of botManager.bots) {
      if (!bot.alive || bot.isParachuting) continue;
      const toBot = bot.position.clone().sub(player.position);
      const dist = toBot.length();
      if (dist <= w.def.range && fwd.dot(toBot.normalize()) > 0.35) {
        if (mp.isInRoom() && !mp.isHost()) {
          mp.send({ type: 'bot_hit', botId: bot.id, damage: w.def.damage, hitPart: 'body' });
        } else {
          botManager.takeDamage(bot, w.def.damage, 'body', player, handleLocalBotKill);
        }
        player.damageDealt += w.def.damage;
        hud.triggerHitmarker(false);
        hud.spawnDamageNumber(bot.position.clone().add(new THREE.Vector3(0, 1.4, 0)), camera, w.def.damage, false);
      }
    }

    if (mp.isInRoom() && mp.room.mode === 'pvp') {
      for (const rp of mp.remotePlayers.values()) {
        if (!rp.alive || rp.state !== 'GROUND') continue;
        const toRp = rp.position.clone().sub(player.position);
        const dist = toRp.length();
        if (dist <= w.def.range && fwd.dot(toRp.normalize()) > 0.35) {
          mp.send({ type: 'hit_player', targetId: rp.id, damage: w.def.damage, hitPart: 'body' });
          player.damageDealt += w.def.damage;
          hud.triggerHitmarker(false);
          hud.spawnDamageNumber(rp.position.clone().add(new THREE.Vector3(0, 1.4, 0)), camera, w.def.damage, false);
        }
      }
    }
    return;
  }

  if (w.mag <= 0) {
    player.startReload();
    return;
  }

  w.mag--;
  player.fireCooldown = 1 / w.def.fireRate;
  player.recoilPitch = Math.min(0.14, player.recoilPitch + (w.def.isSniper ? 0.06 : 0.015));
  sound.playShot(w.id, 1);

  const spread = player.isAiming ? w.def.spreadAds : w.def.spreadHip;
  const muzzleOrigin = player.rig.getMuzzleWorldPosition();
  if (player.isAiming && w.def.isSniper) {
    muzzleOrigin.copy(camera.position).add(new THREE.Vector3(0, -0.15, 0));
  } else {
    effects.spawnMuzzleFlash(muzzleOrigin, w.def.color);
  }

  const botHitMeshes = botManager.getAllHitMeshes();
  const remoteHitMeshes = mp.getRemoteHitMeshes();
  const allTargets = [...botHitMeshes, ...remoteHitMeshes, ...world.raycastTargets];

  let hitAny = false;
  let hitHeadAny = false;

  for (let p = 0; p < w.def.pellets; p++) {
    const rx = (Math.random() - 0.5) * 2 * spread;
    const ry = (Math.random() - 0.5) * 2 * spread;
    shootRaycaster.setFromCamera({ x: rx, y: ry }, camera);
    shootRaycaster.far = w.def.range;

    const hits = shootRaycaster.intersectObjects(allTargets, false);
    const endPt =
      hits.length > 0
        ? hits[0].point
        : shootRaycaster.ray.origin.clone().addScaledVector(shootRaycaster.ray.direction, w.def.range);

    effects.spawnTracer(muzzleOrigin, endPt, w.def.color);
    if (mp.isInRoom() && p === 0) {
      mp.send({
        type: 'shoot_vfx',
        start: [muzzleOrigin.x, muzzleOrigin.y, muzzleOrigin.z],
        end: [endPt.x, endPt.y, endPt.z],
        color: w.def.color,
        weaponId: w.id,
      });
    }

    if (hits.length > 0) {
      const hit = hits[0];
      const ent = hit.object.userData.entity;

      if (ent && ent.isRemotePlayer) {
        const part = hit.object.userData.hitPart || 'body';
        const isHead = part === 'head';
        const raw = Math.round(w.def.damage * (isHead ? w.def.headshotMult : 1));
        mp.send({ type: 'hit_player', targetId: ent.id, damage: raw, hitPart: part });
        player.damageDealt += raw;
        hitAny = true;
        if (isHead) hitHeadAny = true;
        effects.spawnImpact(hit.point, true);
        if (p === 0 || isHead) hud.spawnDamageNumber(hit.point, camera, raw, isHead);
      } else if (ent && !ent.isPlayer) {
        const part = hit.object.userData.hitPart || 'body';
        const isHead = part === 'head';
        const raw = Math.round(w.def.damage * (isHead ? w.def.headshotMult : 1));
        if (mp.isInRoom() && !mp.isHost()) {
          mp.send({ type: 'bot_hit', botId: ent.id, damage: raw, hitPart: part });
        } else {
          botManager.takeDamage(ent, raw, part, player, handleLocalBotKill);
        }
        player.damageDealt += raw;
        hitAny = true;
        if (isHead) hitHeadAny = true;
        effects.spawnImpact(hit.point, true);
        if (p === 0 || isHead) hud.spawnDamageNumber(hit.point, camera, raw, isHead);
      } else if (hit.object.userData.glooWall) {
        const gw = hit.object.userData.glooWall;
        world.damageGlooWall(gw, w.def.damage);
        if (mp.isInRoom()) {
          mp.send({ type: 'gloo_damage', glooId: gw.id, damage: w.def.damage });
        }
        effects.spawnImpact(hit.point, false);
      } else {
        effects.spawnImpact(hit.point, false);
      }
    }
  }

  if (hitAny) {
    hud.triggerHitmarker(hitHeadAny);
    sound.playHit(hitHeadAny);
  }

  if (w.mag === 0 && w.reserve > 0) {
    player.startReload();
  }
}

function checkCrosshairOnEnemy() {
  if (player.state !== 'GROUND') return false;
  shootRaycaster.setFromCamera({ x: 0, y: 0 }, camera);
  shootRaycaster.far = 120;
  const targets = [...botManager.getAllHitMeshes(), ...mp.getRemoteHitMeshes()];
  const hits = shootRaycaster.intersectObjects(targets, false);
  return hits.length > 0;
}

let lastTime = performance.now();
let fpsFrames = 0;
let fpsAccum = 0;
const fpsCounterEl = document.getElementById('fps-counter');

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  const elapsedSec = now / 1000;

  fpsFrames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.5) {
    if (fpsCounterEl) fpsCounterEl.textContent = `${Math.round(fpsFrames / fpsAccum)} FPS`;
    fpsFrames = 0;
    fpsAccum = 0;
  }

  world.updateEnvironment(elapsedSec, dt);
  effects.update(dt);

  if (gameMode === 'LOBBY') {
    lobbyAvatar.root.rotation.y = lobbyYaw + Math.sin(elapsedSec * 0.4) * 0.08;
    lobbyAvatar.updateAnimation(dt, 0, { isAiming: false });
    pedOuterRing.rotation.z = elapsedSec * 0.6;
    world.updateSunShadowFocus(lobbyPos);

    camera.fov = 48;
    camera.updateProjectionMatrix();
    camera.position.set(lobbyPos.x + 0.55, lobbyPos.y + 1.38, lobbyPos.z + 3.85);
    camera.lookAt(lobbyPos.x - 0.15, lobbyPos.y + 1.28, lobbyPos.z - 0.8);
    rtPipeline.render();
    return;
  }

  if (gameMode === 'PLAYING') {
    if (!settingsDialog.open) {
      matchElapsed += dt;

      if (isMouseDown) {
        tryPlayerShoot(false);
      }

      if (mp.isHost()) {
        world.updateZone(dt);
      }
      if (world.zoneState === 'SHRINK' && prevZoneState === 'WAIT') {
        hud.showBanner('⚠ A ZONA SEGURA ESTÁ ENCOLHENDO!', 3.2);
      }
      prevZoneState = world.zoneState;

      player.update(dt, keys, camera, autoLootEnabled);
      if (renderer.shadowMap.enabled) world.updateSunShadowFocus(player.position);
      mp.update(dt, player);

      if (mp.isHost()) {
        if (botManager.bots.length > 0) {
          botManager.update(
            dt,
            player,
            mp.remotePlayers,
            handleLocalBotKill,
            (dmg, attacker) => {
              if (attacker) lastAttacker = { id: null, name: attacker.name, isHeadshot: false };
              if (!player.alive && !deathReported) {
                deathReported = true;
                if (mp.isInRoom()) {
                  mp.send({ type: 'player_died', attackerName: lastAttacker.name });
                } else {
                  hud.addKillFeed(lastAttacker.name, player.name, false, true);
                }
              }
            },
            (targetId, dmg, hitPart, bot) => {
              if (mp.isInRoom()) {
                mp.send({ type: 'bot_hit_player', targetId, damage: dmg, hitPart, attackerName: bot.name });
              }
            }
          );
        }

        if (mp.isInRoom()) {
          botSyncTimer += dt;
          const syncRate = botManager.bots.length > 0 ? 0.07 : 0.45;
          if (botSyncTimer >= syncRate) {
            botSyncTimer = 0;
            mp.send({
              type: 'bots_sync',
              aliveCount: botManager.bots.filter((b) => b.alive).length,
              bots: botManager.bots.length > 0 ? botManager.exportSnapshot() : [],
              zone: {
                cx: world.zoneCenter.x,
                cz: world.zoneCenter.y,
                r: world.zoneRadius,
                tx: world.targetCenter.x,
                tz: world.targetCenter.y,
                tr: world.targetRadius,
                st: world.zoneState,
                tm: world.zoneTimer,
                ph: world.zonePhase,
              },
            });
          }
        }
      }

      if (!player.alive && !deathReported && mp.isInRoom()) {
        deathReported = true;
        mp.send({ type: 'player_died', attackerName: lastAttacker.name });
      }

      if (!mp.isInRoom()) {
        const aliveBots = botManager.bots.filter((b) => b.alive).length;
        if (!player.alive) {
          endMatch(false, aliveBots + 1);
        } else if (aliveBots === 0) {
          endMatch(true, 1);
        }
      }
    }

    const nearestLoot = player.findNearestLoot();
    const targetingEnemy = checkCrosshairOnEnemy();
    hud.update(
      dt,
      player,
      world,
      botManager.bots,
      nearestLoot,
      targetingEnemy,
      mp.remotePlayers,
      false
    );
  }

  rtPipeline.render();
}

requestAnimationFrame(animate);
