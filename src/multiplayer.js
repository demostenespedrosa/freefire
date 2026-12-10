import * as THREE from 'three';
import Peer from 'peerjs';
import { createCharacterRig } from './characterMesh.js';
import { createWeaponInstance } from './weapons.js';

const PEER_PREFIX = 'FIREZONE2026-';
const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};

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
  ctx.fillStyle = isAlly ? 'rgba(0, 160, 220, 0.78)' : 'rgba(180, 24, 42, 0.78)';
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
    this.peer = null;
    this.p2pConns = new Map(); // peerId -> DataConnection (host side)
    this.hostConn = null; // DataConnection (guest side)
    this.transport = 'none'; // 'ws' | 'p2p' | 'none'

    this.connected = false;
    this.myId = null;
    this.room = null;
    this.p2pRoomInternal = null; // host authoritative state in P2P mode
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
      // Static cloud hosting (Vercel / Netlify / GitHub Pages): use WebRTC P2P directly!
      this.enableP2PMode();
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
        this.enableP2PMode();
      }
    }, 1800);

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
        this.enableP2PMode();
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

  enableP2PMode() {
    if (this.transport === 'p2p') return;
    this.transport = 'p2p';
    this.connected = true;
    this.myId = 'p_' + Math.random().toString(36).slice(2, 9);
    this.emitLocal('connection', { online: true, mode: 'P2P' });
    this.emitLocal('welcome', this.myId);
  }

  destroyPeer() {
    for (const conn of this.p2pConns.values()) {
      try { conn.close(); } catch {}
    }
    this.p2pConns.clear();
    if (this.hostConn) {
      try { this.hostConn.close(); } catch {}
      this.hostConn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch {}
      this.peer = null;
    }
    this.p2pRoomInternal = null;
  }

  // Unified message dispatcher (handles both WebSocket and WebRTC P2P messages!)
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
  // P2P HOST AUTHORITATIVE LOGIC (Runs in browser when hosting on Vercel!)
  // ===========================================================================
  p2pSerializeRoom() {
    const r = this.p2pRoomInternal;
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

  p2pBroadcast(payload, excludeId = null) {
    for (const [pid, conn] of this.p2pConns.entries()) {
      if (pid !== excludeId && conn.open) {
        conn.send(payload);
      }
    }
    if (excludeId !== this.myId) {
      this.handleProtocolMessage(payload);
    }
  }

  p2pSendTo(targetId, payload) {
    if (targetId === this.myId) {
      this.handleProtocolMessage(payload);
      return;
    }
    const conn = this.p2pConns.get(targetId);
    if (conn && conn.open) conn.send(payload);
  }

  p2pCheckVictory() {
    const r = this.p2pRoomInternal;
    if (!r || r.state !== 'PLAYING') return;
    const aliveHumans = Array.from(r.players.values()).filter((p) => p.alive);
    const aliveBots = r.aliveBots;

    if (r.mode === 'squad') {
      if (aliveHumans.length === 0) {
        r.state = 'LOBBY';
        this.p2pBroadcast({ type: 'match_end', victory: false, winnerName: 'Bots' });
      } else if (aliveBots <= 0) {
        r.state = 'LOBBY';
        this.p2pBroadcast({ type: 'match_end', victory: true, winnerName: 'ESQUADRÃO' });
      }
    } else {
      if (aliveHumans.length + aliveBots <= 1) {
        r.state = 'LOBBY';
        const winner = aliveHumans[0];
        this.p2pBroadcast({
          type: 'match_end',
          victory: Boolean(winner),
          winnerId: winner?.id || null,
          winnerName: winner?.name || 'Bot',
        });
      }
    }
  }

  p2pHostProcessMessage(senderId, msg) {
    const r = this.p2pRoomInternal;
    if (!r) return;
    const sender = r.players.get(senderId);

    if (msg.type === 'p2p_hello') {
      if (r.state !== 'LOBBY') {
        this.p2pSendTo(senderId, { type: 'error', message: 'Partida já está em andamento nesta sala.' });
        return;
      }
      if (r.players.size >= 8) {
        this.p2pSendTo(senderId, { type: 'error', message: 'Sala cheia (máximo 8 jogadores).' });
        return;
      }
      r.players.set(senderId, {
        id: senderId,
        name: String(msg.name || 'SOBREVIVENTE').slice(0, 14),
        skin: msg.skin || 'classic',
        alive: true,
        kills: 0,
      });
      const serialized = this.p2pSerializeRoom();
      this.p2pSendTo(senderId, { type: 'room_joined', room: serialized });
      this.p2pBroadcast({ type: 'room_updated', room: serialized }, senderId);
      return;
    }

    if (!sender) return;

    if (msg.type === 'update_profile') {
      if (msg.name) sender.name = String(msg.name).slice(0, 14);
      if (msg.skin) sender.skin = msg.skin;
      this.p2pBroadcast({ type: 'room_updated', room: this.p2pSerializeRoom() });
    } else if (msg.type === 'set_mode' && senderId === this.myId && r.state === 'LOBBY') {
      r.mode = msg.mode === 'pvp' ? 'pvp' : 'squad';
      this.p2pBroadcast({ type: 'room_updated', room: this.p2pSerializeRoom() });
    } else if (msg.type === 'start_match' && senderId === this.myId && r.state === 'LOBBY') {
      r.state = 'PLAYING';
      r.takenLoot.clear();
      const botCount = Math.max(4, 20 - r.players.size);
      r.aliveBots = botCount;
      for (const p of r.players.values()) {
        p.alive = true;
        p.kills = 0;
      }
      const seed = Math.floor(Math.random() * 1000000);
      const planeAngle = Math.random() * Math.PI * 2;
      this.p2pBroadcast({
        type: 'match_start',
        seed,
        planeAngle,
        botCount,
        room: this.p2pSerializeRoom(),
      });
    } else if (msg.type === 'player_state') {
      this.p2pBroadcast({ ...msg, type: 'remote_state', id: senderId }, senderId);
    } else if (msg.type === 'shoot_vfx') {
      this.p2pBroadcast({ ...msg, type: 'remote_shoot', id: senderId }, senderId);
    } else if (msg.type === 'hit_player') {
      if (r.mode !== 'pvp') return;
      const target = r.players.get(msg.targetId);
      if (!target || !target.alive) return;
      this.p2pSendTo(msg.targetId, {
        type: 'take_damage',
        damage: msg.damage,
        hitPart: msg.hitPart,
        attackerId: senderId,
        attackerName: sender.name,
      });
    } else if (msg.type === 'bot_hit_player' && senderId === this.myId) {
      const target = r.players.get(msg.targetId);
      if (!target || !target.alive) return;
      this.p2pSendTo(msg.targetId, {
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
      this.p2pBroadcast({
        type: 'kill_event',
        killerId: msg.attackerId || null,
        killerName: msg.attackerName || 'Zona Segura',
        victimId: senderId,
        victimName: sender.name,
        isHeadshot: Boolean(msg.isHeadshot),
      });
      this.p2pCheckVictory();
    } else if (msg.type === 'pickup_loot') {
      if (r.takenLoot.has(msg.lootId)) return;
      r.takenLoot.add(msg.lootId);
      this.p2pSendTo(senderId, { type: 'loot_confirmed', lootId: msg.lootId });
      this.p2pBroadcast({ type: 'loot_taken', lootId: msg.lootId }, senderId);
    } else if (msg.type === 'spawn_loot_drop') {
      this.p2pBroadcast({ type: 'remote_loot_spawn', items: msg.items });
    } else if (msg.type === 'gloo_spawn') {
      this.p2pBroadcast({ ...msg, type: 'remote_gloo_spawn' }, senderId);
    } else if (msg.type === 'gloo_damage') {
      this.p2pBroadcast({ ...msg, type: 'remote_gloo_damage' }, senderId);
    } else if (msg.type === 'bots_sync' && senderId === this.myId) {
      r.aliveBots = msg.aliveCount;
      this.p2pBroadcast({ type: 'remote_bots_sync', bots: msg.bots, zone: msg.zone }, this.myId);
      if (msg.aliveCount <= 0) this.p2pCheckVictory();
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
      this.p2pBroadcast({
        type: 'kill_event',
        killerId: msg.killerId,
        killerName: msg.killerName,
        victimId: msg.botId,
        victimName: msg.victimName,
        isHeadshot: Boolean(msg.isHeadshot),
        isBotVictim: true,
      });
      this.p2pCheckVictory();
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
    } else if (this.transport === 'p2p') {
      if (this.p2pRoomInternal) {
        this.p2pHostProcessMessage(this.myId, payload);
      } else if (this.hostConn && this.hostConn.open) {
        this.hostConn.send(payload);
      }
    }
  }

  isInRoom() {
    return Boolean(this.room);
  }

  isHost() {
    return !this.room || this.room.hostId === this.myId;
  }

  createRoom(name, skin, mode = 'squad') {
    if (this.transport === 'ws') {
      this.send({ type: 'create_room', name, skin, mode });
      return;
    }

    // WebRTC P2P Room Creation (works on Vercel!)
    this.destroyPeer();
    const attemptCreate = (retries = 3) => {
      const code = makeRoomCode();
      const peer = new Peer(PEER_PREFIX + code, { config: ICE_CONFIG });
      this.peer = peer;

      peer.on('open', (id) => {
        this.myId = id;
        const players = new Map();
        players.set(id, {
          id,
          name: String(name || 'SOBREVIVENTE').slice(0, 14),
          skin: skin || 'classic',
          alive: true,
          kills: 0,
        });
        this.p2pRoomInternal = {
          code,
          hostId: id,
          mode: mode === 'pvp' ? 'pvp' : 'squad',
          state: 'LOBBY',
          players,
          takenLoot: new Set(),
          aliveBots: 0,
        };
        this.handleProtocolMessage({ type: 'room_joined', room: this.p2pSerializeRoom() });
      });

      peer.on('connection', (conn) => {
        this.p2pConns.set(conn.peer, conn);
        conn.on('data', (data) => {
          this.p2pHostProcessMessage(conn.peer, data);
        });
        conn.on('close', () => {
          this.p2pConns.delete(conn.peer);
          if (this.p2pRoomInternal && this.p2pRoomInternal.players.has(conn.peer)) {
            this.p2pRoomInternal.players.delete(conn.peer);
            this.p2pBroadcast({
              type: 'player_left',
              id: conn.peer,
              room: this.p2pSerializeRoom(),
            });
            this.p2pCheckVictory();
          }
        });
      });

      peer.on('error', (err) => {
        if (err.type === 'unavailable-id' && retries > 0) {
          peer.destroy();
          attemptCreate(retries - 1);
        } else {
          this.emitLocal('error', `Erro P2P ao criar sala (${err.type || 'rede'}).`);
        }
      });
    };

    attemptCreate();
  }

  joinRoom(code, name, skin) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return;

    if (this.transport === 'ws') {
      this.send({ type: 'join_room', code: cleanCode, name, skin });
      return;
    }

    // WebRTC P2P Room Join
    this.destroyPeer();
    const peer = new Peer({ config: ICE_CONFIG });
    this.peer = peer;

    peer.on('open', (id) => {
      this.myId = id;
      const conn = peer.connect(PEER_PREFIX + cleanCode, { reliable: true });
      this.hostConn = conn;

      const timeout = setTimeout(() => {
        if (!this.room) {
          this.emitLocal('error', `Sala "${cleanCode}" não encontrada ou líder offline.`);
        }
      }, 6500);

      conn.on('open', () => {
        clearTimeout(timeout);
        conn.send({ type: 'p2p_hello', name, skin });
      });

      conn.on('data', (data) => {
        clearTimeout(timeout);
        this.handleProtocolMessage(data);
      });

      conn.on('close', () => {
        this.room = null;
        this.clearRemotePlayers();
        this.emitLocal('room', null);
        this.emitLocal('error', 'Conexão com o líder da sala foi encerrada.');
      });

      conn.on('error', () => {
        clearTimeout(timeout);
        this.emitLocal('error', `Não foi possível conectar à sala "${cleanCode}".`);
      });
    });

    peer.on('error', (err) => {
      const msg =
        err.type === 'peer-unavailable'
          ? `Sala "${cleanCode}" não encontrada.`
          : `Falha na conexão P2P (${err.type || 'rede'}).`;
      this.emitLocal('error', msg);
    });
  }

  leaveRoom() {
    if (this.transport === 'ws') {
      this.send({ type: 'leave_room' });
      return;
    }
    this.destroyPeer();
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
      if (this.sendTimer >= 0.05) {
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
