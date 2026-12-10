import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || '0.0.0.0';
const isProd = process.argv.includes('--prod') || process.env.NODE_ENV === 'production';

const rooms = new Map();

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? makeRoomCode() : code;
}

function serializeRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    mode: room.mode,
    state: room.state,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      skin: p.skin,
      ready: p.ready,
      alive: p.alive,
      kills: p.kills,
    })),
  };
}

function broadcast(room, payload, excludeId = null) {
  const msg = JSON.stringify(payload);
  for (const p of room.players.values()) {
    if (p.id !== excludeId && p.ws.readyState === 1) {
      p.ws.send(msg);
    }
  }
}

function send(ws, payload) {
  if (ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function checkRoomVictory(room) {
  if (room.state !== 'PLAYING') return;
  const aliveHumans = Array.from(room.players.values()).filter((p) => p.alive);
  const aliveBotsCount = room.aliveBots;

  if (room.mode === 'squad') {
    // Co-op: win when all bots are dead and at least 1 human is alive
    if (aliveHumans.length === 0) {
      room.state = 'LOBBY';
      broadcast(room, { type: 'match_end', victory: false, winnerName: 'Bots' });
    } else if (aliveBotsCount <= 0) {
      room.state = 'LOBBY';
      broadcast(room, { type: 'match_end', victory: true, winnerName: 'ESQUADRÃO' });
    }
  } else {
    // PvP + Bots: win when total alive <= 1
    const totalAlive = aliveHumans.length + aliveBotsCount;
    if (totalAlive <= 1) {
      room.state = 'LOBBY';
      const winner = aliveHumans[0];
      broadcast(room, {
        type: 'match_end',
        victory: Boolean(winner),
        winnerId: winner?.id || null,
        winnerName: winner?.name || 'Bot',
      });
    }
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

async function startServer() {
  let vite = null;
  if (!isProd) {
    const { createServer } = await import('vite');
    vite = await createServer({
      server: { middlewareMode: true, hmr: { port: 24678 } },
      appType: 'spa',
    });
  }

  const server = http.createServer((req, res) => {
    if (vite) {
      vite.middlewares(req, res);
      return;
    }
    const urlPath = (req.url || '/').split('?')[0];
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const filePath = path.join(__dirname, 'dist', rel);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    } else {
      const fallback = path.join(__dirname, 'dist', 'index.html');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(fallback).pipe(res);
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const clientId = 'p_' + Math.random().toString(36).slice(2, 9);
    let currentRoom = null;

    send(ws, { type: 'welcome', id: clientId });

    function leaveCurrentRoom() {
      if (!currentRoom) return;
      const room = currentRoom;
      currentRoom = null;
      room.players.delete(clientId);
      if (room.players.size === 0) {
        rooms.delete(room.code);
        return;
      }
      if (room.hostId === clientId) {
        room.hostId = room.players.keys().next().value;
      }
      broadcast(room, { type: 'player_left', id: clientId, room: serializeRoom(room) });
    }

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (msg.type === 'create_room') {
        leaveCurrentRoom();
        const code = makeRoomCode();
        const room = {
          code,
          hostId: clientId,
          mode: msg.mode === 'pvp' ? 'pvp' : 'squad',
          state: 'LOBBY',
          players: new Map(),
          takenLoot: new Set(),
          aliveBots: 0,
        };
        room.players.set(clientId, {
          id: clientId,
          name: (msg.name || 'SOBREVIVENTE').slice(0, 14),
          skin: msg.skin || 'classic',
          ready: true,
          alive: true,
          kills: 0,
          ws,
        });
        rooms.set(code, room);
        currentRoom = room;
        send(ws, { type: 'room_joined', room: serializeRoom(room) });
        return;
      }

      if (msg.type === 'join_room') {
        const code = String(msg.code || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          send(ws, { type: 'error', message: `Sala "${code}" não encontrada.` });
          return;
        }
        if (room.state !== 'LOBBY') {
          send(ws, { type: 'error', message: 'Partida já está em andamento nesta sala.' });
          return;
        }
        if (room.players.size >= 8) {
          send(ws, { type: 'error', message: 'Sala cheia (máximo 8 jogadores).' });
          return;
        }
        leaveCurrentRoom();
        room.players.set(clientId, {
          id: clientId,
          name: (msg.name || 'SOBREVIVENTE').slice(0, 14),
          skin: msg.skin || 'classic',
          ready: true,
          alive: true,
          kills: 0,
          ws,
        });
        currentRoom = room;
        send(ws, { type: 'room_joined', room: serializeRoom(room) });
        broadcast(room, { type: 'room_updated', room: serializeRoom(room) }, clientId);
        return;
      }

      if (msg.type === 'leave_room') {
        leaveCurrentRoom();
        send(ws, { type: 'room_left' });
        return;
      }

      if (!currentRoom) return;
      const room = currentRoom;
      const player = room.players.get(clientId);
      if (!player) return;

      if (msg.type === 'update_profile') {
        if (msg.name) player.name = String(msg.name).slice(0, 14);
        if (msg.skin) player.skin = msg.skin;
        broadcast(room, { type: 'room_updated', room: serializeRoom(room) });
        return;
      }

      if (msg.type === 'set_mode' && room.hostId === clientId && room.state === 'LOBBY') {
        room.mode = msg.mode === 'pvp' ? 'pvp' : 'squad';
        broadcast(room, { type: 'room_updated', room: serializeRoom(room) });
        return;
      }

      if (msg.type === 'start_match' && room.hostId === clientId && room.state === 'LOBBY') {
        room.state = 'PLAYING';
        room.takenLoot.clear();
        const totalSurvivors = 20;
        const botCount = Math.max(4, totalSurvivors - room.players.size);
        room.aliveBots = botCount;
        for (const p of room.players.values()) {
          p.alive = true;
          p.kills = 0;
        }
        const seed = Math.floor(Math.random() * 1000000);
        const planeAngle = Math.random() * Math.PI * 2;
        broadcast(room, {
          type: 'match_start',
          seed,
          planeAngle,
          botCount,
          room: serializeRoom(room),
        });
        return;
      }

      if (msg.type === 'player_state') {
        broadcast(
          room,
          {
            type: 'remote_state',
            id: clientId,
            x: msg.x,
            y: msg.y,
            z: msg.z,
            yaw: msg.yaw,
            pitch: msg.pitch,
            state: msg.state,
            crouch: msg.crouch,
            aim: msg.aim,
            weaponId: msg.weaponId,
            helmetLv: msg.helmetLv,
            vestLv: msg.vestLv,
            hp: msg.hp,
            alive: msg.alive,
            speed: msg.speed,
          },
          clientId
        );
        return;
      }

      if (msg.type === 'shoot_vfx') {
        broadcast(
          room,
          {
            type: 'remote_shoot',
            id: clientId,
            start: msg.start,
            end: msg.end,
            color: msg.color,
            weaponId: msg.weaponId,
          },
          clientId
        );
        return;
      }

      if (msg.type === 'hit_player') {
        if (room.mode !== 'pvp') return; // No friendly fire in squad mode!
        const target = room.players.get(msg.targetId);
        if (!target || !target.alive) return;
        send(target.ws, {
          type: 'take_damage',
          damage: msg.damage,
          hitPart: msg.hitPart,
          attackerId: clientId,
          attackerName: player.name,
        });
        return;
      }

      if (msg.type === 'bot_hit_player' && room.hostId === clientId) {
        const target = room.players.get(msg.targetId);
        if (!target || !target.alive) return;
        send(target.ws, {
          type: 'take_damage',
          damage: msg.damage,
          hitPart: msg.hitPart,
          attackerId: null,
          attackerName: msg.attackerName || 'Bot',
        });
        return;
      }

      if (msg.type === 'player_died') {
        if (!player.alive) return;
        player.alive = false;
        const killer = msg.attackerId ? room.players.get(msg.attackerId) : null;
        if (killer) killer.kills++;
        broadcast(room, {
          type: 'kill_event',
          killerId: msg.attackerId || null,
          killerName: msg.attackerName || 'Zona Segura',
          victimId: clientId,
          victimName: player.name,
          isHeadshot: Boolean(msg.isHeadshot),
        });
        checkRoomVictory(room);
        return;
      }

      if (msg.type === 'pickup_loot') {
        if (room.takenLoot.has(msg.lootId)) return;
        room.takenLoot.add(msg.lootId);
        send(ws, { type: 'loot_confirmed', lootId: msg.lootId });
        broadcast(room, { type: 'loot_taken', lootId: msg.lootId }, clientId);
        return;
      }

      if (msg.type === 'spawn_loot_drop') {
        broadcast(room, {
          type: 'remote_loot_spawn',
          items: msg.items,
        });
        return;
      }

      if (msg.type === 'gloo_spawn') {
        broadcast(
          room,
          {
            type: 'remote_gloo_spawn',
            glooId: msg.glooId,
            x: msg.x,
            z: msg.z,
            yaw: msg.yaw,
          },
          clientId
        );
        return;
      }

      if (msg.type === 'gloo_damage') {
        broadcast(
          room,
          {
            type: 'remote_gloo_damage',
            glooId: msg.glooId,
            damage: msg.damage,
          },
          clientId
        );
        return;
      }

      // Host-authoritative Bot & Zone synchronization
      if (room.hostId === clientId && msg.type === 'bots_sync') {
        room.aliveBots = msg.aliveCount;
        broadcast(room, { type: 'remote_bots_sync', bots: msg.bots, zone: msg.zone }, clientId);
        if (msg.aliveCount <= 0) {
          checkRoomVictory(room);
        }
        return;
      }

      if (msg.type === 'bot_hit') {
        const host = room.players.get(room.hostId);
        if (host) {
          send(host.ws, {
            type: 'remote_bot_hit',
            botId: msg.botId,
            damage: msg.damage,
            hitPart: msg.hitPart,
            attackerId: clientId,
            attackerName: player.name,
          });
        }
        return;
      }

      if (room.hostId === clientId && msg.type === 'bot_killed') {
        room.aliveBots = msg.aliveCount;
        const killer = msg.killerId ? room.players.get(msg.killerId) : null;
        if (killer) killer.kills++;
        broadcast(room, {
          type: 'kill_event',
          killerId: msg.killerId,
          killerName: msg.killerName,
          victimId: msg.botId,
          victimName: msg.victimName,
          isHeadshot: Boolean(msg.isHeadshot),
          isBotVictim: true,
        });
        checkRoomVictory(room);
      }
    });

    ws.on('close', () => {
      leaveCurrentRoom();
    });
  });

  server.listen(PORT, HOST, () => {
    console.log(`FIRE ZONE server running on http://127.0.0.1:${PORT}`);
  });
}

startServer();
