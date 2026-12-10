import * as THREE from 'three';
import { createCharacterRig } from './characterMesh.js';
import { createWeaponInstance, SKIN_PALETTES } from './weapons.js';
import { POIS, mulberry32 } from './world.js';
import { sound } from './audio.js';

const BOT_NAMES = [
  'NOBRU_AI', 'CAPUDO_99', 'GEL_RAPIDO', 'ZE_CARRINHO', 'LOUD_SPARK',
  'MESTRE_BR', 'TROPA_FAVELA', 'ALOK_FAN', 'SNIPER_PRO', 'RUSH_INSANO',
  'BERMUDA_KING', 'MP40_LOVER', 'M1887_DEUS', 'SHADOW_FF', 'AGUIA_SOLO',
  'LOBO_ALFA', 'FURIA_BR', 'TITAN_ZONA', 'BOOYAH_X',
];

const SKIN_KEYS = Object.keys(SKIN_PALETTES);

export class BotManager {
  constructor(scene, world, effects) {
    this.scene = scene;
    this.world = world;
    this.effects = effects;
    this.bots = [];
    this.raycaster = new THREE.Raycaster();
  }

  clear() {
    for (const bot of this.bots) {
      this.scene.remove(bot.rig.root);
    }
    this.bots = [];
  }

  spawnBots(count = 19, seed = 1337) {
    this.clear();
    const rand = mulberry32(seed + 77);
    const weapons = ['mp40', 'scar', 'm4a1', 'm1887', 'awm'];

    for (let i = 0; i < count; i++) {
      const poi = POIS[i % POIS.length];
      const ang = rand() * Math.PI * 2;
      const dist = 12 + rand() * 44;
      const sx = poi.x + Math.cos(ang) * dist;
      const sz = poi.z + Math.sin(ang) * dist;
      const startY = 42 + rand() * 52;

      const skin = SKIN_KEYS[i % SKIN_KEYS.length];
      const bot = {
        id: `bot_${i}`,
        name: BOT_NAMES[i % BOT_NAMES.length],
        isPlayer: false,
        alive: true,
        hp: 165,
        maxHp: 165,
        helmetLv: rand() < 0.35 ? 1 : 0,
        vestLv: rand() < 0.4 ? 1 : 0,
        glooWalls: rand() < 0.5 ? 1 : 0,
        // Bots land unarmed and loot nearby or pick up a weapon shortly after landing
        weapon: createWeaponInstance('fists'),
        lootedWeapon: weapons[Math.floor(rand() * weapons.length)],
        lootDelay: 2.5 + rand() * 4.5,
        position: new THREE.Vector3(sx, startY, sz),
        targetPos: new THREE.Vector3(sx, startY, sz),
        yaw: rand() * Math.PI * 2,
        isParachuting: true,
        moveTarget: new THREE.Vector3(sx, 0, sz),
        thinkTimer: rand() * 0.6,
        fireCooldown: 0.4 + rand() * 0.6,
        strafeDir: rand() < 0.5 ? 1 : -1,
        speed: 0,
        rig: null,
      };

      bot.rig = createCharacterRig(skin, bot);
      bot.rig.setGear(bot.helmetLv, bot.vestLv);
      bot.rig.setWeaponAppearance(bot.weapon);
      bot.rig.root.position.copy(bot.position);
      this.scene.add(bot.rig.root);
      this.bots.push(bot);
    }
  }

  getAllHitMeshes() {
    const list = [];
    for (const bot of this.bots) {
      if (bot.alive && !bot.isParachuting) {
        list.push(...bot.rig.hitMeshes);
      }
    }
    return list;
  }

  takeDamage(bot, rawDmg, hitPart, attacker, onKill) {
    if (!bot.alive) return 0;

    let reduction = 0;
    if (hitPart === 'head' && bot.helmetLv > 0) reduction = 0.25;
    if (hitPart === 'body' && bot.vestLv > 0) reduction = 0.2;

    const dmg = Math.max(1, Math.round(rawDmg * (1 - reduction)));
    bot.hp = Math.max(0, bot.hp - dmg);

    if (bot.alive && bot.hp < 85 && bot.glooWalls > 0 && attacker) {
      bot.glooWalls--;
      const dirYaw = Math.atan2(
        attacker.position.x - bot.position.x,
        attacker.position.z - bot.position.z
      );
      this.world.deployGlooWall(bot.position.x, bot.position.z, dirYaw, null, bot.position.y);
    }

    if (bot.hp <= 0) {
      bot.alive = false;
      bot.rig.root.rotation.x = -Math.PI / 2;
      bot.rig.root.position.y += 0.25;

      const drops = [];
      if (!bot.weapon.def.isFists) {
        drops.push({ type: 'weapon', subType: bot.weapon.id, amount: 1, x: bot.position.x - 0.5, z: bot.position.z, y: bot.position.y });
      }
      drops.push({ type: 'medkit', subType: 'medkit', amount: 1, x: bot.position.x + 0.5, z: bot.position.z + 0.4, y: bot.position.y });
      if (Math.random() < 0.7) {
        drops.push({ type: 'gloowall', subType: 'gloowall', amount: 1, x: bot.position.x, z: bot.position.z - 0.6, y: bot.position.y });
      }
      for (const d of drops) {
        this.world.spawnLootItem(d.type, d.subType, d.amount, d.x, d.z, null, d.y);
      }

      if (onKill) onKill(attacker, bot, hitPart === 'head', drops);
    }

    return dmg;
  }

  // Host simulation update (also considers remote players as targets/allies!)
  update(dt, player, remotePlayers, onKill, onPlayerDamaged, onRemotePlayerDamaged) {
    const aliveEntities = [];
    if (player.alive && player.state === 'GROUND') aliveEntities.push(player);
    if (remotePlayers) {
      for (const rp of remotePlayers.values()) {
        if (rp.alive && rp.state === 'GROUND') aliveEntities.push(rp);
      }
    }
    for (const b of this.bots) {
      if (b.alive && !b.isParachuting) aliveEntities.push(b);
    }

    for (const bot of this.bots) {
      if (!bot.alive) continue;

      if (bot.isParachuting) {
        bot.position.y -= 11 * dt;
        const gy = this.world.getWalkableHeight(bot.position.x, bot.position.z, bot.position.y);
        if (bot.position.y <= gy) {
          bot.position.y = gy;
          bot.isParachuting = false;
        }
        bot.rig.root.position.copy(bot.position);
        bot.rig.updateAnimation(dt, 0, { isParachuting: true });
        continue;
      }

      // Simulate bot looting a gun inside POIs after landing
      if (bot.weapon.def.isFists) {
        bot.lootDelay -= dt;
        if (bot.lootDelay <= 0) {
          bot.weapon = createWeaponInstance(bot.lootedWeapon);
          bot.rig.setWeaponAppearance(bot.weapon);
        }
      }

      if (!this.world.isInsideZone(bot.position.x, bot.position.z)) {
        bot.hp -= this.world.zoneDamagePerSec * dt;
        if (bot.hp <= 0) {
          this.takeDamage(bot, 999, 'body', null, onKill);
          continue;
        }
      }

      bot.fireCooldown = Math.max(0, bot.fireCooldown - dt);
      bot.thinkTimer -= dt;

      let nearestTarget = null;
      let nearestDist = 72;
      for (const other of aliveEntities) {
        if (other === bot) continue;
        const d = bot.position.distanceTo(other.position);
        if (d < nearestDist) {
          nearestDist = d;
          nearestTarget = other;
        }
      }

      const insideZone = this.world.isInsideZone(bot.position.x, bot.position.z);
      let isAiming = false;
      let moveSpeed = 5.4;

      if (!insideZone) {
        bot.moveTarget.set(this.world.zoneCenter.x, 0, this.world.zoneCenter.y);
        moveSpeed = 6.8;
      } else if (nearestTarget && nearestDist < 58 && !bot.weapon.def.isFists) {
        isAiming = true;
        const dx = nearestTarget.position.x - bot.position.x;
        const dz = nearestTarget.position.z - bot.position.z;
        bot.yaw = Math.atan2(dx, dz);

        if (bot.thinkTimer <= 0) {
          bot.thinkTimer = 0.8 + Math.random() * 0.9;
          bot.strafeDir = Math.random() < 0.5 ? 1 : -1;
        }

        const preferredDist = bot.weapon.id === 'm1887' ? 10 : bot.weapon.id === 'awm' ? 35 : 22;
        const dirToTarget = new THREE.Vector3(dx, 0, dz).normalize();
        const side = new THREE.Vector3(-dirToTarget.z, 0, dirToTarget.x).multiplyScalar(bot.strafeDir);

        const desiredMove = side.clone();
        if (nearestDist > preferredDist + 4) desiredMove.addScaledVector(dirToTarget, 0.7);
        if (nearestDist < preferredDist - 4) desiredMove.addScaledVector(dirToTarget, -0.7);
        desiredMove.normalize();

        bot.moveTarget.set(
          bot.position.x + desiredMove.x * 6,
          0,
          bot.position.z + desiredMove.z * 6
        );
        moveSpeed = 4.2;

        if (bot.fireCooldown <= 0) {
          this.botTryShoot(bot, nearestTarget, nearestDist, onKill, onPlayerDamaged, onRemotePlayerDamaged);
        }
      } else if (bot.thinkTimer <= 0) {
        bot.thinkTimer = 2.0 + Math.random() * 2.5;
        const ang = Math.random() * Math.PI * 2;
        const r = Math.random() * Math.max(15, this.world.zoneRadius * 0.75);
        bot.moveTarget.set(
          this.world.zoneCenter.x + Math.cos(ang) * r,
          0,
          this.world.zoneCenter.y + Math.sin(ang) * r
        );
      }

      const mdx = bot.moveTarget.x - bot.position.x;
      const mdz = bot.moveTarget.z - bot.position.z;
      const mDist = Math.hypot(mdx, mdz);
      let actualSpeed = 0;

      if (mDist > 1.2) {
        const vx = (mdx / mDist) * moveSpeed;
        const vz = (mdz / mDist) * moveSpeed;
        const res = this.world.resolveMovement(bot.position.x + vx * dt, bot.position.z + vz * dt, 0.5, bot.position.y);
        bot.position.x = res.x;
        bot.position.z = res.z;
        if (!isAiming) {
          bot.yaw = Math.atan2(vx, vz);
        }
        actualSpeed = moveSpeed;
      }

      bot.speed = actualSpeed;
      bot.position.y = this.world.getWalkableHeight(bot.position.x, bot.position.z, bot.position.y);
      bot.rig.root.position.copy(bot.position);
      bot.rig.root.rotation.y = bot.yaw;
      bot.rig.updateAnimation(dt, actualSpeed, { isAiming });
    }
  }

  // Non-host client interpolation from host bots_sync snapshot
  applyNetworkSnapshot(dt, snapshotBots) {
    if (!snapshotBots) return;
    for (const sb of snapshotBots) {
      const bot = this.bots.find((b) => b.id === sb.id);
      if (!bot) continue;
      bot.alive = sb.alive;
      bot.isParachuting = sb.para;
      if (!bot.alive) {
        bot.rig.root.rotation.x = -Math.PI / 2;
        bot.rig.root.position.set(sb.x, sb.y + 0.25, sb.z);
        continue;
      }
      bot.position.lerp(new THREE.Vector3(sb.x, sb.y, sb.z), Math.min(1, dt * 15));
      bot.yaw = sb.yaw;
      if (sb.w && sb.w !== bot.weapon.id) {
        bot.weapon = createWeaponInstance(sb.w);
        bot.rig.setWeaponAppearance(bot.weapon);
      }
      bot.rig.root.position.copy(bot.position);
      bot.rig.root.rotation.y = bot.yaw;
      bot.rig.updateAnimation(dt, sb.spd || 0, { isParachuting: bot.isParachuting });
    }
  }

  exportSnapshot() {
    return this.bots.map((b) => ({
      id: b.id,
      x: Number(b.position.x.toFixed(1)),
      y: Number(b.position.y.toFixed(1)),
      z: Number(b.position.z.toFixed(1)),
      yaw: Number(b.yaw.toFixed(2)),
      alive: b.alive,
      para: b.isParachuting,
      w: b.weapon.id,
      spd: Number((b.speed || 0).toFixed(1)),
    }));
  }

  botTryShoot(bot, target, dist, onKill, onPlayerDamaged, onRemotePlayerDamaged) {
    const w = bot.weapon;
    const rate = w.id === 'mp40' ? 0.16 : w.id === 'awm' ? 1.65 : w.id === 'm1887' ? 0.75 : 0.25;
    bot.fireCooldown = rate + Math.random() * 0.2;

    const origin = bot.rig.getMuzzleWorldPosition(new THREE.Vector3());
    if (origin.y < bot.position.y + 0.3) {
      origin.set(bot.position.x, bot.position.y + 1.4, bot.position.z);
    }
    this.effects.spawnMuzzleFlash(origin, w.def.color);
    const aimTarget = new THREE.Vector3(target.position.x, target.position.y + 1.25, target.position.z);
    const dir = aimTarget.sub(origin).normalize();

    this.raycaster.set(origin, dir);
    this.raycaster.far = dist;
    const obstacles = this.raycaster.intersectObjects(this.world.raycastTargets, false);
    if (obstacles.length > 0 && obstacles[0].distance < dist - 0.6) {
      const hitMesh = obstacles[0].object;
      if (hitMesh.userData.glooWall) {
        this.world.damageGlooWall(hitMesh.userData.glooWall, w.def.damage);
      }
      this.effects.spawnTracer(origin, obstacles[0].point, w.def.color);
      return;
    }

    const inaccuracy = 0.055;
    dir.x += (Math.random() - 0.5) * inaccuracy;
    dir.y += (Math.random() - 0.5) * inaccuracy;
    dir.z += (Math.random() - 0.5) * inaccuracy;
    dir.normalize();

    const endPoint = origin.clone().addScaledVector(dir, dist);
    this.effects.spawnTracer(origin, endPoint, w.def.color);

    const distToZone = bot.position.distanceTo(this.world.zoneCenter);
    if (target.isPlayer || dist < 45 || distToZone < 80) {
      sound.playShot(w.id, Math.max(0.12, 1 - dist / 90));
    }

    const hitChance = Math.max(0.18, 0.58 - dist * 0.006);
    if (Math.random() < hitChance) {
      const isHead = Math.random() < 0.14;
      const dmg = Math.round(w.def.damage * (isHead ? 1.5 : 0.72));
      this.effects.spawnImpact(
        new THREE.Vector3(target.position.x, target.position.y + (isHead ? 1.7 : 1.15), target.position.z),
        true
      );
      if (target.isPlayer) {
        const dealt = target.takeDamage(dmg, isHead ? 'head' : 'body');
        if (onPlayerDamaged) onPlayerDamaged(dealt, bot);
      } else if (target.isRemotePlayer) {
        if (onRemotePlayerDamaged) onRemotePlayerDamaged(target.id, dmg, isHead ? 'head' : 'body', bot);
      } else {
        this.takeDamage(target, dmg, isHead ? 'head' : 'body', bot, onKill);
      }
    }
  }
}
