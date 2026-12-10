import * as THREE from 'three';
import { createCharacterRig } from './characterMesh.js';
import { createWeaponInstance } from './weapons.js';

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
    this.connected = false;
    this.myId = null;
    this.room = null;
    this.remotePlayers = new Map(); // id -> { id, name, skin, rig, targetPos, position, yaw, ... }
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
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws`;
    this.ws = new WebSocket(url);

    this.ws.addEventListener('open', () => {
      this.connected = true;
      this.emitLocal('connection', true);
    });

    this.ws.addEventListener('close', () => {
      this.connected = false;
      this.room = null;
      this.clearRemotePlayers();
      this.emitLocal('connection', false);
    });

    this.ws.addEventListener('message', (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }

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
        this.room.state = 'LOBBY';
        this.emitLocal('match_end', msg);
      } else if (msg.type === 'error') {
        this.emitLocal('error', msg.message);
      }
    });
  }

  send(payload) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  isInRoom() {
    return Boolean(this.room);
  }

  isHost() {
    return !this.room || this.room.hostId === this.myId;
  }

  createRoom(name, skin, mode = 'squad') {
    this.send({ type: 'create_room', name, skin, mode });
  }

  joinRoom(code, name, skin) {
    this.send({ type: 'join_room', code, name, skin });
  }

  leaveRoom() {
    this.send({ type: 'leave_room' });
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
    // Interpolate remote players smoothly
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

    // Send local player state at 20Hz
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
