import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Line } from '../line.ts';
import { AT, FULL_ML } from '../plant/plant.ts';

const MAX = 70;
const TOP = 0.9; // height of the belt
const BOTTLE = 0.24;
const at = (x: number) => x - AT.end / 2;

export type View = 'line' | 'filler' | 'capper' | 'camera' | 'motor';
/** Where the camera stands and what it looks at, for wide and for narrow screens. */
const VIEWS: Record<View, { look: [number, number, number]; from: [number, number, number]; tall?: [number, number, number] }> = {
  line: { look: [0.12, 0.98, 0], from: [1.1, 2.7, 6.5], tall: [4.9, 3.6, 7.6] },
  filler: { look: [at(AT.filler), 1.2, 0], from: [at(AT.filler) + 0.9, 1.65, 2.3] },
  capper: { look: [at(AT.capper), 1.2, 0], from: [at(AT.capper) + 0.9, 1.65, 2.2] },
  camera: { look: [at(4.2), 1.1, 0.05], from: [at(3.2), 1.85, 2.4] },
  motor: { look: [at(5.75), 0.7, 0.35], from: [at(6.8), 1.35, 2.2] },
};

/** Draws the machine. It only reads the simulation and never changes it. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  private readonly look = new THREE.Vector3(0, 0.95, 0);
  private view: View = 'line';
  private readonly parts: Record<string, THREE.Object3D> = {};
  private readonly lamps: Record<string, THREE.MeshStandardMaterial> = {};
  private readonly sets: Record<string, THREE.InstancedMesh> = {};
  private beltTexture!: THREE.CanvasTexture;
  private placed = false;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 0.8;
    this.scene.background = new THREE.Color('#dde3e8');
    this.scene.fog = new THREE.Fog('#dde3e8', 11, 26);
    const light = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = light.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.55;
    const sun = new THREE.DirectionalLight('#fff6e8', 2.6);
    sun.position.set(-2.5, 6, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 1024);
    Object.assign(sun.shadow.camera, { left: -4.5, right: 4.5, top: 3, bottom: -3, near: 1, far: 14 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    this.build();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.resize();
  }

  private readonly mat = {
    steel: new THREE.MeshStandardMaterial({ color: '#c3cad0', metalness: 0.85, roughness: 0.32 }),
    dark: new THREE.MeshStandardMaterial({ color: '#2f363d', metalness: 0.4, roughness: 0.5 }),
    white: new THREE.MeshStandardMaterial({ color: '#f3f5f7', roughness: 0.45 }),
    blue: new THREE.MeshStandardMaterial({ color: '#0e4f9e', roughness: 0.4, metalness: 0.15 }),
    yellow: new THREE.MeshStandardMaterial({ color: '#e8a200', roughness: 0.5 }),
    juice: new THREE.MeshStandardMaterial({ color: '#e2640a', roughness: 0.3, emissive: '#7a2c00', emissiveIntensity: 0.3 }),
    glass: new THREE.MeshStandardMaterial({ color: '#dff1f7', transparent: true, opacity: 0.3, roughness: 0.05, metalness: 0.1, depthWrite: false }),
  };

  private add(geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.scene) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = material !== this.mat.glass;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  private readonly box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  private readonly tube = (r: number, h: number, sides = 32) => new THREE.CylinderGeometry(r, r, h, sides);

  private build() {
    const { mat, box, tube } = this;
    const floor = this.add(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: '#aab4bc', roughness: 0.8 }), 0, 0, 0);
    floor.rotation.x = -Math.PI / 2;
    floor.castShadow = false;
    for (const z of [-1.15, 1.35]) this.add(box(7.4, 0.004, 0.07), mat.yellow, 0, 0.003, z).castShadow = false;

    // Belt
    const stripes = document.createElement('canvas');
    stripes.width = 64; stripes.height = 8;
    const pen = stripes.getContext('2d')!;
    pen.fillStyle = '#4a535b'; pen.fillRect(0, 0, 64, 8);
    pen.fillStyle = '#5b656e'; pen.fillRect(0, 0, 5, 8);
    this.beltTexture = new THREE.CanvasTexture(stripes);
    this.beltTexture.colorSpace = THREE.SRGBColorSpace;
    this.beltTexture.wrapS = THREE.RepeatWrapping;
    this.beltTexture.repeat.x = AT.end / 0.15;
    this.add(box(AT.end, 0.03, 0.2), new THREE.MeshStandardMaterial({ map: this.beltTexture, roughness: 0.8 }), 0, TOP - 0.015, 0);
    for (const z of [-0.13, 0.13]) { this.add(box(AT.end + 0.1, 0.13, 0.03), mat.steel, 0, TOP - 0.05, z); this.add(tube(0.008, AT.end, 8), mat.steel, 0, TOP + 0.12, z).rotation.z = Math.PI / 2; }
    for (const x of [-3, 3]) this.add(tube(0.07, 0.24), mat.dark, x, TOP - 0.06, 0).rotation.x = Math.PI / 2;
    for (let x = -2.8; x <= 2.81; x += 1.4) for (const z of [-0.13, 0.13]) { this.add(box(0.045, TOP - 0.1, 0.045), mat.steel, x, (TOP - 0.1) / 2, z); this.add(tube(0.045, 0.02), mat.dark, x, 0.01, z); }

    // Infeed hopper
    this.add(box(0.34, 0.55, 0.42), mat.white, at(-0.1), TOP + 0.24, 0);
    this.add(box(0.36, 0.05, 0.44), mat.blue, at(-0.1), TOP + 0.54, 0);

    // Filler: column, tank with a window, nozzle and the stream
    const fx = at(AT.filler);
    this.add(box(0.26, 1.75, 0.18), mat.white, fx, 0.875, -0.42);
    this.add(box(0.28, 0.08, 0.2), mat.blue, fx, 1.78, -0.42);
    this.add(box(0.1, 0.07, 0.46), mat.steel, fx, 1.5, -0.2);
    const tankGlass = this.add(tube(0.2, 0.44), mat.glass, fx, 1.8, 0); tankGlass.renderOrder = 3;
    this.add(tube(0.21, 0.04), mat.steel, fx, 2.04, 0);
    this.add(tube(0.21, 0.05), mat.steel, fx, 1.56, 0);
    this.parts.tank = this.add(tube(0.185, 1), mat.juice, fx, 1.6, 0);
    this.add(tube(0.028, 0.2), mat.steel, fx, 1.44, 0);
    this.add(tube(0.017, 0.12), mat.dark, fx, 1.3, 0);
    this.parts.stream = this.add(tube(0.009, 1, 12), mat.juice, fx, 1.1, 0);

    // Capper: a turning head that comes down, fed from a hopper of caps
    const cx = at(AT.capper);
    this.add(box(0.26, 1.75, 0.18), mat.white, cx, 0.875, -0.42);
    this.add(box(0.28, 0.08, 0.2), mat.blue, cx, 1.78, -0.42);
    this.add(box(0.12, 0.1, 0.46), mat.steel, cx, 1.62, -0.2);
    const head = new THREE.Group();
    this.scene.add(head);
    this.parts.head = head;
    this.add(tube(0.022, 0.34), mat.steel, 0, 0.2, 0, head);
    const chuck = this.add(new THREE.CylinderGeometry(0.052, 0.04, 0.09, 8), mat.dark, 0, 0, 0, head);
    this.parts.chuck = chuck;
    head.position.set(cx, 1.42, 0);
    this.add(new THREE.CylinderGeometry(0.19, 0.06, 0.3, 32, 1, true), new THREE.MeshStandardMaterial({ color: '#c3cad0', metalness: 0.8, roughness: 0.3, side: THREE.DoubleSide }), cx + 0.33, 1.95, -0.2);
    this.add(box(0.05, 0.6, 0.05), mat.steel, cx + 0.33, 1.52, -0.42);
    const caps = new THREE.Group(); this.scene.add(caps); this.parts.caps = caps;
    for (let i = 0; i < 26; i++) { const a = i * 2.4; const r = 0.03 * Math.sqrt(i); const c = this.add(tube(0.027, 0.02, 14), mat.blue, cx + 0.33 + Math.cos(a) * r, 2.05 + (i % 4) * 0.012, -0.2 + Math.sin(a) * r, caps); c.rotation.set(a, 0, a / 2); }

    // Gates that hold a bottle at each station
    for (const [name, x] of [['fillGate', fx], ['capGate', cx]] as const) {
      this.add(box(0.07, 0.07, 0.12), mat.dark, x + 0.075, TOP + 0.06, 0.24);
      this.parts[name] = this.add(tube(0.012, 0.14, 12), mat.yellow, x + 0.066, TOP + 0.06, 0.1);
      this.parts[name].rotation.x = Math.PI / 2;
    }

    // Inspection camera on an arch, with its own light
    const ix = at(AT.camera);
    for (const z of [-0.3, 0.3]) this.add(box(0.05, 0.75, 0.05), mat.white, ix, TOP + 0.3, z);
    this.add(box(0.12, 0.06, 0.65), mat.white, ix, TOP + 0.69, 0);
    this.add(box(0.1, 0.1, 0.16), mat.dark, ix, TOP + 0.6, 0.12);
    this.lamps.check = new THREE.MeshStandardMaterial({ color: '#2a2f34', emissive: '#000' });
    this.add(box(0.13, 0.035, 0.3), this.lamps.check, ix, TOP + 0.735, 0);

    // Reject pusher and its bin
    const px = at(AT.pusher);
    this.add(box(0.15, 0.13, 0.3), mat.blue, px, TOP + 0.09, -0.4);
    this.parts.pusher = this.add(box(0.12, 0.1, 0.025), mat.yellow, px, TOP + 0.09, -0.16);
    this.parts.rod = this.add(tube(0.012, 1, 10), mat.steel, px, TOP + 0.09, -0.3); this.parts.rod.rotation.x = Math.PI / 2;
    const bin = new THREE.Group(); bin.position.set(px, 0, 0.62); this.scene.add(bin);
    const red = new THREE.MeshStandardMaterial({ color: '#8d959c', roughness: 0.6 });
    for (const [w, d, x, z] of [[0.6, 0.03, 0, -0.27], [0.6, 0.03, 0, 0.27], [0.03, 0.57, -0.29, 0], [0.03, 0.57, 0.29, 0], [0.6, 0.57, 0, 0]] as const) this.add(box(w, w === 0.6 && d === 0.57 ? 0.03 : 0.5, d), red, x, w === 0.6 && d === 0.57 ? 0.05 : 0.3, z, bin);

    // Belt motor, on the operator side so that it can be seen shaking
    const motor = new THREE.Group(); motor.position.set(at(5.85), 0.72, 0.42); this.scene.add(motor); this.parts.motor = motor;
    this.add(tube(0.13, 0.32), mat.blue, 0, 0, 0, motor).rotation.x = Math.PI / 2;
    for (let i = 0; i < 9; i++) this.add(tube(0.143, 0.008), mat.blue, 0, 0, -0.12 + i * 0.03, motor).rotation.x = Math.PI / 2;
    this.add(tube(0.12, 0.05), mat.dark, 0, 0, 0.18, motor).rotation.x = Math.PI / 2;
    this.add(box(0.11, 0.09, 0.12), mat.dark, 0, 0.16, 0, motor);
    this.add(tube(0.018, 0.045, 12), mat.yellow, -0.09, 0.14, 0.09, motor); // vibration sensor
    this.add(box(0.3, 0.03, 0.34), mat.steel, at(5.85), 0.56, 0.42);
    this.add(box(0.06, 0.55, 0.06), mat.steel, at(5.85), 0.28, 0.42);

    // Light tower
    const sx = at(5.2);
    this.add(tube(0.018, 1.05, 12), mat.steel, sx, 1.4, -0.42);
    this.add(box(0.08, 0.9, 0.08), mat.white, sx, 0.45, -0.42);
    for (const [i, name] of ['green', 'amber', 'red'].entries()) {
      this.lamps[name] = new THREE.MeshStandardMaterial({ color: { green: '#174d2b', amber: '#6b4a07', red: '#5d1713' }[name], emissive: { green: '#22d467', amber: '#ffb01f', red: '#ff2b1c' }[name], emissiveIntensity: 0, roughness: 0.3 });
      this.add(tube(0.05, 0.11), this.lamps[name], sx, 1.97 + i * 0.12, -0.42);
    }

    // Photo-eyes
    for (const x of [AT.buffer, AT.filler - 0.03, AT.capper - 0.03, AT.camera - 0.05, AT.pusher - 0.03, AT.exit]) for (const z of [-0.17, 0.17]) this.add(box(0.03, 0.045, 0.03), mat.dark, at(x), TOP + 0.1, z);

    // Bottles share one mesh each for glass, liquid, cap and holder
    const outline = [[0, 0], [0.034, 0], [0.036, 0.006], [0.036, 0.135], [0.03, 0.165], [0.0145, 0.195], [0.0145, 0.232], [0.0165, 0.234], [0.0165, BOTTLE]].map(([r, y]) => new THREE.Vector2(r, y));
    const set = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = new THREE.InstancedMesh(geometry, material, MAX);
      mesh.castShadow = true; mesh.receiveShadow = name !== 'glass'; mesh.frustumCulled = false; mesh.count = 0;
      this.scene.add(mesh); this.sets[name] = mesh;
    };
    const liquid = new THREE.CylinderGeometry(0.033, 0.033, 1, 24); liquid.translate(0, 0.5, 0);
    const shoulder = new THREE.CylinderGeometry(0.013, 0.033, 0.055, 24); shoulder.translate(0, 0.0275, 0);
    const holder = new THREE.CylinderGeometry(0.048, 0.048, 0.03, 28); holder.translate(0, 0.015, 0);
    const cap = new THREE.CylinderGeometry(0.019, 0.019, 0.022, 20); cap.translate(0, BOTTLE - 0.006, 0);
    set('holder', holder, mat.dark); set('liquid', liquid, mat.juice); set('shoulder', shoulder, mat.juice); set('cap', cap, mat.blue);
    set('glass', new THREE.LatheGeometry(outline, 28), mat.glass); this.sets.glass.renderOrder = 2;
  }

  show(view: View) { this.view = view; }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement.parentElement!;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.placed = false;
  }

  draw(line: Line, seconds: number) {
    const { plant, plc } = line;
    const out = plc.globals;
    const { parts } = this;

    // Camera glides to the chosen view. The whole line is seen at a slant when the screen is narrow.
    const v = VIEWS[this.view];
    const aspect = this.camera.aspect;
    const from = new THREE.Vector3(...(aspect < 1.35 && v.tall ? v.tall : v.from));
    const look = new THREE.Vector3(...v.look);
    if (this.view === 'line' && aspect < 1.35) look.x += 0.3;
    if (this.view === 'line') from.sub(look).multiplyScalar(aspect < 1.35 ? Math.max(1.02, 1.12 / aspect) : Math.max(1, 1.9 / aspect)).add(look);
    const ease = this.placed && !this.calm ? 1 - Math.exp(-seconds * 4) : 1;
    this.camera.position.lerp(from, ease);
    this.look.lerp(look, ease);
    this.camera.lookAt(this.look);
    this.placed = true;

    this.beltTexture.offset.x = -(plant.beltTravel / 0.15) % 1;
    const level = Math.max(0.001, plant.tankLevel) * 0.42;
    parts.tank.scale.y = level; parts.tank.position.y = 1.59 + level / 2;
    parts.head.position.y = 1.44 - plant.capHead * 0.215;
    if (plant.capHead > 0.95) parts.chuck.rotation.y += seconds * 14;
    parts.caps.visible = !plant.faults.has('noCaps');
    parts.fillGate.position.z = 0.17 - plant.fillGate * 0.1;
    parts.capGate.position.z = 0.17 - plant.capGate * 0.1;
    parts.pusher.position.z = -0.16 + plant.pusher * 0.2;
    parts.rod.scale.y = 0.12 + plant.pusher * 0.2; parts.rod.position.z = -0.22 + plant.pusher * 0.1;
    const shake = plant.bearing.running && !this.calm ? 0.0006 + plant.bearing.damage * 0.012 : 0;
    parts.motor.position.set(at(5.85) + (Math.random() - 0.5) * shake, 0.72 + (Math.random() - 0.5) * shake, 0.42);
    for (const [name, wire] of [['green', 'Q_LightGreen'], ['amber', 'Q_LightAmber'], ['red', 'Q_LightRed']]) this.lamps[name].emissiveIntensity = out[wire] ? 2.4 : 0;
    const seen = plant.bottles.find((b) => !b.pushed && Math.abs(b.x - AT.camera) < 0.12);
    this.lamps.check.emissive.set(!seen ? '#000000' : seen.cap && Math.abs(seen.ml - FULL_ML) < 25 ? '#22d467' : '#ff2b1c');
    this.lamps.check.emissiveIntensity = 2;

    const filling = plant.bottles.find((b) => !b.pushed && Math.abs(b.x - AT.filler) < 0.02);
    parts.stream.visible = plant.pouring;
    if (plant.pouring) { const bottom = TOP + 0.03 + (filling ? (filling.ml / FULL_ML) * 0.16 : 0); parts.stream.scale.y = 1.25 - bottom; parts.stream.position.y = (1.25 + bottom) / 2; }

    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const p = new THREE.Vector3(); const s = new THREE.Vector3();
    const count: Record<string, number> = { holder: 0, liquid: 0, shoulder: 0, cap: 0, glass: 0 };
    const put = (name: string, height = 1, lift = 0) => { s.set(1, height, 1); const up = new THREE.Vector3(0, lift, 0).applyQuaternion(q); this.sets[name].setMatrixAt(count[name]++, m.compose(p.clone().add(up), q, s)); };
    for (const b of plant.bottles.slice(0, MAX)) {
      const fall = b.pushed;
      const out2 = Math.min(1, fall / 0.35);
      p.set(at(b.x), TOP + (fall > 0.2 ? -4.9 * (fall - 0.2) ** 2 : 0), out2 * 0.55);
      q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.max(0, fall - 0.15) * 3.2);
      if (p.y < 0.15) continue;
      put('holder'); put('glass', 1, 0.012);
      const fill = b.ml / FULL_ML;
      if (fill > 0.01) put('liquid', Math.min(fill / 0.82, 1) * 0.136, 0.018);
      if (fill > 0.82) put('shoulder', Math.min((fill - 0.82) / 0.18, 1.15), 0.154);
      if (b.cap) put('cap', 1, 0.012);
    }
    for (const [name, mesh] of Object.entries(this.sets)) { mesh.count = count[name]; mesh.instanceMatrix.needsUpdate = true; }
    this.renderer.render(this.scene, this.camera);
  }
}
