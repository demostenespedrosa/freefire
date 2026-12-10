import * as THREE from 'three';
import { createCharacterRig } from './characterMesh.js';
import { createWeaponInstance } from './weapons.js';
import { getTerrainHeight } from './world.js';
import { sound } from './audio.js';

export class PlayerController {
  constructor(scene, world, skinKey = 'classic') {
    this.scene = scene;
    this.world = world;
    this.isPlayer = true;
    this.name = 'SOBREVIVENTE';

    this.rig = createCharacterRig(skinKey, this);
    this.scene.add(this.rig.root);

    this.position = new THREE.Vector3(0, 108, 0);
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = -0.15;

    this.alive = true;
    this.hp = 200;
    this.maxHp = 200;
    this.helmetLv = 0;
    this.helmetDur = 0;
    this.vestLv = 0;
    this.vestDur = 0;

    // Everyone starts completely unarmed with 0 gear!
    this.medkits = 0;
    this.glooWalls = 0;
    this.slots = [null, null, createWeaponInstance('fists')];
    this.activeSlot = 2;

    this.state = 'PLANE';
    this.isGrounded = true;
    this.isCrouching = false;
    this.isAiming = false;
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.healTimer = 0;
    this.swingTimer = 0;
    this.recoilPitch = 0;
    this.damageFlash = 0;
    this.currentSpeed = 0;

    this.kills = 0;
    this.damageDealt = 0;
    this.headshots = 0;

    this.camRaycaster = new THREE.Raycaster();
    this.onRequestPickup = null;
    this.onDeployGloo = null;

    this.rig.setWeaponAppearance(this.getActiveWeapon());
  }

  reset(skinKey, name) {
    this.name = name || 'SOBREVIVENTE';
    this.rig.setPalette(skinKey);
    this.alive = true;
    this.hp = 200;
    this.helmetLv = 0;
    this.helmetDur = 0;
    this.vestLv = 0;
    this.vestDur = 0;
    this.rig.setGear(0, 0);

    // Zero weapons, zero armor, zero utility — loot everything inside houses & hangars!
    this.medkits = 0;
    this.glooWalls = 0;
    this.slots = [null, null, createWeaponInstance('fists')];
    this.activeSlot = 2;
    this.rig.setWeaponAppearance(this.getActiveWeapon());

    this.state = 'PLANE';
    this.position.copy(this.world.planePos);
    this.velocity.set(0, 0, 0);
    this.yaw = Math.atan2(this.world.planeDir.x, this.world.planeDir.z);
    this.pitch = -0.35;
    this.isCrouching = false;
    this.isAiming = false;
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.healTimer = 0;
    this.swingTimer = 0;
    this.recoilPitch = 0;
    this.damageFlash = 0;
    this.currentSpeed = 0;

    this.kills = 0;
    this.damageDealt = 0;
    this.headshots = 0;

    this.rig.root.visible = false;
  }

  getActiveWeapon() {
    return this.slots[this.activeSlot];
  }

  switchSlot(index) {
    if (index < 0 || index > 2) return;
    if (!this.slots[index] || index === this.activeSlot) return;
    this.activeSlot = index;
    this.reloadTimer = 0;
    this.healTimer = 0;
    this.isAiming = false;
    this.rig.setWeaponAppearance(this.getActiveWeapon());
  }

  jumpFromPlane() {
    if (this.state !== 'PLANE') return;
    this.state = 'PARACHUTE';
    this.position.copy(this.world.planePos);
    this.position.y -= 3;
    this.velocity.set(0, -8, 0);
    this.rig.root.visible = true;
    this.pitch = -0.3;
  }

  startReload() {
    const w = this.getActiveWeapon();
    if (!w || w.def.isMelee) return;
    if (this.reloadTimer > 0 || w.mag >= w.def.magSize || w.reserve <= 0) return;
    this.reloadTimer = w.def.reloadTime;
    this.healTimer = 0;
    sound.playReload();
  }

  startMedkit() {
    if (this.state !== 'GROUND' || !this.alive) return;
    if (this.medkits <= 0 || this.hp >= this.maxHp || this.healTimer > 0) return;
    this.healTimer = 2.4;
    this.reloadTimer = 0;
    this.isAiming = false;
  }

  useGlooWall() {
    if (this.state !== 'GROUND' || !this.alive) return false;
    if (this.glooWalls <= 0) return false;
    this.glooWalls--;
    const gw = this.world.deployGlooWall(this.position.x, this.position.z, this.yaw, null, this.position.y);
    sound.playGlooWall();
    if (this.onDeployGloo) {
      this.onDeployGloo(gw, this.position.x, this.position.z, this.yaw);
    }
    return true;
  }

  takeDamage(rawDmg, hitPart = 'body') {
    if (!this.alive || this.state !== 'GROUND') return 0;
    let reduction = 0;
    if (hitPart === 'head' && this.helmetLv > 0) {
      reduction = this.helmetLv === 1 ? 0.25 : this.helmetLv === 2 ? 0.4 : 0.55;
      this.helmetDur -= rawDmg * 0.5;
      if (this.helmetDur <= 0) {
        this.helmetLv = 0;
        this.helmetDur = 0;
      }
    } else if (hitPart === 'body' && this.vestLv > 0) {
      reduction = this.vestLv === 1 ? 0.22 : this.vestLv === 2 ? 0.38 : 0.52;
      this.vestDur -= rawDmg * 0.5;
      if (this.vestDur <= 0) {
        this.vestLv = 0;
        this.vestDur = 0;
      }
    }
    this.rig.setGear(this.helmetLv, this.vestLv);
    const finalDmg = Math.max(1, Math.round(rawDmg * (1 - reduction)));
    this.hp = Math.max(0, this.hp - finalDmg);
    this.damageFlash = 0.28;
    if (this.hp <= 0) {
      this.alive = false;
    }
    return finalDmg;
  }

  canAutoPickup(item) {
    if (!item || !item.active) return false;
    if (item.type === 'medkit') return this.medkits < 6;
    if (item.type === 'gloowall') return this.glooWalls < 6;
    if (item.type === 'helmet') return item.subType > this.helmetLv || (item.subType === this.helmetLv && this.helmetDur < 80);
    if (item.type === 'vest') return item.subType > this.vestLv || (item.subType === this.vestLv && this.vestDur < 80);
    if (item.type === 'weapon') {
      if (item.subType === 'katana') return this.slots[2]?.id === 'fists';
      return !this.slots[0] || !this.slots[1];
    }
    return false;
  }

  applyPickedItem(item) {
    if (!item || !item.active) return false;

    if (item.type === 'medkit') {
      if (this.medkits >= 6) return false;
      this.medkits += item.amount;
    } else if (item.type === 'gloowall') {
      if (this.glooWalls >= 6) return false;
      this.glooWalls += item.amount;
    } else if (item.type === 'helmet') {
      if (item.subType <= this.helmetLv && this.helmetDur >= 80) return false;
      this.helmetLv = Math.max(this.helmetLv, item.subType);
      this.helmetDur = 100 * this.helmetLv;
      this.rig.setGear(this.helmetLv, this.vestLv);
    } else if (item.type === 'vest') {
      if (item.subType <= this.vestLv && this.vestDur >= 80) return false;
      this.vestLv = Math.max(this.vestLv, item.subType);
      this.vestDur = 120 * this.vestLv;
      this.rig.setGear(this.helmetLv, this.vestLv);
    } else if (item.type === 'weapon') {
      if (item.subType === 'katana') {
        this.slots[2] = createWeaponInstance('katana');
        if (this.activeSlot === 2) this.rig.setWeaponAppearance(this.getActiveWeapon());
      } else {
        let sameFound = false;
        for (let i = 0; i < 2; i++) {
          if (this.slots[i] && this.slots[i].id === item.subType) {
            this.slots[i].reserve += this.slots[i].def.magSize;
            sameFound = true;
            break;
          }
        }
        if (!sameFound) {
          const targetSlot = !this.slots[0] ? 0 : !this.slots[1] ? 1 : this.activeSlot < 2 ? this.activeSlot : 0;
          this.slots[targetSlot] = createWeaponInstance(item.subType);
          this.activeSlot = targetSlot;
          this.reloadTimer = 0;
          this.rig.setWeaponAppearance(this.getActiveWeapon());
        }
      }
    } else if (item.type === 'ammo') {
      for (let i = 0; i < 2; i++) {
        if (this.slots[i]) this.slots[i].reserve += this.slots[i].def.magSize;
      }
    }

    item.active = false;
    this.world.group.remove(item.mesh);
    sound.playLoot();
    return true;
  }

  pickupItem(item) {
    if (!item || !item.active) return false;
    if (this.onRequestPickup) {
      this.onRequestPickup(item);
      return true;
    }
    return this.applyPickedItem(item);
  }

  update(dt, keys, camera, autoLootEnabled) {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.swingTimer = Math.max(0, this.swingTimer - dt);
    this.damageFlash = Math.max(0, this.damageFlash - dt);
    this.recoilPitch = Math.max(0, this.recoilPitch - dt * 0.25);

    if (this.state === 'PLANE') {
      this.world.planePos.addScaledVector(this.world.planeDir, 32 * dt);
      this.world.planeMesh.position.copy(this.world.planePos);
      this.position.copy(this.world.planePos);

      if (Math.hypot(this.position.x, this.position.z) > 195 && this.position.dot(this.world.planeDir) > 0) {
        this.jumpFromPlane();
      }
      this.updateCamera(camera, dt);
      return;
    }

    if (this.state === 'PARACHUTE') {
      const diving = keys['KeyW'] || keys['ArrowUp'];
      const fwdSpeed = diving ? 26 : 15;
      const dropSpeed = diving ? -19 : -10;

      const moveDir = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      const rightDir = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

      const steer = new THREE.Vector3();
      if (diving) steer.add(moveDir);
      if (keys['KeyS']) steer.addScaledVector(moveDir, -0.4);
      if (keys['KeyA']) steer.addScaledVector(rightDir, 0.8);
      if (keys['KeyD']) steer.addScaledVector(rightDir, -0.8);
      if (steer.lengthSq() > 0) steer.normalize();

      this.position.x += steer.x * fwdSpeed * dt;
      this.position.z += steer.z * fwdSpeed * dt;
      this.position.y += dropSpeed * dt;

      const groundY = this.world.getWalkableHeight(this.position.x, this.position.z, this.position.y);
      if (this.position.y <= groundY + 0.15) {
        this.position.y = groundY;
        this.state = 'GROUND';
        this.isGrounded = true;
      }

      this.rig.root.position.copy(this.position);
      this.rig.root.rotation.y = this.yaw;
      this.rig.updateAnimation(dt, 0, { isParachuting: true });
      this.updateCamera(camera, dt);
      return;
    }

    if (!this.alive) {
      this.rig.root.rotation.x = -Math.PI / 2;
      this.updateCamera(camera, dt);
      return;
    }

    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const w = this.getActiveWeapon();
        if (w && !w.def.isMelee) {
          const needed = w.def.magSize - w.mag;
          const transfer = Math.min(needed, w.reserve);
          w.mag += transfer;
          w.reserve -= transfer;
        }
      }
    }

    if (this.healTimer > 0) {
      this.healTimer -= dt;
      if (this.healTimer <= 0 && this.medkits > 0) {
        this.medkits--;
        this.hp = Math.min(this.maxHp, this.hp + 75);
        sound.playHeal();
      }
    }

    const forward = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const move = new THREE.Vector3();

    if (keys['KeyW'] || keys['ArrowUp']) move.add(forward);
    if (keys['KeyS'] || keys['ArrowDown']) move.sub(forward);
    if (keys['KeyA'] || keys['ArrowLeft']) move.add(right);
    if (keys['KeyD'] || keys['ArrowRight']) move.sub(right);

    const isMoving = move.lengthSq() > 0;
    if (isMoving) move.normalize();

    const sprinting = (keys['ShiftLeft'] || keys['ShiftRight']) && !this.isAiming && !this.isCrouching && this.healTimer <= 0;
    let speed = 6.2;
    if (sprinting) speed = 9.4;
    if (this.isCrouching) speed = 3.5;
    if (this.isAiming) speed = 3.8;
    if (this.healTimer > 0) speed = 2.0;

    this.currentSpeed = isMoving ? speed : 0;

    const targetX = this.position.x + move.x * speed * dt;
    const targetZ = this.position.z + move.z * speed * dt;
    const resolved = this.world.resolveMovement(targetX, targetZ, 0.48, this.position.y);
    this.position.x = resolved.x;
    this.position.z = resolved.z;

    const floorY = this.world.getWalkableHeight(this.position.x, this.position.z, this.position.y);
    if (keys['Space'] && this.isGrounded) {
      this.velocity.y = 8.2;
      this.isGrounded = false;
      this.isCrouching = false;
    }
    this.velocity.y -= 22 * dt;
    this.position.y += this.velocity.y * dt;
    if (this.position.y <= floorY) {
      this.position.y = floorY;
      this.velocity.y = 0;
      this.isGrounded = true;
    }

    if (autoLootEnabled) {
      for (const item of this.world.lootItems) {
        if (!item.active) continue;
        const d = Math.hypot(item.x - this.position.x, item.z - this.position.z);
        const dy = Math.abs(item.y - (this.position.y + 0.45));
        if (d < 2.2 && dy < 1.8 && this.canAutoPickup(item)) {
          this.pickupItem(item);
        }
      }
    }

    if (!this.world.isInsideZone(this.position.x, this.position.z)) {
      this.hp = Math.max(0, this.hp - this.world.zoneDamagePerSec * dt);
      if (this.hp <= 0) {
        this.alive = false;
      }
    }

    this.rig.root.position.copy(this.position);
    this.rig.root.rotation.y = this.yaw;
    this.rig.updateAnimation(dt, this.currentSpeed, {
      isAiming: this.isAiming,
      isCrouching: this.isCrouching,
      swingTimer: this.swingTimer,
    });

    this.updateCamera(camera, dt);
  }

  findNearestLoot() {
    let best = null;
    let bestDist = 2.8;
    for (const item of this.world.lootItems) {
      if (!item.active) continue;
      const d = Math.hypot(item.x - this.position.x, item.z - this.position.z);
      const dy = Math.abs(item.y - (this.position.y + 0.45));
      if (d < bestDist && dy < 1.8) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  }

  updateCamera(camera, dt) {
    const w = this.getActiveWeapon();
    if (this.state === 'PLANE') {
      const behind = this.world.planeDir.clone().multiplyScalar(-26);
      camera.position.copy(this.world.planePos).add(behind).add(new THREE.Vector3(0, 10, 0));
      camera.lookAt(this.world.planePos.clone().addScaledVector(this.world.planeDir, 20));
      camera.fov += (70 - camera.fov) * Math.min(1, dt * 10);
      camera.updateProjectionMatrix();
      return;
    }

    const effectivePitch = Math.max(-1.1, Math.min(1.0, this.pitch + this.recoilPitch));
    const targetFov = this.isAiming && w ? w.def.adsFov : this.state === 'PARACHUTE' ? 76 : 65;
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 14);
    camera.updateProjectionMatrix();

    if (this.isAiming && w && w.def.isSniper && this.state === 'GROUND') {
      this.rig.root.visible = false;
      const eyeHeight = this.isCrouching ? 1.25 : 1.65;
      camera.position.set(this.position.x, this.position.y + eyeHeight, this.position.z);
      const lookDir = new THREE.Vector3(
        Math.sin(this.yaw) * Math.cos(effectivePitch),
        Math.sin(effectivePitch),
        Math.cos(this.yaw) * Math.cos(effectivePitch)
      );
      camera.lookAt(camera.position.clone().add(lookDir));
      return;
    }

    this.rig.root.visible = true;

    const camDist = this.state === 'PARACHUTE' ? 7.5 : this.isAiming ? 2.2 : 3.9;
    const shoulderOffset = this.state === 'PARACHUTE' ? 0 : this.isAiming ? -0.58 : -0.52;
    const targetHeight = this.state === 'PARACHUTE' ? 1.6 : this.isCrouching ? 1.25 : 1.65;

    const lookAtTarget = new THREE.Vector3(
      this.position.x,
      this.position.y + targetHeight,
      this.position.z
    );

    const forward = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(effectivePitch),
      Math.sin(effectivePitch),
      Math.cos(this.yaw) * Math.cos(effectivePitch)
    );
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    const desiredPos = lookAtTarget
      .clone()
      .addScaledVector(forward, -camDist)
      .addScaledVector(right, shoulderOffset);

    // Camera wall/ceiling collision so indoor exploration inside houses & hangars never clips!
    if (this.state === 'GROUND') {
      const toCam = desiredPos.clone().sub(lookAtTarget);
      const dist = toCam.length();
      if (dist > 0.1) {
        this.camRaycaster.set(lookAtTarget, toCam.normalize());
        this.camRaycaster.far = dist;
        const hits = this.camRaycaster.intersectObjects(this.world.raycastTargets, false);
        if (hits.length > 0 && hits[0].distance < dist) {
          desiredPos.copy(lookAtTarget).addScaledVector(toCam.normalize(), Math.max(0.55, hits[0].distance - 0.25));
        }
      }
    }

    const groundAtCam = getTerrainHeight(desiredPos.x, desiredPos.z) + 0.45;
    if (desiredPos.y < groundAtCam) desiredPos.y = groundAtCam;

    camera.position.copy(desiredPos);
    camera.lookAt(lookAtTarget.clone().addScaledVector(forward, 18));
  }
}
