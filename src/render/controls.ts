// City-builder camera. The view is held as a point on the ground (`target`), a distance and two angles; every gesture
// works out where the camera should go and then slides `target` along the line of sight to the ground, so the picture
// never shifts by itself. What's under the pointer stays under it:
//  · wheel / pinch: towards the point under the pointer (a roof, a wall or the ground)
//  · drag: the point grabbed follows the pointer, and the view coasts a little when let go
//  · right drag / Alt drag: round the point under the pointer
// A press stops whatever move is under way.
import * as THREE from 'three/webgpu';

const damp = (lambda: number, dt: number) => 1 - Math.exp(-lambda * dt);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const PITCH_MIN = 0.12, PITCH_MAX = 1.5;
/** the camera stops this far (m) from what it zooms towards, and this far above the ground */
const NEAREST = 12, CLEAR = 2;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

interface Pose { x: number; y: number; z: number; dist: number; yaw: number; pitch: number }
/** straight down, as near as leaves north up */
export const TOP = 1.5703;
/** field of view (degrees) of the flattened view: so narrow that walls don't lean, like the plan */
const FLAT_FOV = 5;
const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName ?? '') || t.isContentEditable);
};

export class CityControls {
  target = new THREE.Vector3();
  dist = 900;
  yaw = 0.6;
  pitch = 0.75;
  minDist = 18;
  maxDist = 6500;
  /** how far the focus may go: ±bounds (a tile), or a rectangle [x0, z0, x1, z1] (a region) */
  bounds: number | [number, number, number, number] = 2500;
  private cur: Pose = { x: 0, y: 0, z: 0, dist: 900, yaw: 0.6, pitch: 0.75 };
  private keys = new Set<string>();
  private drag: 'pan' | 'rotate' | 'pinch' | null = null;
  private anchor: THREE.Vector3 | null = null;
  private last = { x: 0, y: 0 };
  private down = { x: 0, y: 0, click: false };
  /** fingers on the view */
  private touches = new Map<number, { x: number; y: number }>();
  private pinch = { d: 1, a: 0 };
  /** two fingers: not yet told apart, zooming / turning, or tilting (both sliding up or down together) */
  private two: 'open' | 'zoom' | 'tilt' = 'open';
  private twoFrom: { x: number; y: number }[] = [];
  /** how fast the ground is going past (m/s), for the coast after a drag */
  private vel = { x: 0, z: 0, t: 0 };
  private coasting = false;
  onClick: (x: number, y: number) => void = () => {};
  onHover: (x: number, y: number) => void = () => {};
  /** distance along a ray to the first building it meets, or null */
  solid: (o: THREE.Vector3, d: THREE.Vector3, max: number) => number | null = () => null;

  /** 0: the ordinary view; 1: flattened to look like the plan (a narrow lens from far back, the same ground in it) */
  private flat = 0;
  private fov: number;
  /** a move under way that takes over from the gestures */
  private fly: { a: Pose; b: Pose; f0: number; f1: number; t: number; secs: number; arc: number; done?: () => void } | null = null;

  constructor(private el: HTMLElement, private camera: THREE.PerspectiveCamera, private heightAt: (x: number, z: number) => number) {
    this.fov = camera.fov;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.beginDrag(e, e.button === 2 || (e.button === 0 && e.altKey) ? 'rotate' : 'pan');
    });
    window.addEventListener('pointermove', (e) => this.moved(e));
    const end = (e: PointerEvent) => this.ended(e);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    el.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    window.addEventListener('keydown', (e) => { if (!typing(e) && !e.ctrlKey && !e.metaKey && !e.altKey) this.keys.add(e.key.toLowerCase()); });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** A camera drag is under way. */
  get dragging() { return this.drag !== null; }

  // ---------------- moves ----------------

  /** The ordinary field of view (degrees), whatever the lens is doing now. */
  get lens() { return this.fov; }
  /** how much further back than usual the camera is (m) */
  get pulled() { return this.cur.dist * (this.pull() - 1); }
  private pull() { return this.flat ? Math.tan((this.fov * Math.PI) / 360) / Math.tan((this.lensNow() * Math.PI) / 360) : 1; }
  private lensNow() { return this.fov * Math.pow(FLAT_FOV / this.fov, this.flat); }
  /** Where the camera would be with its ordinary lens. */
  get eye() {
    const c = this.cur, cp = Math.cos(c.pitch);
    return new THREE.Vector3(c.x + c.dist * cp * Math.sin(c.yaw), c.y + c.dist * Math.sin(c.pitch), c.z + c.dist * cp * Math.cos(c.yaw));
  }
  /** 0: the ordinary view … 1: flattened to look like the plan */
  get flatness() { return this.flat; }
  get flying() { return this.fly !== null; }

  /** Take the view to a pose in `secs`, flattening it (`flat` 1) or coming out of that (0). */
  glide(to: Partial<Pose>, flat: number, secs: number, done?: () => void, arc = 0) {
    this.coasting = false; this.drag = null; this.anchor = null; this.touches.clear();
    const a = { ...this.cur }, b = { ...a, ...to };
    b.yaw = a.yaw + Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)); // the short way round
    this.fly = { a, b, f0: this.flat, f1: flat, t: 0, secs: reduced.matches ? 0 : secs, arc, done };
  }
  /** Put the view somewhere at once. */
  place(at: Partial<Pose>, flat = 0) {
    this.fly = null; this.coasting = false;
    this.cur = { ...this.cur, ...at }; this.flat = flat;
    this.adopt(); this.apply();
  }
  private adopt() { const c = this.cur; this.target.set(c.x, c.y, c.z); this.dist = c.dist; this.yaw = c.yaw; this.pitch = Math.min(c.pitch, TOP); }

  /** Over the city to a point; up and down again on the way when it's far. */
  flyTo(x: number, z: number, dist: number) {
    const hop = Math.hypot(x - this.cur.x, z - this.cur.z);
    this.glide({ x, z, y: this.heightAt(x, z), dist: clamp(dist, this.minDist, this.maxDist), pitch: clamp(this.cur.pitch, 0.6, 1) }, 0, clamp(0.7 + hop / 6000, 0.7, 1.8), undefined, clamp(hop * 0.1, 0, 600)); // (higher, and the whole city is drawn on the way)
  }

  private step(dt: number) {
    const F = this.fly!;
    F.t = F.secs ? Math.min(1, F.t + dt / F.secs) : 1;
    const k = F.t * F.t * F.t * (F.t * (6 * F.t - 15) + 10), l = (a: number, b: number) => a + (b - a) * k, { a, b } = F;
    this.cur = { x: l(a.x, b.x), y: l(a.y, b.y), z: l(a.z, b.z), dist: Math.exp(l(Math.log(a.dist), Math.log(b.dist))) + F.arc * Math.sin(Math.PI * k), yaw: l(a.yaw, b.yaw), pitch: l(a.pitch, b.pitch) };
    this.flat = l(F.f0, F.f1);
    this.adopt(); this.apply();
    if (F.t === 1) { this.fly = null; F.done?.(); }
  }

  // ---------------- gestures ----------------

  /** Start a camera drag (also used by the 3D editor when a press doesn't hit anything editable). */
  beginDrag(e: PointerEvent, kind: 'pan' | 'rotate') {
    if (this.fly) return;
    this.hold();
    if (e.pointerType === 'touch') this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size === 2) { this.beginPinch(); return; }
    this.last = { x: e.clientX, y: e.clientY };
    this.down = { ...this.last, click: e.button === 0 && kind === 'pan' };
    this.drag = kind;
    this.vel = { x: 0, z: 0, t: 0 };
    this.anchor = this.near(e.clientX, e.clientY);
  }

  private beginPinch() {
    const [a, b] = [...this.touches.values()];
    this.drag = 'pinch';
    this.down.click = false;
    this.pinch = { d: Math.max(20, Math.hypot(b.x - a.x, b.y - a.y)), a: Math.atan2(b.y - a.y, b.x - a.x) };
    this.two = 'open'; this.twoFrom = [{ ...a }, { ...b }];
    this.last = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.anchor = this.near(this.last.x, this.last.y);
  }

  private moved(e: PointerEvent) {
    const t = this.touches.get(e.pointerId);
    if (t) { t.x = e.clientX; t.y = e.clientY; }
    if (this.drag === 'pinch') {
      const [a, b] = [...this.touches.values()];
      if (!a || !b) return;
      if (this.two === 'open') {
        const [A, B] = this.twoFrom, ax = a.x - A.x, ay = a.y - A.y, bx = b.x - B.x, by = b.y - B.y;
        const spread = Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - Math.hypot(B.x - A.x, B.y - A.y));
        // (each finger's move arrives by itself: wait until both have gone the same way, or they've plainly parted)
        if (ay * by > 0 && Math.min(Math.abs(ay), Math.abs(by)) > 6 && Math.abs(ay) > Math.abs(ax) * 1.5 && Math.abs(by) > Math.abs(bx) * 1.5) this.two = 'tilt';
        else if (spread > 24 || Math.hypot(ax, ay) + Math.hypot(bx, by) > 48) this.two = 'zoom';
        else return;
        this.pinch = { d: Math.max(20, Math.hypot(b.x - a.x, b.y - a.y)), a: Math.atan2(b.y - a.y, b.x - a.x) };
        this.last = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        this.anchor = this.near(this.last.x, this.last.y);
        return;
      }
      if (this.two === 'tilt') {
        const y = (a.y + b.y) / 2;
        this.turnAbout(this.target.clone(), 0, (y - this.last.y) * 0.005);
        this.last = { x: (a.x + b.x) / 2, y };
        this.snap(); this.apply();
        return;
      }
      const d = Math.max(20, Math.hypot(b.x - a.x, b.y - a.y)), ang = Math.atan2(b.y - a.y, b.x - a.x);
      this.panTo((a.x + b.x) / 2, (a.y + b.y) / 2);
      const P = this.anchor ?? this.target.clone();
      this.scaleAbout(P, this.pinch.d / d);
      let turn = ang - this.pinch.a;
      if (turn > Math.PI) turn -= 2 * Math.PI; else if (turn < -Math.PI) turn += 2 * Math.PI;
      this.turnAbout(P, turn, 0);
      this.pinch = { d, a: ang };
      this.snap(); this.apply();
      return;
    }
    if (this.drag && e.pointerType === 'touch' && !t) return;
    if (this.drag === 'rotate') {
      this.turnAbout(this.anchor ?? this.target.clone(), -(e.clientX - this.last.x) * 0.005, (e.clientY - this.last.y) * 0.004);
      this.last = { x: e.clientX, y: e.clientY };
      this.snap(); this.apply();
    } else if (this.drag === 'pan') {
      const x0 = this.target.x, z0 = this.target.z, now = performance.now();
      this.panTo(e.clientX, e.clientY);
      this.snap(); this.apply();
      const dt = Math.max(4, now - (this.vel.t || now - 16)) / 1000, k = Math.min(1, dt * 18);
      this.vel.x += ((this.target.x - x0) / dt - this.vel.x) * k;
      this.vel.z += ((this.target.z - z0) / dt - this.vel.z) * k;
      this.vel.t = now;
    } else if (e.target === this.el) this.onHover(e.clientX, e.clientY);
  }

  private ended(e: PointerEvent) {
    this.touches.delete(e.pointerId);
    if (this.drag === 'pinch') {
      // one finger left: carry on panning from where it is
      const f = [...this.touches.values()][0];
      this.drag = f ? 'pan' : null;
      if (f) { this.last = { ...f }; this.vel = { x: 0, z: 0, t: 0 }; this.anchor = this.near(f.x, f.y); }
      return;
    }
    if (!this.drag) return;
    const still = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 5;
    if (this.drag === 'pan' && !still && performance.now() - this.vel.t < 60 && !reduced.matches) {
      // (never faster than about two screens a second)
      const v = Math.hypot(this.vel.x, this.vel.z), top = this.dist * 2;
      if (v > top) { this.vel.x *= top / v; this.vel.z *= top / v; }
      this.coasting = v > this.dist * 0.08;
    }
    const click = this.down.click && still && e.type === 'pointerup';
    this.drag = null;
    this.anchor = null;
    this.down.click = false;
    if (click) this.onClick(e.clientX, e.clientY);
  }

  /** Wheel: zoom towards what's under the pointer. */
  wheel(e: WheelEvent) {
    e.preventDefault();
    const amount = clamp(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY, -300, 300);
    this.zoomAt(e.clientX, e.clientY, Math.exp(amount * (e.ctrlKey ? 0.01 : 0.0015)));
  }

  /** Bring the camera to `f` times its distance from the point under (cx, cy); eased. */
  zoomAt(cx: number, cy: number, f: number) {
    if (this.fly) return;
    this.coasting = false;
    this.scaleAbout(this.near(cx, cy) ?? this.target.clone(), f);
  }

  /** Zoom about the middle of the view (buttons, keys). */
  zoomBy(f: number) {
    if (this.fly) return;
    this.coasting = false;
    this.dist = clamp(this.dist * f, this.minDist, this.maxDist);
  }

  /** Turn the short way round until north is up. */
  faceNorth() {
    if (this.fly) return;
    this.coasting = false;
    this.yaw = this.cur.yaw - Math.atan2(Math.sin(this.cur.yaw), Math.cos(this.cur.yaw));
  }

  /** Slide the view by screen pixels (two fingers on a trackpad): the city follows the fingers. */
  panBy(dx: number, dy: number) {
    if (this.fly) return;
    this.coasting = false;
    const h = this.el.getBoundingClientRect().height || 1;
    const m = (2 * this.dist * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), f = dy / Math.max(0.35, Math.sin(this.pitch));
    this.shift((-c * dx - s * f) * m, (s * dx - c * f) * m);
  }

  // ---------------- moving the goal ----------------

  /** Stop where the picture is now: a press takes over from any move under way. */
  private hold() {
    const c = this.cur;
    this.coasting = false;
    this.target.set(c.x, c.y, c.z);
    this.dist = c.dist; this.yaw = c.yaw; this.pitch = c.pitch;
  }

  private goalEye() {
    const cp = Math.cos(this.pitch);
    return new THREE.Vector3(this.target.x + this.dist * cp * Math.sin(this.yaw), this.target.y + this.dist * Math.sin(this.pitch), this.target.z + this.dist * cp * Math.cos(this.yaw));
  }

  /** The goal from a camera position and angles: `target` is where its line of sight meets the ground. */
  private lookFrom(eye: THREE.Vector3, yaw: number, pitch: number) {
    const cp = Math.cos(pitch);
    const d = new THREE.Vector3(-cp * Math.sin(yaw), -Math.sin(pitch), -cp * Math.cos(yaw));
    const t = clamp(this.toGround(eye, d) ?? (this.target.y - eye.y) / d.y, this.minDist, this.maxDist * 1.5);
    this.yaw = yaw; this.pitch = pitch; this.dist = t;
    this.target.copy(eye).addScaledVector(d, t);
  }

  /** Move the camera level with the ground. */
  private shift(dx: number, dz: number) {
    const eye = this.goalEye();
    eye.x += dx; eye.z += dz;
    this.lookFrom(eye, this.yaw, this.pitch);
  }

  /** Bring the grabbed point under the pointer. */
  private panTo(cx: number, cy: number) {
    const A = this.anchor, lx = cx - this.last.x, ly = cy - this.last.y;
    this.last = { x: cx, y: cy };
    const eye = this.camera.position;
    // far off or up in the sky a pixel is hundreds of metres: slide by the scale of the middle of the view instead
    if (!A || A.distanceTo(eye) > this.dist * 2.5 || A.y > eye.y - 1) { this.panBy(lx, ly); return; }
    const g = this.pickAtHeight(cx, cy, A.y);
    if (!g || g.distanceTo(eye) > this.dist * 4) return;
    this.shift(A.x - g.x, A.z - g.z);
  }

  private scaleAbout(P: THREE.Vector3, f: number) {
    const eye = this.goalEye(), d = Math.max(0.01, eye.distanceTo(P));
    if (f < 1) f = Math.min(1, Math.max(f, NEAREST / d, (this.minDist * 0.5) / this.dist));
    else f = Math.max(1, Math.min(f, this.maxDist / this.dist));
    if (Math.abs(f - 1) < 1e-5) return;
    this.lookFrom(eye.sub(P).multiplyScalar(f).add(P), this.yaw, this.pitch);
  }

  /** Turn the whole view round a point, which stays where it is on screen. */
  private turnAbout(P: THREE.Vector3, dyaw: number, dpitch: number) {
    const v = this.goalEye().sub(P);
    const basis = (y: number, p: number) => {
      const s = Math.sin(y), c = Math.cos(y), sp = Math.sin(p), cp = Math.cos(p);
      return [new THREE.Vector3(c, 0, -s), new THREE.Vector3(-sp * s, cp, -sp * c), new THREE.Vector3(cp * s, sp, cp * c)];
    };
    const B = basis(this.yaw, this.pitch), k = B.map((b) => v.dot(b));
    const at = (y: number, p: number) => { const N = basis(y, p), e = P.clone(); N.forEach((n, i) => e.addScaledVector(n, k[i])); return e; };
    const yaw = this.yaw + dyaw;
    let pitch = clamp(this.pitch + dpitch, PITCH_MIN, PITCH_MAX), eye = at(yaw, pitch);
    // not down through the ground
    if (eye.y < this.heightAt(eye.x, eye.z) + CLEAR && dpitch < 0) { pitch = this.pitch; eye = at(yaw, pitch); }
    this.lookFrom(eye, yaw, pitch);
  }

  snap() { this.fly = null; this.flat = 0; this.cur = { x: this.target.x, y: this.target.y, z: this.target.z, dist: this.dist, yaw: this.yaw, pitch: this.pitch }; }

  get focus() { return new THREE.Vector3(this.cur.x, this.cur.y, this.cur.z); }
  get currentDist() { return this.cur.dist; }

  // ---------------- picking ----------------

  /** Distance along a ray to the ground (march, then halve in on it), or null. */
  private toGround(o: THREE.Vector3, d: THREE.Vector3): number | null {
    let t = 0, prev = 0;
    const step = Math.max(2, this.dist / 120);
    for (let i = 0; i < 2000; i++) {
      t += step;
      const y = o.y + d.y * t;
      if (y <= this.heightAt(o.x + d.x * t, o.z + d.z * t)) {
        let lo = prev, hi = t;
        for (let k = 0; k < 20; k++) {
          const m = (lo + hi) / 2;
          if (o.y + d.y * m <= this.heightAt(o.x + d.x * m, o.z + d.z * m)) hi = m; else lo = m;
        }
        return hi;
      }
      prev = t;
      if (y < -50) break;
    }
    return null;
  }

  /** The ground under the pointer. */
  pick(cx: number, cy: number): THREE.Vector3 | null {
    const r = this.ray(cx, cy), t = this.toGround(r.origin, r.direction);
    return t === null ? null : r.at(t, new THREE.Vector3());
  }

  /** What's under the pointer, buildings included; never further off than the view is about. */
  private near(cx: number, cy: number): THREE.Vector3 | null {
    const r = this.ray(cx, cy), far = Math.max(60, this.cur.dist * 4);
    const g = this.toGround(r.origin, r.direction) ?? Infinity;
    const b = this.solid(r.origin, r.direction, Math.min(g, far));
    const t = Math.min(g, b ?? Infinity);
    if (t === Infinity) return null;
    return r.at(Math.min(t, far), new THREE.Vector3());
  }

  pickAtHeight(cx: number, cy: number, y: number): THREE.Vector3 | null {
    const ray = this.ray(cx, cy);
    if (Math.abs(ray.direction.y) < 1e-4) return null;
    const t = (y - ray.origin.y) / ray.direction.y;
    return t > 0 ? ray.at(t, new THREE.Vector3()) : null;
  }

  private rc = new THREE.Raycaster();
  /** The line of sight through a point on screen. */
  ray(cx: number, cy: number) {
    const r = this.el.getBoundingClientRect();
    this.camera.updateMatrixWorld();
    this.rc.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.camera);
    return this.rc.ray;
  }

  // ---------------- each frame ----------------

  update(dt: number) {
    if (this.fly) { this.step(dt); return; }
    const k = this.keys, speed = this.dist * 1.1 * dt;
    let fx = 0, fz = 0;
    if (k.has('w') || k.has('arrowup')) fz -= 1;
    if (k.has('s') || k.has('arrowdown')) fz += 1;
    if (k.has('a') || k.has('arrowleft')) fx -= 1;
    if (k.has('d') || k.has('arrowright')) fx += 1;
    if (fx || fz) {
      this.coasting = false;
      const s = Math.sin(this.yaw), c = Math.cos(this.yaw), n = speed / Math.hypot(fx, fz);
      this.target.x += (c * fx + s * fz) * n;
      this.target.z += (-s * fx + c * fz) * n;
    }
    if (k.has('q')) this.yaw += 1.5 * dt;
    if (k.has('e')) this.yaw -= 1.5 * dt;
    if (k.has('r')) this.pitch = clamp(this.pitch + 0.8 * dt, PITCH_MIN, PITCH_MAX);
    if (k.has('f')) this.pitch = clamp(this.pitch - 0.8 * dt, PITCH_MIN, PITCH_MAX);
    if (this.coasting) {
      this.shift(this.vel.x * dt, this.vel.z * dt);
      this.snap();
      const f = Math.exp(-5 * dt);
      this.vel.x *= f; this.vel.z *= f;
      if (Math.hypot(this.vel.x, this.vel.z) < this.dist * 0.01) this.coasting = false;
    }
    this.dist = clamp(this.dist, this.minDist, this.maxDist);
    const B = typeof this.bounds === 'number' ? [-this.bounds, -this.bounds, this.bounds, this.bounds] : this.bounds;
    this.target.x = clamp(this.target.x, B[0], B[2]);
    this.target.z = clamp(this.target.z, B[1], B[3]);
    this.target.y = this.heightAt(this.target.x, this.target.z);
    const a = reduced.matches ? 1 : damp(11, dt), c = this.cur;
    c.x += (this.target.x - c.x) * a; c.y += (this.target.y - c.y) * a; c.z += (this.target.z - c.z) * a;
    c.dist += (this.dist - c.dist) * a; c.yaw += (this.yaw - c.yaw) * a; c.pitch += (this.pitch - c.pitch) * a;
    this.apply();
  }

  private lensWas = 0;
  private apply() {
    const c = this.cur, cp = Math.cos(c.pitch), cam = this.camera, pull = this.pull(), D = c.dist * pull;
    const lens = this.lensNow();
    if (this.lensWas !== lens) { if (this.lensWas || this.flat) cam.fov = lens; this.lensWas = lens; }
    cam.position.set(c.x + D * cp * Math.sin(c.yaw), c.y + D * Math.sin(c.pitch), c.z + D * cp * Math.cos(c.yaw));
    // keep the camera above the ground when skimming low over hills
    const g = this.heightAt(cam.position.x, cam.position.z) + CLEAR;
    if (cam.position.y < g) cam.position.y = g;
    cam.near = Math.max(0.3, c.dist * 0.004, (D - c.dist) * 0.7 - 400);
    cam.far = 30000 + D - c.dist + Math.max(0, c.dist - 6500) * 2;
    cam.updateProjectionMatrix();
    cam.lookAt(c.x, c.y, c.z);
  }
}
