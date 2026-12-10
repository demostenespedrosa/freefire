import * as THREE from 'three';

export class EffectsManager {
  constructor(scene) {
    this.scene = scene;
    this.tracers = [];
    this.impacts = [];
    this.flashes = [];
    this.sparks = [];
  }

  spawnMuzzleFlash(pos, color = 0xffbb33) {
    const mesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.18, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 })
    );
    mesh.position.copy(pos);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    this.scene.add(mesh);

    const light = new THREE.PointLight(color, 3.5, 8);
    light.position.copy(pos);
    this.scene.add(light);

    this.flashes.push({ mesh, light, life: 0.05 });
  }

  spawnTracer(start, end, color = 0xffdd55) {
    const dir = end.clone().sub(start);
    const len = dir.length();
    if (len < 0.05) return;

    const geo = new THREE.CylinderGeometry(0.018, 0.018, len, 5);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
    });
    const beam = new THREE.Mesh(geo, mat);
    beam.position.copy(start).lerp(end, 0.5);
    beam.lookAt(end);
    this.scene.add(beam);
    this.tracers.push({ beam, life: 0.07 });
  }

  spawnImpact(pos, isBlood = false) {
    const col = isBlood ? 0xff2e4c : 0xffc400;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(isBlood ? 0.16 : 0.11, 8, 8),
      new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.95,
      })
    );
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.impacts.push({ mesh, life: 0.15 });

    // Multi-spark burst particles
    const count = isBlood ? 5 : 4;
    for (let i = 0; i < count; i++) {
      const spark = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 0.05, 0.05),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9 })
      );
      spark.position.copy(pos);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 6,
        1.5 + Math.random() * 3.5,
        (Math.random() - 0.5) * 6
      );
      this.scene.add(spark);
      this.sparks.push({ spark, vel, life: 0.24 });
    }
  }

  update(dt) {
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life -= dt;
      f.mesh.scale.setScalar(1 + (0.05 - f.life) * 14);
      if (f.life <= 0) {
        this.scene.remove(f.mesh);
        this.scene.remove(f.light);
        f.mesh.geometry.dispose();
        f.mesh.material.dispose();
        this.flashes.splice(i, 1);
      }
    }

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      t.beam.material.opacity = Math.max(0, t.life / 0.07);
      if (t.life <= 0) {
        this.scene.remove(t.beam);
        t.beam.geometry.dispose();
        t.beam.material.dispose();
        this.tracers.splice(i, 1);
      }
    }

    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const imp = this.impacts[i];
      imp.life -= dt;
      const scale = 1 + (0.15 - imp.life) * 6;
      imp.mesh.scale.setScalar(scale);
      imp.mesh.material.opacity = Math.max(0, imp.life / 0.15);
      if (imp.life <= 0) {
        this.scene.remove(imp.mesh);
        imp.mesh.geometry.dispose();
        imp.mesh.material.dispose();
        this.impacts.splice(i, 1);
      }
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      s.vel.y -= 14 * dt;
      s.spark.position.addScaledVector(s.vel, dt);
      s.spark.material.opacity = Math.max(0, s.life / 0.24);
      if (s.life <= 0) {
        this.scene.remove(s.spark);
        s.spark.geometry.dispose();
        s.spark.material.dispose();
        this.sparks.splice(i, 1);
      }
    }
  }
}
