import * as THREE from 'three';
import mqtt from 'mqtt';
import { createCharacterRig } from './characterMesh.js';
import { createWeaponInstance } from './weapons.js';

const CLOUD_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
const TOPIC_ROOT = 'firezone-br/v2/r';

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function isLocalOrLanHost() {
  const h = location.hostname;
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h.startsWith('192.168.') ||
    h.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  );
}

function createNameplateSprite(name, isAlly) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = isAlly ? 'rgba(0, 160, 220, 0.82)' : 'rgba(180, 24, 42, 0.82)';
  ctx.beginPath();
  ctx.roundRect(16, 12, 224, 40, 12);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, 128, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.6, 0.4, 1);
  sprite.position.set(0, 2.35, 0);
  return sprite;
}

export class MultiplayerClient {
  constructor(scene) {
    this.scene = scene;
    this.ws = null;
    this.mqttClient = null;
    this.brokerIndex = 0;
    this.transport = 'none'; // 'ws' | 'cloud' | 'none'

    this.connected = false;
    this.myId = 'p_' + Math.random().toString(36).slice(2, 9);
    this.room = null;
    this.cloudRoomInternal = null;
    this.subscribedCode = null;
    this.remotePlayers = new Map();
    this.handlers = {};
    this.sendTimer = 0;
  }

  on(event, fn) {
    this.handlers[event] = fn;
  }

  emitLocal(event, data) {
    if (this.handlers[event]) this.handlers[event](data);
  }

  connect() {
    const customWs = import.meta.env.VITE_WS_URL;
    if (customWs || isLocalOrLanHost()) {
      this.tryConnectWebSocket(customWs);
    } else {
      // Vercel / public hosting -> reliable Cloud WSS Relay (works across all Wi-Fi / 4G / NAT!)
      this.connectCloudRelay();
    }
  }

  tryConnectWebSocket(customUrl = null) {
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = customUrl || `${proto}//${location.host}/ws`;

    let settled = false;
    const ws = new WebSocket(url);
    this.ws = ws;

    const fallbackTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { ws.close(); } catch {}
        this.connectCloudRelay();
      }
    }, 1600);

    ws.addEventListener('open', () => {
      settled = true;
      clearTimeout(fallbackTimer);
      this.transport = 'ws';
      this.connected = true;
      this.emitLocal('connection', { online: true, mode: 'Servidor' });
    });

    ws.addEventListener('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(fallbackTimer);
        this.connectCloudRelay();
      }
    });

    ws.addEventListener('close', () => {
      if (this.transport === 'ws') {
        this.connected = false;
        this.room = null;
        this.clearRemotePlayers();
        this.emitLocal('connection', { online: false, mode: 'Offline' });
      }
    });

    ws.addEventListener('message', (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      this.handleProtocolMessage(msg);
    });
  }

  connectCloudRelay(brokerIdx = 0) {
    if (this.mqttClient) {
      try { this.mqttClient.end(true); } catch {}
      this.mqttClient = null;
    }

    this.brokerIndex = brokerIdx;
    const brokerUrl = CLOUD_BROKERS[brokerIdx % CLOUD_BROKERS.length];
    let openedOnce = false;

    const client = mqtt.connect(brokerUrl, {
      clientId: 'fz_' + this.myId + '_' + Math.random().toString(36).slice(2, 5),
      clean: true,
      connectTimeout: 5000,
      reconnectPeriod: 2500,
      keepalive: 25,
    });
    this.mqttClient = client;

    const fallbackTimer = setTimeout(() => {
      if (!openedOnce && brokerIdx + 1 < CLOUD_BROKERS.length) {
        this.connectCloudRelay(brokerIdx + 1);
      }
    }, 5500);

    client.on('connect', () => {
      openedOnce = true;
      clearTimeout(fallbackTimer);
      this.transport = 'cloud';
      this.connected = true;
      this.emitLocal('connection', { online: true, mode: 'Nuvem' });
      this.emitLocal('welcome', this.myId);

      // Re-subscribe if already in a room after reconnect
      if (this.subscribedCode) {
        this.subscribeRoomTopics(this.subscribedCode, Boolean(this.cloudRoomInternal));
      }
    });

    client.on('offline', () => {
      if (this.transport === 'cloud') {
        this.connected = false;
        this.emitLocal('connection', { online: false, mode: 'Reconectando...' });
      }
    });

    client.on('error', () => {
      if (!openedOnce && brokerIdx + 1 < CLOUD_BROKERS.length) {
        clearTimeout(fallbackTimer);
        this.connectCloudRelay(brokerIdx + 1);
      }
    });

    client.on('message', (topic, payloadBuf) => {
      let msg;
      try {
        msg = JSON.parse(payloadBuf.toString());
      } catch {
        return;
      }

      if (!this.subscribedCode) return;
      const base = `${TOPIC_ROOT}/${this.subscribedCode}`;

      // Host receives incoming messages from players
      if (topic === `${base}/host` && this.cloudRoomInternal) {
        this.cloudHostProcessMessage(msg._from || msg.senderId, msg);
        return;
      }

      // Broadcast or private message to this client
      if (topic === `${base}/bc` || topic === `${base}/to/${this.myId}`) {
        if (msg._from === this.myId && msg._skipSelf) return;
        this.handleProtocolMessage(msg);
      }
    });
  }

  subscribeRoomTopics(code, asHost) {
    if (!this.mqttClient) return;
    const base = `${TOPIC_ROOT}/${code}`;
    const topics = [`${base}/bc`, `${base}/to/${this.myId}`];
    if (asHost) topics.push(`${base}/host`);
    this.mqttClient.subscribe(topics, { qos: 0 });
  }

  unsubscribeCurrentRoomTopics() {
    if (!this.mqttClient || !this.subscribedCode) return;
    const base = `${TOPIC_ROOT}/${this.subscribedCode}`;
    this.mqttClient.unsubscribe([`${base}/bc`, `${base}/to/${this.myId}`, `${base}/host`]);
    this.subscribedCode = null;
  }

  cloudPublish(topic, payload, retain = false) {
    if (!this.mqttClient || !this.mqttClient.connected) return;
    this.mqttClient.publish(topic, JSON.stringify(payload), { qos: 0, retain });
  }

  // Unified message dispatcher
  handleProtocolMessage(msg) {
    if (msg.type === 'welcome') {
      this.myId = msg.id;
      this.emitLocal('welcome', msg.id);
    } else if (msg.type === 'room_joined' || msg.type === 'room_updated') {
      this.room = msg.room;
      this.emitLocal('room', this.room);
    } else if (msg.type === 'room_left') {
      this.room = null;
      this.clearRemotePlayers();
      this.emitLocal('room', null);
    } else if (msg.type === 'player_left') {
      this.removeRemotePlayer(msg.id);
      this.room = msg.room;
      this.emitLocal('room', this.room);
    } else if (msg.type === 'match_start') {
      this.room = msg.room;
      this.setupRemotePlayers();
      this.emitLocal('match_start', msg);
    } else if (msg.type === 'remote_state') {
      this.updateRemoteState(msg);
    } else if (msg.type === 'remote_shoot') {
      this.emitLocal('remote_shoot', msg);
    } else if (msg.type === 'take_damage') {
      this.emitLocal('take_damage', msg);
    } else if (msg.type === 'kill_event') {
      this.emitLocal('kill_event', msg);
    } else if (msg.type === 'loot_confirmed') {
      this.emitLocal('loot_confirmed', msg.lootId);
    } else if (msg.type === 'loot_taken') {
      this.emitLocal('loot_taken', msg.lootId);
    } else if (msg.type === 'remote_loot_spawn') {
      this.emitLocal('remote_loot_spawn', msg.items);
    } else if (msg.type === 'remote_gloo_spawn') {
      this.emitLocal('remote_gloo_spawn', msg);
    } else if (msg.type === 'remote_gloo_damage') {
      this.emitLocal('remote_gloo_damage', msg);
    } else if (msg.type === 'remote_bots_sync') {
      this.emitLocal('remote_bots_sync', msg);
    } else if (msg.type === 'remote_bot_hit') {
      this.emitLocal('remote_bot_hit', msg);
    } else if (msg.type === 'match_end') {
      if (this.room) this.room.state = 'LOBBY';
      this.emitLocal('match_end', msg);
    } else if (msg.type === 'error') {
      this.emitLocal('error', msg.message);
    }
  }

  // ===========================================================================
  // CLOUD RELAY HOST AUTHORITATIVE LOGIC (Runs in Host's browser on Vercel!)
  // ===========================================================================
  cloudSerializeRoom() {
    const r = this.cloudRoomInternal;
    return {
      code: r.code,
      hostId: r.hostId,
      mode: r.mode,
      state: r.state,
      players: Array.from(r.players.values()).map((p) => ({
        id: p.id,
        name: p.name,
        skin: p.skin,
        ready: true,
        alive: p.alive,
        kills: p.kills,
      })),
    };
  }

  cloudBroadcast(payload, excludeId = null) {
    const r = this.cloudRoomInternal;
    if (!r) return;
    const msg = { ...payload, _from: this.myId, _skipSelf: excludeId === this.myId };
    this.cloudPublish(`${TOPIC_ROOT}/${r.code}/bc`, msg);
    if (excludeId !== this.myId) {
      this.handleProtocolMessage(payload);
    }
  }

  cloudSendTo(targetId, payload) {
    if (targetId === this.myId) {
      this.handleProtocolMessage(payload);
      return;
    }
    const r = this.cloudRoomInternal;
    if (!r) return;
    this.cloudPublish(`${TOPIC_ROOT}/${r.code}/to/${targetId}`, payload);
  }

  cloudCheckVictory() {
    const r = this.cloudRoomInternal;
    if (!r || r.state !== 'PLAYING') return;
    const aliveHumans = Array.from(r.players.values()).filter((p) => p.alive);

    if (aliveHumans.length === 0) {
      r.state = 'LOBBY';
      this.cloudBroadcast({ type: 'match_end', victory: false, winnerName: 'Zona Segura' });
    } else if (r.startedWithPlayers >= 2 && aliveHumans.length === 1) {
      r.state = 'LOBBY';
      const winner = aliveHumans[0];
      this.cloudBroadcast({
        type: 'match_end',
        victory: true,
        winnerId: winner.id,
        winnerName: winner.name,
      });
    }
  }

  cloudHostProcessMessage(senderId, msg) {
    const r = this.cloudRoomInternal;
    if (!r || !senderId) return;
    const sender = r.players.get(senderId);

    if (msg.type === 'p2p_hello') {
      if (r.state !== 'LOBBY') {
        this.cloudSendTo(senderId, { type: 'error', message: 'Partida já está em andamento nesta sala.' });
        return;
      }
      if (r.players.size >= 50 && !r.players.has(senderId)) {
        this.cloudSendTo(senderId, { type: 'error', message: 'Sala cheia (máximo 50 jogadores).' });
        return;
      }
      r.players.set(senderId, {
        id: senderId,
        name: String(msg.name || 'SOBREVIVENTE').slice(0, 14),
        skin: msg.skin || 'classic',
        alive: true,
        kills: 0,
      });
      const serialized = this.cloudSerializeRoom();
      this.cloudSendTo(senderId, { type: 'room_joined', room: serialized });
      this.cloudBroadcast({ type: 'room_updated', room: serialized }, senderId);
      return;
    }

    if (msg.type === 'guest_leave' && sender) {
      r.players.delete(senderId);
      this.cloudBroadcast({ type: 'player_left', id: senderId, room: this.cloudSerializeRoom() });
      this.cloudCheckVictory();
      return;
    }

    if (!sender) return;

    if (msg.type === 'update_profile') {
      if (msg.name) sender.name = String(msg.name).slice(0, 14);
      if (msg.skin) sender.skin = msg.skin;
      this.cloudBroadcast({ type: 'room_updated', room: this.cloudSerializeRoom() });
    } else if (msg.type === 'set_mode' && senderId === this.myId && r.state === 'LOBBY') {
      r.mode = msg.mode === 'pvp' ? 'pvp' : 'squad';
      this.cloudBroadcast({ type: 'room_updated', room: this.cloudSerializeRoom() });
    } else if (msg.type === 'start_match' && senderId === this.myId && r.state === 'LOBBY') {
      r.state = 'PLAYING';
      r.takenLoot.clear();
      // Multiplayer rooms have 0 bots — strictly real players!
      const botCount = 0;
      r.aliveBots = 0;
      r.startedWithPlayers = r.players.size;
      for (const p of r.players.values()) {
        p.alive = true;
        p.kills = 0;
      }
      const seed = Math.floor(Math.random() * 1000000);
      const planeAngle = Math.random() * Math.PI * 2;
      this.cloudBroadcast({
        type: 'match_start',
        seed,
        planeAngle,
        botCount,
        room: this.cloudSerializeRoom(),
      });
    } else if (msg.type === 'player_state') {
      this.cloudBroadcast({ ...msg, type: 'remote_state', id: senderId }, senderId);
    } else if (msg.type === 'shoot_vfx') {
      this.cloudBroadcast({ ...msg, type: 'remote_shoot', id: senderId }, senderId);
    } else if (msg.type === 'hit_player') {
      if (r.mode !== 'pvp') return;
      const target = r.players.get(msg.targetId);
      if (!target || !target.alive) return;
      this.cloudSendTo(msg.targetId, {
        type: 'take_damage',
        damage: msg.damage,
        hitPart: msg.hitPart,
        attackerId: senderId,
        attackerName: sender.name,
      });
    } else if (msg.type === 'bot_hit_player' && senderId === this.myId) {
      const target = r.players.get(msg.targetId);
      if (!target || !target.alive) return;
      this.cloudSendTo(msg.targetId, {
        type: 'take_damage',
        damage: msg.damage,
        hitPart: msg.hitPart,
        attackerId: null,
        attackerName: msg.attackerName || 'Bot',
      });
    } else if (msg.type === 'player_died') {
      if (!sender.alive) return;
      sender.alive = false;
      const killer = msg.attackerId ? r.players.get(msg.attackerId) : null;
      if (killer) killer.kills++;
      this.cloudBroadcast({
        type: 'kill_event',
        killerId: msg.attackerId || null,
        killerName: msg.attackerName || 'Zona Segura',
        victimId: senderId,
        victimName: sender.name,
        isHeadshot: Boolean(msg.isHeadshot),
      });
      this.cloudCheckVictory();
    } else if (msg.type === 'pickup_loot') {
      if (r.takenLoot.has(msg.lootId)) return;
      r.takenLoot.add(msg.lootId);
      this.cloudSendTo(senderId, { type: 'loot_confirmed', lootId: msg.lootId });
      this.cloudBroadcast({ type: 'loot_taken', lootId: msg.lootId }, senderId);
    } else if (msg.type === 'spawn_loot_drop') {
      this.cloudBroadcast({ type: 'remote_loot_spawn', items: msg.items });
    } else if (msg.type === 'gloo_spawn') {
      this.cloudBroadcast({ ...msg, type: 'remote_gloo_spawn' }, senderId);
    } else if (msg.type === 'gloo_damage') {
      this.cloudBroadcast({ ...msg, type: 'remote_gloo_damage' }, senderId);
    } else if (msg.type === 'bots_sync' && senderId === this.myId) {
      r.aliveBots = msg.aliveCount;
      this.cloudBroadcast({ type: 'remote_bots_sync', bots: msg.bots, zone: msg.zone }, this.myId);
      if (msg.aliveCount <= 0) this.cloudCheckVictory();
    } else if (msg.type === 'bot_hit') {
      this.handleProtocolMessage({
        type: 'remote_bot_hit',
        botId: msg.botId,
        damage: msg.damage,
        hitPart: msg.hitPart,
        attackerId: senderId,
        attackerName: sender.name,
      });
    } else if (msg.type === 'bot_killed' && senderId === this.myId) {
      r.aliveBots = msg.aliveCount;
      const killer = msg.killerId ? r.players.get(msg.killerId) : null;
      if (killer) killer.kills++;
      this.cloudBroadcast({
        type: 'kill_event',
        killerId: msg.killerId,
        killerName: msg.killerName,
        victimId: msg.botId,
        victimName: msg.victimName,
        isHeadshot: Boolean(msg.isHeadshot),
        isBotVictim: true,
      });
      this.cloudCheckVictory();
    }
  }

  // ===========================================================================
  // UNIFIED PUBLIC API
  // ===========================================================================
  send(payload) {
    if (this.transport === 'ws') {
      if (this.ws && this.ws.readyState === 1) {
        this.ws.send(JSON.stringify(payload));
      }
    } else if (this.transport === 'cloud') {
      if (this.cloudRoomInternal) {
        this.cloudHostProcessMessage(this.myId, payload);
      } else if (this.subscribedCode) {
        this.cloudPublish(`${TOPIC_ROOT}/${this.subscribedCode}/host`, {
          ...payload,
          _from: this.myId,
        });
      }
    }
  }

  isInRoom() {
    return Boolean(this.room);
  }

  isHost() {
    return !this.room || this.room.hostId === this.myId;
  }

  createRoom(name, skin, _mode = 'pvp') {
    if (this.transport === 'ws') {
      this.send({ type: 'create_room', name, skin, mode: 'pvp' });
      return;
    }

    if (this.transport !== 'cloud' || !this.mqttClient?.connected) {
      this.emitLocal('error', 'Aguarde conectar na Nuvem para criar uma sala...');
      return;
    }

    this.unsubscribeCurrentRoomTopics();
    const code = makeRoomCode();
    const players = new Map();
    players.set(this.myId, {
      id: this.myId,
      name: String(name || 'SOBREVIVENTE').slice(0, 14),
      skin: skin || 'classic',
      alive: true,
      kills: 0,
    });

    this.cloudRoomInternal = {
      code,
      hostId: this.myId,
      mode: 'pvp',
      state: 'LOBBY',
      players,
      takenLoot: new Set(),
      aliveBots: 0,
      startedWithPlayers: 1,
    };

    this.subscribedCode = code;
    this.subscribeRoomTopics(code, true);
    this.handleProtocolMessage({ type: 'room_joined', room: this.cloudSerializeRoom() });
  }

  joinRoom(code, name, skin) {
    const cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleanCode) return;

    if (this.transport === 'ws') {
      this.send({ type: 'join_room', code: cleanCode, name, skin });
      return;
    }

    if (this.transport !== 'cloud' || !this.mqttClient?.connected) {
      this.emitLocal('error', 'Conectando à Nuvem... Tente clicar em ENTRAR novamente em 2s.');
      return;
    }

    this.unsubscribeCurrentRoomTopics();
    this.cloudRoomInternal = null;
    this.room = null;
    this.subscribedCode = cleanCode;
    this.subscribeRoomTopics(cleanCode, false);

    const sendHello = () => {
      this.cloudPublish(`${TOPIC_ROOT}/${cleanCode}/host`, {
        type: 'p2p_hello',
        _from: this.myId,
        name: String(name || 'SOBREVIVENTE').slice(0, 14),
        skin: skin || 'classic',
      });
    };

    // Short delay ensures MQTT subscription is registered before host responds
    setTimeout(sendHello, 120);
    setTimeout(() => {
      if (!this.room && this.subscribedCode === cleanCode) sendHello();
    }, 1200);

    setTimeout(() => {
      if (!this.room && this.subscribedCode === cleanCode) {
        this.unsubscribeCurrentRoomTopics();
        this.emitLocal('error', `Sala "${cleanCode}" não encontrada ou líder offline.`);
      }
    }, 5500);
  }

  leaveRoom() {
    if (this.transport === 'ws') {
      this.send({ type: 'leave_room' });
      return;
    }
    if (this.cloudRoomInternal) {
      this.cloudBroadcast({ type: 'error', message: 'O líder encerrou a sala.' }, this.myId);
      this.cloudRoomInternal = null;
    } else if (this.subscribedCode) {
      this.cloudPublish(`${TOPIC_ROOT}/${this.subscribedCode}/host`, {
        type: 'guest_leave',
        _from: this.myId,
      });
    }
    this.unsubscribeCurrentRoomTopics();
    this.handleProtocolMessage({ type: 'room_left' });
  }

  updateProfile(name, skin) {
    if (this.room) {
      this.send({ type: 'update_profile', name, skin });
    }
  }

  setMode(mode) {
    this.send({ type: 'set_mode', mode });
  }

  startMatch() {
    this.send({ type: 'start_match' });
  }

  clearRemotePlayers() {
    for (const rp of this.remotePlayers.values()) {
      this.scene.remove(rp.rig.root);
    }
    this.remotePlayers.clear();
  }

  removeRemotePlayer(id) {
    const rp = this.remotePlayers.get(id);
    if (rp) {
      this.scene.remove(rp.rig.root);
      this.remotePlayers.delete(id);
    }
  }

  setupRemotePlayers() {
    this.clearRemotePlayers();
    if (!this.room) return;
    const isAlly = this.room.mode === 'squad';

    for (const p of this.room.players) {
      if (p.id === this.myId) continue;
      const rp = {
        id: p.id,
        name: p.name,
        skin: p.skin,
        isPlayer: false,
        isRemotePlayer: true,
        alive: true,
        hp: 200,
        state: 'PLANE',
        position: new THREE.Vector3(0, 108, 0),
        targetPos: new THREE.Vector3(0, 108, 0),
        yaw: 0,
        targetYaw: 0,
        crouch: false,
        aim: false,
        speed: 0,
        weaponId: 'fists',
        rig: null,
      };
      rp.rig = createCharacterRig(p.skin, rp);
      rp.rig.root.visible = false;
      const sprite = createNameplateSprite(p.name, isAlly);
      rp.rig.root.add(sprite);
      this.scene.add(rp.rig.root);
      this.remotePlayers.set(p.id, rp);
    }
  }

  updateRemoteState(msg) {
    const rp = this.remotePlayers.get(msg.id);
    if (!rp) return;
    rp.targetPos.set(msg.x, msg.y, msg.z);
    rp.targetYaw = msg.yaw;
    rp.state = msg.state;
    rp.crouch = msg.crouch;
    rp.aim = msg.aim;
    rp.speed = msg.speed || 0;
    rp.alive = msg.alive;
    rp.hp = msg.hp;
    rp.rig.setGear(msg.helmetLv || 0, msg.vestLv || 0);
    if (msg.weaponId && msg.weaponId !== rp.weaponId) {
      rp.weaponId = msg.weaponId;
      rp.rig.setWeaponAppearance(createWeaponInstance(msg.weaponId));
    }
  }

  getRemoteHitMeshes() {
    if (!this.room || this.room.mode !== 'pvp') return [];
    const list = [];
    for (const rp of this.remotePlayers.values()) {
      if (rp.alive && rp.state === 'GROUND') {
        list.push(...rp.rig.hitMeshes);
      }
    }
    return list;
  }

  update(dt, player) {
    for (const rp of this.remotePlayers.values()) {
      if (rp.state === 'PLANE') {
        rp.rig.root.visible = false;
        continue;
      }
      rp.rig.root.visible = true;
      rp.position.lerp(rp.targetPos, Math.min(1, dt * 14));
      rp.yaw += (rp.targetYaw - rp.yaw) * Math.min(1, dt * 14);
      rp.rig.root.position.copy(rp.position);
      rp.rig.root.rotation.y = rp.yaw;
      if (!rp.alive) {
        rp.rig.root.rotation.x = -Math.PI / 2;
      } else {
        rp.rig.root.rotation.x = 0;
        rp.rig.updateAnimation(dt, rp.speed, {
          isAiming: rp.aim,
          isCrouching: rp.crouch,
          isParachuting: rp.state === 'PARACHUTE',
        });
      }
    }

    if (this.room && this.room.state === 'PLAYING') {
      this.sendTimer += dt;
      const count = this.room.players?.length || 1;
      const sendInterval = count > 25 ? 0.12 : count > 8 ? 0.08 : 0.05;
      if (this.sendTimer >= sendInterval) {
        this.sendTimer = 0;
        this.send({
          type: 'player_state',
          x: Number(player.position.x.toFixed(2)),
          y: Number(player.position.y.toFixed(2)),
          z: Number(player.position.z.toFixed(2)),
          yaw: Number(player.yaw.toFixed(3)),
          pitch: Number(player.pitch.toFixed(3)),
          state: player.state,
          crouch: player.isCrouching,
          aim: player.isAiming,
          weaponId: player.getActiveWeapon()?.id || 'fists',
          helmetLv: player.helmetLv,
          vestLv: player.vestLv,
          hp: Math.round(player.hp),
          alive: player.alive,
          speed: Number((player.currentSpeed || 0).toFixed(1)),
        });
      }
    }
  }
}
