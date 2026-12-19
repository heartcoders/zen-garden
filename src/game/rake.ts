import * as THREE from "three";
import type { RakeParams } from "./sand";

/** 3D-Modell des Holzrechens, folgt dem Finger */
export class RakeModel {
  readonly group = new THREE.Group();
  private angle = 0;
  private targetAngle = 0;
  private lift = 1; // 0 = im Sand, 1 = angehoben/unsichtbar
  private active = false;

  constructor(params: RakeParams) {
    // gealtertes Bambus-/Zedernholz
    const wood = new THREE.MeshStandardMaterial({ color: 0x8c7352, roughness: 0.62 });
    const darkWood = new THREE.MeshStandardMaterial({ color: 0x4f3b28, roughness: 0.7 });

    const head = new THREE.Mesh(new THREE.BoxGeometry(params.width + 0.12, 0.12, 0.14), wood);
    head.position.y = 0.19;
    head.castShadow = true;
    this.group.add(head);

    const tineGeo = new THREE.CylinderGeometry(0.024, 0.014, 0.17, 6);
    const count = Math.round(params.width / params.tineSpacing);
    for (let t = 0; t <= count; t++) {
      const tine = new THREE.Mesh(tineGeo, darkWood);
      tine.position.set(-params.width / 2 + t * params.tineSpacing, 0.07, 0);
      tine.castShadow = true;
      this.group.add(tine);
    }

    const handleLen = 3.4;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, handleLen, 10), wood);
    const tilt = 0.95; // rad, gegen die Senkrechte
    handle.rotation.x = tilt;
    handle.position.set(0, 0.2 + Math.cos(tilt) * handleLen * 0.5, Math.sin(tilt) * handleLen * 0.5);
    handle.castShadow = true;
    this.group.add(handle);

    this.group.visible = false;
  }

  setActive(on: boolean) {
    this.active = on;
    if (on) this.group.visible = true;
  }

  /** Richtung der Bewegung (normiert). Der Kopf ist symmetrisch – wir drehen minimal. */
  setDirection(dirX: number, dirZ: number) {
    let a = Math.atan2(dirX, dirZ);
    const diff = (x: number) => Math.atan2(Math.sin(x - this.angle), Math.cos(x - this.angle));
    if (Math.abs(diff(a + Math.PI)) < Math.abs(diff(a))) a += Math.PI;
    this.targetAngle = this.angle + diff(a);
  }

  /** Startausrichtung: Stiel zeigt zur Kamera */
  resetAngle(cameraAngle: number) {
    this.angle = this.targetAngle = cameraAngle;
  }

  update(x: number, y: number, z: number, dt: number) {
    const k = 1 - Math.exp(-dt * 18);
    this.angle += (this.targetAngle - this.angle) * k;
    this.lift += ((this.active ? 0 : 1) - this.lift) * (1 - Math.exp(-dt * 12));
    this.group.position.set(x, y + this.lift * 0.6, z);
    this.group.rotation.y = this.angle;
    if (!this.active && this.lift > 0.95) this.group.visible = false;
  }
}
