import * as THREE from "three";
import type { SandField } from "./sand";
import { WATER_Y } from "./basin";

const MAX = 1600;
const GRAVITY = 14;

function dotTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.55, "rgba(255,255,255,0.9)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Hochgeschleuderte Sandkörner/-klumpen, die wieder auf dem Sand landen */
export class SandSpray {
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private vol = new Float32Array(MAX);
  private col = new Float32Array(MAX * 3);
  private count = 0;
  private geo: THREE.BufferGeometry;

  constructor() {
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({
      size: 0.05,
      sizeAttenuation: true,
      vertexColors: true,
      map: dotTexture(),
      alphaTest: 0.4,
      transparent: false,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, vol: number) {
    if (this.count >= MAX) return;
    const i = this.count++;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.vol[i] = vol;
    const tone = 0.62 + Math.random() * 0.18;
    this.col.set([tone, tone * 0.9, tone * 0.74], i * 3);
  }

  /** Ein Sandkorn fällt ins Wasser */
  onWater: ((x: number, z: number, vol: number) => void) | null = null;

  update(dt: number, sand: SandField) {
    const p = this.pos;
    const v = this.vel;
    let i = 0;
    while (i < this.count) {
      const o = i * 3;
      v[o + 1] = v[o + 1]! - GRAVITY * dt;
      const drag = Math.exp(-dt * 1.5);
      v[o] = v[o]! * drag;
      v[o + 2] = v[o + 2]! * drag;
      p[o] = p[o]! + v[o]! * dt;
      p[o + 1] = p[o + 1]! + v[o + 1]! * dt;
      p[o + 2] = p[o + 2]! + v[o + 2]! * dt;
      const x = p[o]!;
      const z = p[o + 2]!;
      const pond = sand.isPond(x, z);
      const ground = sand.isSand(x, z) ? sand.heightAt(x, z) : pond ? WATER_Y : -1.3;
      if (v[o + 1]! < 0 && p[o + 1]! <= ground) {
        if (sand.isSand(x, z)) sand.deposit(x, z, this.vol[i]!);
        else if (pond) this.onWater?.(x, z, this.vol[i]!);
        this.remove(i);
        continue;
      }
      i++;
    }
    this.geo.setDrawRange(0, this.count);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  private remove(i: number) {
    const last = --this.count;
    if (i === last) return;
    this.pos.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.vel.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.col.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.vol[i] = this.vol[last]!;
  }

  clear() {
    this.count = 0;
    this.geo.setDrawRange(0, 0);
  }

  dispose() {
    this.geo.dispose();
    const m = this.points.material as THREE.PointsMaterial;
    m.map?.dispose();
    m.dispose();
  }
}
