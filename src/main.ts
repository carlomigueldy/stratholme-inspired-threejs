import * as THREE from "three";
import { GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import "./style.css";

type RectArea = {
  kind: "rect";
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
};

type CircleBlocker = {
  kind: "circle";
  name: string;
  x: number;
  z: number;
  radius: number;
};

type RectBlocker = {
  kind: "rect";
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
};

type Blocker = CircleBlocker | RectBlocker;

type Flame = {
  mesh: THREE.Mesh;
  light: THREE.PointLight;
  baseIntensity: number;
  phase: number;
};

type PlayerModelInfo = {
  loaded: boolean;
  url: string;
  assetName: string;
  license: string;
  animations: string[];
  hasSkinnedMesh: boolean;
  hasSkeleton: boolean;
  error?: string;
};

type DungeonDebug = {
  getState: () => Record<string, unknown>;
  reset: () => void;
  setPosition: (x: number, z: number) => void;
  step: (codes?: string[], frames?: number, dt?: number) => Record<string, unknown>;
  canMoveTo: (x: number, z: number, radius?: number) => boolean;
  toggleDebug: () => boolean;
  toggleFollow: () => boolean;
};

declare global {
  interface Window {
    __DUNGEON_DEBUG__: DungeonDebug;
    __RUNTIME_ERRORS__: string[];
  }
}

window.__RUNTIME_ERRORS__ = [];
window.addEventListener("error", (event) => {
  window.__RUNTIME_ERRORS__.push(event.message || "unknown runtime error");
});
window.addEventListener("unhandledrejection", (event) => {
  window.__RUNTIME_ERRORS__.push(event.reason instanceof Error ? event.reason.message : String(event.reason));
});

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("#app root missing");
}

app.innerHTML = `
  <canvas id="scene" aria-label="Three.js angled top-down dungeon game scene"></canvas>
  <div class="hud">
    <section class="panel title-card">
      <div class="kicker">Three.js playable scene</div>
      <h1>Scarlet Cinderholm</h1>
      <p class="subtitle">An original, copyright-safe gothic undead city dungeon inspired by the mood of Stratholme: burnt streets, plague-green canals, chapel arches, warm torchlight, and a rigged adventurer walking through it.</p>
    </section>
    <section class="panel status" id="status-panel">
      <div class="status-row"><span>Avatar asset</span><span id="asset-status" class="loading-pill">loading RobotExpressive GLB</span></div>
      <div class="status-row"><span>Animation</span><span id="anim-status">waiting for movement</span></div>
      <div class="status-row"><span>Position</span><span id="pos-status">x 0.0 · z 0.0</span></div>
      <div class="status-row"><span>Camera</span><span id="camera-status">follow · angled top-down</span></div>
    </section>
    <section class="panel controls">
      <div class="kicker">Controls</div>
      <div class="controls-grid">
        <div><kbd>WASD</kbd><kbd>↑↓←→</kbd> walk</div>
        <div><kbd>Shift</kbd> run</div>
        <div><kbd>F</kbd> follow/orbit</div>
        <div><kbd>G</kbd> debug bounds</div>
        <div><kbd>R</kbd> reset</div>
        <div><kbd>Esc</kbd> release keys</div>
      </div>
    </section>
    <div class="notice">Uses RobotExpressive by Tomás Laulhé (CC0 1.0, public domain) — a free rigged model with dedicated idle / walk / run clips. No World of Warcraft assets, maps, textures, names, logos, or extracted data are used.</div>
  </div>
`;

const canvas = document.querySelector<HTMLCanvasElement>("#scene");
if (!canvas) {
  throw new Error("#scene canvas missing");
}

const assetStatus = document.querySelector<HTMLSpanElement>("#asset-status");
const animStatus = document.querySelector<HTMLSpanElement>("#anim-status");
const posStatus = document.querySelector<HTMLSpanElement>("#pos-status");
const cameraStatus = document.querySelector<HTMLSpanElement>("#camera-status");

const MODEL_URL = "/assets/models/RobotExpressive.glb";
const PLAYER_RADIUS = 0.43;
// RobotExpressive's mesh faces local +Z. playerRoot is yawed so its local +Z aligns
// with the movement direction, so the loaded model needs no extra yaw offset.
const MODEL_YAW = 0;
const PLAYER_START = new THREE.Vector3(-6.85, 0, 8.75);
const CAMERA_OFFSET = new THREE.Vector3(8.8, 13.2, 10.2);
const CAMERA_LOOK_OFFSET = new THREE.Vector3(0, 0.95, 0);
const keyState = new Set<string>();
const qaKeyState = new Set<string>();
const clock = new THREE.Clock();
const tmpVec = new THREE.Vector3();
const tmpVec2 = new THREE.Vector3();
const flames: Flame[] = [];
const labelSprites: THREE.Sprite[] = [];
const debugObjects: THREE.Object3D[] = [];
let debugVisible = false;
let followCamera = true;
let lastHudUpdate = 0;
let isMoving = false;
let lastMoveDirection = new THREE.Vector3(0, 0, 1);
let mixer: THREE.AnimationMixer | undefined;
const actions: Record<string, THREE.AnimationAction> = {};
let activeAction: THREE.AnimationAction | undefined;
let activeActionName = "Idle";
let characterModel: THREE.Object3D | undefined;

const playerModelInfo: PlayerModelInfo = {
  loaded: false,
  url: MODEL_URL,
  assetName: "RobotExpressive",
  license: "CC0 1.0 (public domain)",
  animations: [],
  hasSkinnedMesh: false,
  hasSkeleton: false,
};

const walkableAreas: RectArea[] = [
  { kind: "rect", name: "King's Ashen Road", x: -14, z: 8, width: 6.2, depth: 25 },
  { kind: "rect", name: "Crusader Market Row", x: 0, z: 1.5, width: 34, depth: 6.4 },
  { kind: "rect", name: "Plaguewell Plaza", x: 0, z: 10.5, width: 15.2, depth: 13.5 },
  { kind: "rect", name: "Scarlet Chapel Nave", x: 16, z: 1.5, width: 12.4, depth: 17 },
  { kind: "rect", name: "Burning Service Alley", x: -3.8, z: -10.5, width: 8.5, depth: 17.5 },
  { kind: "rect", name: "Cinder Bell Tower", x: -18, z: -7.2, width: 10.5, depth: 11.2 },
  { kind: "rect", name: "Undead Gauntlet", x: 11.5, z: -14.2, width: 23.5, depth: 5.6 },
  { kind: "rect", name: "Baron's Iron Gate", x: 25, z: -14.2, width: 8.5, depth: 13.2 },
  { kind: "rect", name: "North Ember Courtyard", x: 2.5, z: 19.0, width: 25.5, depth: 7.4 },
];

const blockers: Blocker[] = [
  { kind: "circle", name: "plague fountain", x: 0, z: 10.6, radius: 2.05 },
  { kind: "rect", name: "collapsed market cart", x: -6.2, z: 1.1, width: 2.5, depth: 1.25 },
  { kind: "rect", name: "burning barricade", x: -3.9, z: -4.4, width: 2.3, depth: 1.5 },
  { kind: "rect", name: "chapel altar", x: 16, z: 7.2, width: 4.7, depth: 1.15 },
  { kind: "rect", name: "iron portcullis", x: 27.4, z: -18.9, width: 3.4, depth: 1.0 },
  { kind: "rect", name: "bell rubble", x: -19.7, z: -7.6, width: 2.2, depth: 2.0 },
];

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: "high-performance",
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.45;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x090606);
scene.fog = new THREE.FogExp2(0x21100c, 0.018);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 160);
camera.position.copy(PLAYER_START).add(CAMERA_OFFSET);
camera.lookAt(PLAYER_START.clone().add(CAMERA_LOOK_OFFSET));

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.enabled = false;
controls.minDistance = 8;
controls.maxDistance = 32;
controls.maxPolarAngle = THREE.MathUtils.degToRad(70);
controls.target.copy(PLAYER_START);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.48, 0.55, 0.72);
composer.addPass(bloomPass);

const playerRoot = new THREE.Group();
playerRoot.name = "Playable rigged character root";
playerRoot.position.copy(PLAYER_START);
scene.add(playerRoot);

const fallbackAvatar = createFallbackAvatar();
playerRoot.add(fallbackAvatar);

const selectionRing = new THREE.Mesh(
  new THREE.RingGeometry(0.58, 0.72, 48),
  new THREE.MeshBasicMaterial({ color: 0xffd27b, transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
);
selectionRing.rotation.x = -Math.PI / 2;
selectionRing.position.y = 0.035;
playerRoot.add(selectionRing);

const playerLight = new THREE.PointLight(0xffa65a, 1.2, 6.5, 2.1);
playerLight.position.set(0, 1.35, 0);
playerRoot.add(playerLight);

const materials = createMaterials();
createLighting();
createDungeonLevel();
createDebugOverlay();
void loadPlayerModel();

window.addEventListener("keydown", (event) => {
  if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight"].includes(event.code)) {
    keyState.add(event.code);
    event.preventDefault();
  }
  if (event.code === "KeyG") {
    setDebugVisible(!debugVisible);
  }
  if (event.code === "KeyF") {
    toggleFollowCamera();
  }
  if (event.code === "KeyR") {
    resetPlayer();
  }
  if (event.code === "Escape") {
    keyState.clear();
    qaKeyState.clear();
  }
});

window.addEventListener("keyup", (event) => {
  keyState.delete(event.code);
});

window.addEventListener("blur", () => {
  keyState.clear();
  qaKeyState.clear();
});

window.addEventListener("resize", onResize);

window.__DUNGEON_DEBUG__ = {
  getState: () => getDebugState(),
  reset: () => {
    resetPlayer();
  },
  setPosition: (x: number, z: number) => {
    playerRoot.position.set(x, 0, z);
  },
  step: (codes: string[] = [], frames = 1, dt = 1 / 60) => {
    qaKeyState.clear();
    for (const code of codes) qaKeyState.add(code);
    const safeFrames = Math.max(1, Math.min(600, Math.floor(frames)));
    const safeDt = THREE.MathUtils.clamp(dt, 1 / 240, 1 / 15);
    for (let i = 0; i < safeFrames; i += 1) update(safeDt);
    qaKeyState.clear();
    return getDebugState();
  },
  canMoveTo: (x: number, z: number, radius = PLAYER_RADIUS) => canMoveTo(tmpVec.set(x, 0, z), radius),
  toggleDebug: () => setDebugVisible(!debugVisible),
  toggleFollow: () => toggleFollowCamera(),
};

animate();

function animate(): void {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 1 / 30);
  update(delta);
  composer.render();
}

function update(delta: number): void {
  const input = readMovementInput();
  const inputLength = input.lengthSq();
  isMoving = inputLength > 0.0001;

  if (isMoving) {
    input.normalize();
    lastMoveDirection.copy(input);
    const running = keyState.has("ShiftLeft") || keyState.has("ShiftRight") || qaKeyState.has("ShiftLeft") || qaKeyState.has("ShiftRight");
    const speed = running ? 5.1 : 3.05;
    attemptMove(input.multiplyScalar(speed * delta));
    const desiredRotation = Math.atan2(lastMoveDirection.x, lastMoveDirection.z);
    const currentQuat = playerRoot.quaternion.clone();
    const desiredQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, desiredRotation, 0));
    playerRoot.quaternion.copy(currentQuat.slerp(desiredQuat, 1 - Math.pow(0.0008, delta)));
  }

  selectionRing.rotation.z += delta * (isMoving ? 1.8 : 0.6);
  fallbackAvatar.position.y = Math.sin(clock.elapsedTime * (isMoving ? 9 : 2.5)) * (isMoving ? 0.045 : 0.018);

  const wantsRun = keyState.has("ShiftLeft") || keyState.has("ShiftRight") || qaKeyState.has("ShiftLeft") || qaKeyState.has("ShiftRight");
  const desiredActionName = !isMoving ? "Idle" : wantsRun ? "Running" : "Walking";
  fadeToAction(desiredActionName, 0.22);
  mixer?.update(delta);

  for (const flame of flames) {
    const flicker = 0.82 + Math.sin(clock.elapsedTime * 7.5 + flame.phase) * 0.13 + Math.sin(clock.elapsedTime * 17.0 + flame.phase * 0.73) * 0.05;
    flame.mesh.scale.setScalar(flicker);
    flame.light.intensity = flame.baseIntensity * flicker;
  }

  if (followCamera) {
    const targetCameraPosition = playerRoot.position.clone().add(CAMERA_OFFSET);
    camera.position.lerp(targetCameraPosition, 1 - Math.pow(0.0018, delta));
    camera.lookAt(playerRoot.position.clone().add(CAMERA_LOOK_OFFSET));
    controls.target.copy(playerRoot.position);
  } else {
    controls.update();
  }

  for (const sprite of labelSprites) {
    const distance = sprite.position.distanceTo(camera.position);
    sprite.material.opacity = THREE.MathUtils.clamp(1.6 - distance / 42, 0.28, 0.86);
  }

  if (clock.elapsedTime - lastHudUpdate > 0.12) {
    updateHud();
    lastHudUpdate = clock.elapsedTime;
  }
}

function readMovementInput(): THREE.Vector3 {
  const input = new THREE.Vector3();
  const has = (code: string) => keyState.has(code) || qaKeyState.has(code);
  if (has("KeyW") || has("ArrowUp")) input.z -= 1;
  if (has("KeyS") || has("ArrowDown")) input.z += 1;
  if (has("KeyA") || has("ArrowLeft")) input.x -= 1;
  if (has("KeyD") || has("ArrowRight")) input.x += 1;
  return input;
}

function attemptMove(delta: THREE.Vector3): void {
  const current = playerRoot.position;
  const xAttempt = tmpVec.set(current.x + delta.x, 0, current.z);
  if (canMoveTo(xAttempt, PLAYER_RADIUS)) current.x = xAttempt.x;
  const zAttempt = tmpVec.set(current.x, 0, current.z + delta.z);
  if (canMoveTo(zAttempt, PLAYER_RADIUS)) current.z = zAttempt.z;
}

function canMoveTo(pos: THREE.Vector3, radius: number): boolean {
  const insideWalkable = walkableAreas.some((area) => isInsideRect(pos, area, radius));
  if (!insideWalkable) return false;
  return !blockers.some((blocker) => isInsideBlocker(pos, blocker, radius));
}

function isInsideRect(pos: THREE.Vector3, area: RectArea, radius: number): boolean {
  const b = rectBounds(area);
  return pos.x >= b.minX + radius && pos.x <= b.maxX - radius && pos.z >= b.minZ + radius && pos.z <= b.maxZ - radius;
}

function isInsideBlocker(pos: THREE.Vector3, blocker: Blocker, radius: number): boolean {
  if (blocker.kind === "circle") {
    const dx = pos.x - blocker.x;
    const dz = pos.z - blocker.z;
    return dx * dx + dz * dz <= (blocker.radius + radius) ** 2;
  }
  const b = rectBounds(blocker);
  return pos.x >= b.minX - radius && pos.x <= b.maxX + radius && pos.z >= b.minZ - radius && pos.z <= b.maxZ + radius;
}

function resetPlayer(): void {
  playerRoot.position.copy(PLAYER_START);
  playerRoot.rotation.set(0, 0, 0);
  lastMoveDirection.set(0, 0, 1);
  keyState.clear();
  qaKeyState.clear();
}

function toggleFollowCamera(): boolean {
  followCamera = !followCamera;
  controls.enabled = !followCamera;
  if (!followCamera) {
    controls.target.copy(playerRoot.position);
  }
  updateHud();
  return followCamera;
}

function setDebugVisible(visible: boolean): boolean {
  debugVisible = visible;
  for (const object of debugObjects) object.visible = debugVisible;
  return debugVisible;
}

async function loadPlayerModel(): Promise<void> {
  const loader = new GLTFLoader();
  try {
    const gltf = await loader.loadAsync(MODEL_URL);
    attachPlayerGltf(gltf);
  } catch (error) {
    playerModelInfo.error = error instanceof Error ? error.message : String(error);
    playerModelInfo.loaded = false;
    if (assetStatus) assetStatus.textContent = `model load failed; using fallback (${playerModelInfo.error})`;
  }
}

function attachPlayerGltf(gltf: GLTF): void {
  const model = gltf.scene;
  model.name = "Cesium Man rigged animated GLB";
  model.traverse((object) => {
    if (isMesh(object)) {
      object.castShadow = true;
      object.receiveShadow = true;
      if (Array.isArray(object.material)) {
        object.material.forEach((material) => tuneLoadedMaterial(material));
      } else {
        tuneLoadedMaterial(object.material);
      }
    }
    if (isSkinnedMesh(object)) {
      playerModelInfo.hasSkinnedMesh = true;
      playerModelInfo.hasSkeleton = object.skeleton.bones.length > 0;
    }
  });

  const initialBox = new THREE.Box3().setFromObject(model);
  const initialSize = initialBox.getSize(tmpVec2);
  const initialHeight = Math.max(initialSize.y, 0.01);
  model.scale.setScalar(1.58 / initialHeight);
  const scaledBox = new THREE.Box3().setFromObject(model);
  const scaledCenter = scaledBox.getCenter(tmpVec2);
  model.position.x -= scaledCenter.x;
  model.position.z -= scaledCenter.z;
  model.position.y -= scaledBox.min.y;
  model.rotation.y = MODEL_YAW;

  fallbackAvatar.visible = false;
  playerRoot.add(model);
  characterModel = model;

  mixer = new THREE.AnimationMixer(model);
  playerModelInfo.animations = gltf.animations.map((clip, index) => clip.name || `clip ${index + 1}`);
  for (const clip of gltf.animations) {
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.enabled = true;
    action.setEffectiveWeight(0);
    actions[clip.name] = action;
  }
  // Locomotion state machine: Idle when still, Walking when moving, Running with Shift.
  const startName = actions.Idle ? "Idle" : actions.Walking ? "Walking" : gltf.animations[0]?.name;
  if (startName && actions[startName]) {
    activeAction = actions[startName];
    activeActionName = startName;
    activeAction.setEffectiveWeight(1);
    activeAction.play();
  }

  playerModelInfo.loaded = true;
  updateHud();
}

function fadeToAction(name: string, duration: number): void {
  const next = actions[name];
  if (!next || next === activeAction) return;
  const previous = activeAction;
  activeAction = next;
  activeActionName = name;
  if (previous) previous.fadeOut(duration);
  next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(duration).play();
}

function tuneLoadedMaterial(material: THREE.Material): void {
  material.side = THREE.FrontSide;
  if ("roughness" in material) {
    (material as THREE.MeshStandardMaterial).roughness = 0.72;
  }
  if ("metalness" in material) {
    (material as THREE.MeshStandardMaterial).metalness = 0.08;
  }
}

function isMesh(object: THREE.Object3D): object is THREE.Mesh {
  return (object as THREE.Mesh).isMesh === true;
}

function isSkinnedMesh(object: THREE.Object3D): object is THREE.SkinnedMesh {
  return (object as THREE.SkinnedMesh).isSkinnedMesh === true;
}

function createFallbackAvatar(): THREE.Group {
  const group = new THREE.Group();
  group.name = "temporary capsule avatar until GLB loads";
  const cloak = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.34, 0.78, 6, 12),
    new THREE.MeshStandardMaterial({ color: 0x7f1f24, roughness: 0.62, metalness: 0.04 }),
  );
  cloak.position.y = 0.82;
  cloak.castShadow = true;
  const helm = new THREE.Mesh(
    new THREE.SphereGeometry(0.23, 16, 12),
    new THREE.MeshStandardMaterial({ color: 0xd9b16f, roughness: 0.48, metalness: 0.2 }),
  );
  helm.position.set(0, 1.45, 0.02);
  helm.castShadow = true;
  const sword = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.85, 0.08),
    new THREE.MeshStandardMaterial({ color: 0xded6c8, roughness: 0.35, metalness: 0.72 }),
  );
  sword.position.set(0.38, 0.74, 0.1);
  sword.rotation.z = -0.34;
  sword.castShadow = true;
  group.add(cloak, helm, sword);
  return group;
}

function createLighting(): void {
  const hemisphere = new THREE.HemisphereLight(0x6c5a4e, 0x241006, 1.75);
  scene.add(hemisphere);

  const moon = new THREE.DirectionalLight(0xffdfb0, 1.78);
  moon.position.set(-14, 28, 16);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  moon.shadow.camera.near = 1;
  moon.shadow.camera.far = 80;
  moon.shadow.camera.left = -38;
  moon.shadow.camera.right = 38;
  moon.shadow.camera.top = 38;
  moon.shadow.camera.bottom = -38;
  moon.shadow.bias = -0.0002;
  moon.shadow.normalBias = 0.035;
  scene.add(moon);

  const plagueGlow = new THREE.PointLight(0x85ff82, 1.6, 14, 2.1);
  plagueGlow.position.set(0, 1.2, 10.6);
  scene.add(plagueGlow);
}

function createMaterials(): Record<string, THREE.Material> {
  const cobble = makeCobbleTexture("#3b302b", "#54443c", "#231b19");
  cobble.repeat.set(8, 8);
  const ashCobble = makeCobbleTexture("#302b2b", "#413734", "#1a1515");
  ashCobble.repeat.set(5, 5);
  const wallTexture = makeWallTexture();
  wallTexture.repeat.set(2.5, 1);

  return {
    floor: new THREE.MeshStandardMaterial({ map: cobble, color: 0xd3b99a, roughness: 0.91, metalness: 0.02 }),
    altFloor: new THREE.MeshStandardMaterial({ map: ashCobble, color: 0xb49a7e, roughness: 0.94, metalness: 0.01 }),
    wall: new THREE.MeshStandardMaterial({ map: wallTexture, color: 0x7c6658, roughness: 0.86, metalness: 0.03 }),
    wallDark: new THREE.MeshStandardMaterial({ color: 0x4a382f, roughness: 0.92, metalness: 0.02 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x5a1718, roughness: 0.76, metalness: 0.04 }),
    charred: new THREE.MeshStandardMaterial({ color: 0x19110f, roughness: 0.97, metalness: 0.01 }),
    ember: new THREE.MeshStandardMaterial({ color: 0xff7a2f, emissive: 0xff5a16, emissiveIntensity: 2.4, roughness: 0.35 }),
    plague: new THREE.MeshStandardMaterial({ color: 0x83f27b, emissive: 0x51ff6d, emissiveIntensity: 1.75, roughness: 0.28, metalness: 0.0, transparent: true, opacity: 0.77 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x272322, roughness: 0.45, metalness: 0.75 }),
    scarlet: new THREE.MeshStandardMaterial({ color: 0x9e2228, roughness: 0.64, metalness: 0.05 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xf0be64, roughness: 0.48, metalness: 0.3 }),
    bone: new THREE.MeshStandardMaterial({ color: 0xd8cfb5, roughness: 0.72, metalness: 0.0 }),
  };
}

function createDungeonLevel(): void {
  const levelRoot = new THREE.Group();
  levelRoot.name = "Original Stratholme-inspired dungeon geometry";
  scene.add(levelRoot);

  const undercroft = new THREE.Mesh(
    new THREE.BoxGeometry(58, 0.35, 48),
    new THREE.MeshStandardMaterial({ color: 0x100b0a, roughness: 1 }),
  );
  undercroft.position.set(2, -0.24, 1.5);
  undercroft.receiveShadow = true;
  levelRoot.add(undercroft);

  walkableAreas.forEach((area, index) => {
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(area.width, 0.18, area.depth),
      index % 2 === 0 ? materials.floor : materials.altFloor,
    );
    floor.position.set(area.x, -0.02, area.z);
    floor.receiveShadow = true;
    floor.name = `${area.name} floor`;
    levelRoot.add(floor);

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(area.width + 0.12, 0.08, area.depth + 0.12),
      new THREE.MeshBasicMaterial({ color: 0x241713, transparent: true, opacity: 0.18 }),
    );
    trim.position.set(area.x, 0.02, area.z);
    trim.name = `${area.name} grime overlay`;
    levelRoot.add(trim);
  });

  buildPerimeterWalls(levelRoot);
  createZoneDressing(levelRoot);
  createLabels();
}

function buildPerimeterWalls(root: THREE.Group): void {
  for (const rect of walkableAreas) {
    const b = rectBounds(rect);
    const sides: Array<"left" | "right" | "top" | "bottom"> = ["left", "right", "top", "bottom"];
    for (const side of sides) {
      const baseSpan: [number, number] = side === "left" || side === "right" ? [b.minZ, b.maxZ] : [b.minX, b.maxX];
      const cuts = findOpenings(rect, side);
      const segments = subtractIntervals(baseSpan, cuts);
      for (const [start, end] of segments) {
        if (end - start < 0.55) continue;
        addWallSegment(root, rect, side, start, end);
      }
    }
  }
}

function findOpenings(rect: RectArea, side: "left" | "right" | "top" | "bottom"): Array<[number, number]> {
  const b = rectBounds(rect);
  const cuts: Array<[number, number]> = [];
  const sideX = side === "left" ? b.minX : side === "right" ? b.maxX : undefined;
  const sideZ = side === "bottom" ? b.minZ : side === "top" ? b.maxZ : undefined;
  for (const other of walkableAreas) {
    if (other === rect) continue;
    const ob = rectBounds(other);
    if (sideX !== undefined) {
      const crossesSide = sideX >= ob.minX - 0.04 && sideX <= ob.maxX + 0.04;
      if (crossesSide) {
        const start = Math.max(b.minZ, ob.minZ) + 0.15;
        const end = Math.min(b.maxZ, ob.maxZ) - 0.15;
        if (end > start) cuts.push([start, end]);
      }
    }
    if (sideZ !== undefined) {
      const crossesSide = sideZ >= ob.minZ - 0.04 && sideZ <= ob.maxZ + 0.04;
      if (crossesSide) {
        const start = Math.max(b.minX, ob.minX) + 0.15;
        const end = Math.min(b.maxX, ob.maxX) - 0.15;
        if (end > start) cuts.push([start, end]);
      }
    }
  }
  return cuts;
}

function subtractIntervals(base: [number, number], cuts: Array<[number, number]>): Array<[number, number]> {
  let segments: Array<[number, number]> = [base];
  for (const cut of cuts) {
    const [cutStart, cutEnd] = cut;
    const next: Array<[number, number]> = [];
    for (const [start, end] of segments) {
      if (cutEnd <= start || cutStart >= end) {
        next.push([start, end]);
      } else {
        if (cutStart > start) next.push([start, Math.min(cutStart, end)]);
        if (cutEnd < end) next.push([Math.max(cutEnd, start), end]);
      }
    }
    segments = next;
  }
  return segments;
}

function addWallSegment(root: THREE.Group, rect: RectArea, side: "left" | "right" | "top" | "bottom", start: number, end: number): void {
  const b = rectBounds(rect);
  const thickness = 0.55;
  const height = side === "top" && rect.name.includes("Chapel") ? 3.1 : 2.15;
  const length = end - start;
  const geometry = side === "left" || side === "right"
    ? new THREE.BoxGeometry(thickness, height, length)
    : new THREE.BoxGeometry(length, height, thickness);
  const wall = new THREE.Mesh(geometry, materials.wall);
  wall.castShadow = true;
  wall.receiveShadow = true;
  const x = side === "left" ? b.minX - thickness / 2 : side === "right" ? b.maxX + thickness / 2 : (start + end) / 2;
  const z = side === "bottom" ? b.minZ - thickness / 2 : side === "top" ? b.maxZ + thickness / 2 : (start + end) / 2;
  wall.position.set(x, height / 2 - 0.02, z);
  wall.name = `${rect.name} ${side} wall`;
  root.add(wall);

  const cap = new THREE.Mesh(
    side === "left" || side === "right" ? new THREE.BoxGeometry(thickness * 1.25, 0.18, length) : new THREE.BoxGeometry(length, 0.18, thickness * 1.25),
    materials.wallDark,
  );
  cap.position.set(x, height + 0.08, z);
  cap.castShadow = true;
  cap.receiveShadow = true;
  root.add(cap);

  const count = Math.floor(length / 3.4);
  for (let i = 1; i <= count; i += 1) {
    const t = start + (i / (count + 1)) * length;
    const merlon = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.46, 0.58), materials.wallDark);
    merlon.castShadow = true;
    merlon.receiveShadow = true;
    if (side === "left" || side === "right") merlon.position.set(x, height + 0.36, t);
    else merlon.position.set(t, height + 0.36, z);
    root.add(merlon);
  }
}

function createZoneDressing(root: THREE.Group): void {
  addArch(root, -14, 20.8, 0, "King's Gate");
  addArch(root, 25, -20.6, Math.PI / 2, "Baron's Gate");
  addPlagueFountain(root);
  addChapel(root);
  addBellTower(root);
  addBurningHouses(root);
  addMarketProps(root);
  addGauntlet(root);
  addCourtyard(root);
  createTorches(root);
  createAmbientParticles(root);
}

function addArch(root: THREE.Group, x: number, z: number, rotationY: number, name: string): void {
  const group = new THREE.Group();
  group.name = `${name} gothic arch`;
  group.position.set(x, 0, z);
  group.rotation.y = rotationY;

  const pillarGeo = new THREE.BoxGeometry(0.75, 3.2, 0.75);
  const lintelGeo = new THREE.BoxGeometry(5.3, 0.82, 0.9);
  const topGeo = new THREE.CylinderGeometry(2.65, 2.65, 0.32, 28, 1, true, 0, Math.PI);
  const left = new THREE.Mesh(pillarGeo, materials.wallDark);
  const right = new THREE.Mesh(pillarGeo, materials.wallDark);
  const lintel = new THREE.Mesh(lintelGeo, materials.wallDark);
  const arc = new THREE.Mesh(topGeo, materials.gold);
  left.position.set(-2.25, 1.55, 0);
  right.position.set(2.25, 1.55, 0);
  lintel.position.set(0, 3.2, 0);
  arc.position.set(0, 3.52, 0);
  arc.rotation.z = Math.PI;
  [left, right, lintel, arc].forEach((mesh) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  root.add(group);
}

function addPlagueFountain(root: THREE.Group): void {
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.45, 0.55, 44), materials.wallDark);
  base.position.set(0, 0.27, 10.6);
  base.castShadow = true;
  base.receiveShadow = true;
  const pool = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.1, 44), materials.plague);
  pool.position.set(0, 0.62, 10.6);
  const obelisk = new THREE.Mesh(new THREE.ConeGeometry(0.55, 2.9, 5), materials.charred);
  obelisk.position.set(0, 2.0, 10.6);
  obelisk.castShadow = true;
  const halo = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.035, 8, 80), new THREE.MeshBasicMaterial({ color: 0x7eff83, transparent: true, opacity: 0.45 }));
  halo.position.set(0, 0.74, 10.6);
  halo.rotation.x = Math.PI / 2;
  root.add(base, pool, obelisk, halo);
}

function addChapel(root: THREE.Group): void {
  for (let z = -4.6; z <= 5.7; z += 3.1) {
    addPillar(root, 11.0, z, 2.8, 0.48);
    addPillar(root, 21.0, z, 2.8, 0.48);
  }
  const altar = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.9, 1.15), materials.scarlet);
  altar.position.set(16, 0.45, 7.2);
  altar.castShadow = true;
  altar.receiveShadow = true;
  const crest = new THREE.Mesh(new THREE.TorusKnotGeometry(0.35, 0.06, 64, 8), materials.gold);
  crest.position.set(16, 1.1, 7.2);
  crest.castShadow = true;
  const carpet = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.05, 12.8), new THREE.MeshStandardMaterial({ color: 0x7b1e24, roughness: 0.9 }));
  carpet.position.set(16, 0.07, 0.4);
  carpet.receiveShadow = true;
  root.add(altar, crest, carpet);
}

function addBellTower(root: THREE.Group): void {
  const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.75, 3.9, 8), materials.wallDark);
  towerBase.position.set(-20.2, 1.9, -9.8);
  towerBase.castShadow = true;
  towerBase.receiveShadow = true;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.85, 2.1, 8), materials.roof);
  roof.position.set(-20.2, 4.9, -9.8);
  roof.castShadow = true;
  const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.72, 0.9, 18), materials.gold);
  bell.position.set(-20.2, 2.4, -9.8);
  bell.castShadow = true;
  root.add(towerBase, roof, bell);

  addRubble(root, -19.7, -7.6, 8);
}

function addBurningHouses(root: THREE.Group): void {
  const houses = [
    [-9.6, -8.5, 2.6, 2.0, 0.2],
    [-3.5, -18.0, 3.0, 2.2, -0.15],
    [4.1, -8.2, 2.6, 1.8, 0.12],
  ] as const;
  for (const [x, z, width, depth, rot] of houses) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rot;
    const walls = new THREE.Mesh(new THREE.BoxGeometry(width, 1.7, depth), materials.charred);
    walls.position.y = 0.85;
    walls.castShadow = true;
    walls.receiveShadow = true;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(width, depth) * 0.72, 1.0, 4), materials.roof);
    roof.position.y = 2.05;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    group.add(walls, roof);
    root.add(group);

    addFlame(root, x - 0.42, z + 0.25, 0.55, 2.8);
    addFlame(root, x + 0.55, z - 0.35, 0.46, 2.1);
  }
  addRubble(root, -3.9, -4.4, 7);
}

function addMarketProps(root: THREE.Group): void {
  addCart(root, -6.2, 1.1, -0.28);
  for (const [x, z] of [[-11.5, 2.6], [-0.4, -1.1], [4.1, 3.1], [8.6, 1.5]] as const) {
    addCrateStack(root, x, z);
  }
  for (const [x, z] of [[-13.7, 14.6], [-14.7, 5.1], [-9.7, 0.1], [10.0, -14.6], [20.1, -14.1]] as const) {
    addBonePile(root, x, z);
  }
}

function addGauntlet(root: THREE.Group): void {
  for (let x = 3; x <= 20; x += 4.2) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.15, 5), materials.iron);
    spike.position.set(x, 0.58, -16.9);
    spike.castShadow = true;
    root.add(spike);
  }
  for (let z = -19.3; z <= -9.4; z += 2.0) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.13, 2.3, 0.13), materials.iron);
    bar.position.set(27.4, 1.18, z);
    bar.castShadow = true;
    root.add(bar);
  }
  const header = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.34, 0.34), materials.iron);
  header.position.set(27.4, 2.3, -18.9);
  header.rotation.y = Math.PI / 2;
  header.castShadow = true;
  root.add(header);
}

function addCourtyard(root: THREE.Group): void {
  for (const [x, z] of [[-8.5, 19.4], [-1, 21.1], [7.5, 18.5], [13.6, 20.9]] as const) {
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 1.8, 8), materials.charred);
    trunk.position.y = 0.9;
    trunk.castShadow = true;
    const branches = new THREE.Mesh(new THREE.ConeGeometry(0.95, 2.2, 7), materials.charred);
    branches.position.y = 2.4;
    branches.rotation.z = 0.18;
    branches.castShadow = true;
    tree.add(trunk, branches);
    tree.position.set(x, 0, z);
    root.add(tree);
  }
}

function createTorches(root: THREE.Group): void {
  const torchPositions = [
    [-16.7, 19.0], [-11.2, 18.5], [-16.8, 5.0], [-10.7, 1.0],
    [-4.8, 4.5], [5.9, 4.7], [9.7, 1.5], [22.2, 1.0],
    [11.8, -5.5], [20.4, -5.2], [2.4, -13.3], [16.4, -12.0],
    [28.5, -13.5], [-22.6, -3.2], [-13.0, -11.9], [8.5, 19.2],
  ] as const;
  for (const [x, z] of torchPositions) {
    addWallTorch(root, x, z);
  }
}

function addWallTorch(root: THREE.Group, x: number, z: number): void {
  const sconce = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.58, 8), materials.iron);
  sconce.position.set(x, 1.12, z);
  sconce.rotation.z = Math.PI / 2;
  sconce.castShadow = true;
  const flame = addFlame(root, x, z, 0.28, 1.35);
  flame.mesh.position.y = 1.58;
  flame.light.position.y = 1.8;
  root.add(sconce);
}

function addFlame(root: THREE.Group, x: number, z: number, scale: number, intensity: number): Flame {
  const flameMaterial = new THREE.MeshBasicMaterial({ color: 0xff8d32, transparent: true, opacity: 0.88 });
  const flameMesh = new THREE.Mesh(new THREE.ConeGeometry(scale * 0.38, scale * 1.1, 9), flameMaterial);
  flameMesh.name = "animated torch flame";
  flameMesh.position.set(x, 0.55 + scale * 0.5, z);
  const light = new THREE.PointLight(0xff9b46, intensity, 8.5 + scale * 4, 2.0);
  light.position.set(x, 1.0 + scale * 0.8, z);
  const flame: Flame = { mesh: flameMesh, light, baseIntensity: intensity, phase: Math.random() * Math.PI * 2 };
  flames.push(flame);
  root.add(flameMesh, light);
  return flame;
}

function addPillar(root: THREE.Group, x: number, z: number, height: number, radius: number): void {
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.15, height, 12), materials.wallDark);
  pillar.position.set(x, height / 2, z);
  pillar.castShadow = true;
  pillar.receiveShadow = true;
  const cap = new THREE.Mesh(new THREE.BoxGeometry(radius * 2.4, 0.18, radius * 2.4), materials.gold);
  cap.position.set(x, height + 0.08, z);
  cap.castShadow = true;
  root.add(pillar, cap);
}

function addCart(root: THREE.Group, x: number, z: number, rotation: number): void {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rotation;
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.42, 1.25), materials.charred);
  bed.position.y = 0.42;
  bed.castShadow = true;
  bed.receiveShadow = true;
  group.add(bed);
  for (const wx of [-0.88, 0.88]) {
    for (const wz of [-0.58, 0.58]) {
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.055, 8, 18), materials.iron);
      wheel.position.set(wx, 0.29, wz);
      wheel.rotation.y = Math.PI / 2;
      wheel.castShadow = true;
      group.add(wheel);
    }
  }
  root.add(group);
}

function addCrateStack(root: THREE.Group, x: number, z: number): void {
  const count = 2 + Math.floor(Math.random() * 2);
  for (let i = 0; i < count; i += 1) {
    const size = 0.62 + Math.random() * 0.22;
    const crate = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), materials.charred);
    crate.position.set(x + (Math.random() - 0.5) * 0.75, size / 2 + i * 0.12, z + (Math.random() - 0.5) * 0.75);
    crate.rotation.y = Math.random() * Math.PI;
    crate.castShadow = true;
    crate.receiveShadow = true;
    root.add(crate);
  }
}

function addBonePile(root: THREE.Group, x: number, z: number): void {
  for (let i = 0; i < 5; i += 1) {
    const bone = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.7 + Math.random() * 0.25, 8), materials.bone);
    bone.position.set(x + (Math.random() - 0.5) * 1.0, 0.13 + i * 0.015, z + (Math.random() - 0.5) * 0.8);
    bone.rotation.set(Math.random() * 0.8, Math.random() * Math.PI, Math.PI / 2 + Math.random() * 0.35);
    bone.castShadow = true;
    root.add(bone);
  }
}

function addRubble(root: THREE.Group, x: number, z: number, count: number): void {
  for (let i = 0; i < count; i += 1) {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22 + Math.random() * 0.28, 0), materials.wallDark);
    rock.position.set(x + (Math.random() - 0.5) * 2.1, 0.18, z + (Math.random() - 0.5) * 1.8);
    rock.rotation.set(Math.random(), Math.random(), Math.random());
    rock.castShadow = true;
    rock.receiveShadow = true;
    root.add(rock);
  }
}

function createAmbientParticles(root: THREE.Group): void {
  const positions = new Float32Array(240 * 3);
  const colors = new Float32Array(240 * 3);
  const emberColor = new THREE.Color(0xff9a49);
  const ashColor = new THREE.Color(0x74645a);
  for (let i = 0; i < 240; i += 1) {
    positions[i * 3] = -25 + Math.random() * 55;
    positions[i * 3 + 1] = 0.9 + Math.random() * 5.5;
    positions[i * 3 + 2] = -23 + Math.random() * 48;
    const color = Math.random() > 0.72 ? emberColor : ashColor;
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const points = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({ size: 0.075, vertexColors: true, transparent: true, opacity: 0.52, depthWrite: false }),
  );
  points.name = "floating ash and ember particles";
  root.add(points);
}

function createLabels(): void {
  const labels = [
    ["Plaguewell Plaza", 0, 2.5, 10.6],
    ["Scarlet Chapel", 16, 2.8, 1.5],
    ["Burning Alley", -4, 2.2, -10.4],
    ["Baron's Gate", 25.2, 2.2, -14.3],
  ] as const;
  for (const [text, x, y, z] of labels) {
    const sprite = createTextSprite(text);
    sprite.position.set(x, y, z);
    labelSprites.push(sprite);
    scene.add(sprite);
  }
}

function createTextSprite(text: string): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D canvas unsupported");
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = "rgba(17, 8, 5, 0.68)";
  roundRect(ctx, 18, 26, 476, 72, 18);
  ctx.fill();
  ctx.strokeStyle = "rgba(242, 189, 98, 0.62)";
  ctx.lineWidth = 3;
  roundRect(ctx, 18, 26, 476, 72, 18);
  ctx.stroke();
  ctx.font = "bold 38px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffe6a8";
  ctx.shadowColor = "rgba(255, 114, 39, 0.6)";
  ctx.shadowBlur = 12;
  ctx.fillText(text, 256, 63);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(4.9, 1.22, 1);
  return sprite;
}

function createDebugOverlay(): void {
  const debugGroup = new THREE.Group();
  debugGroup.name = "debug walkable and blocker bounds";
  debugGroup.visible = false;
  debugObjects.push(debugGroup);
  scene.add(debugGroup);

  for (const area of walkableAreas) {
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(area.width, area.depth),
      new THREE.MeshBasicMaterial({ color: 0x6dff8c, transparent: true, opacity: 0.08, side: THREE.DoubleSide }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(area.x, 0.09, area.z);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(area.width, 0.04, area.depth)),
      new THREE.LineBasicMaterial({ color: 0x6dff8c, transparent: true, opacity: 0.82 }),
    );
    edges.position.set(area.x, 0.13, area.z);
    debugGroup.add(plane, edges);
  }
  for (const blocker of blockers) {
    if (blocker.kind === "circle") {
      const circle = new THREE.Mesh(
        new THREE.CircleGeometry(blocker.radius, 48),
        new THREE.MeshBasicMaterial({ color: 0xff4f4f, transparent: true, opacity: 0.18, side: THREE.DoubleSide }),
      );
      circle.rotation.x = -Math.PI / 2;
      circle.position.set(blocker.x, 0.16, blocker.z);
      debugGroup.add(circle);
    } else {
      const rect = new THREE.Mesh(
        new THREE.PlaneGeometry(blocker.width, blocker.depth),
        new THREE.MeshBasicMaterial({ color: 0xff4f4f, transparent: true, opacity: 0.18, side: THREE.DoubleSide }),
      );
      rect.rotation.x = -Math.PI / 2;
      rect.position.set(blocker.x, 0.16, blocker.z);
      debugGroup.add(rect);
    }
  }
}

function updateHud(): void {
  if (assetStatus) {
    assetStatus.classList.toggle("loading-pill", !playerModelInfo.loaded && !playerModelInfo.error);
    const skinText = playerModelInfo.hasSkinnedMesh ? "skinned rig" : "no skin detected";
    const animText = playerModelInfo.animations.length ? `${playerModelInfo.animations.length} clip(s)` : "no clips";
    assetStatus.textContent = playerModelInfo.loaded
      ? `${playerModelInfo.assetName} · ${skinText} · ${animText}`
      : playerModelInfo.error ? `fallback avatar · ${playerModelInfo.error}` : "loading RobotExpressive GLB";
  }
  if (animStatus) {
    const actionText = activeAction ? `${activeActionName.toLowerCase()} clip active` : "waiting for GLB clip";
    animStatus.textContent = `${actionText}${debugVisible ? " · debug bounds on" : ""}`;
  }
  if (posStatus) {
    posStatus.textContent = `x ${playerRoot.position.x.toFixed(1)} · z ${playerRoot.position.z.toFixed(1)}`;
  }
  if (cameraStatus) {
    cameraStatus.textContent = followCamera ? "follow · angled top-down" : "orbit inspection mode";
  }
}

function getDebugState(): Record<string, unknown> {
  return {
    title: document.title,
    position: { x: Number(playerRoot.position.x.toFixed(3)), y: Number(playerRoot.position.y.toFixed(3)), z: Number(playerRoot.position.z.toFixed(3)) },
    isMoving,
    canMoveAtCurrentPosition: canMoveTo(playerRoot.position, PLAYER_RADIUS),
    followCamera,
    camera: {
      x: Number(camera.position.x.toFixed(3)),
      y: Number(camera.position.y.toFixed(3)),
      z: Number(camera.position.z.toFixed(3)),
      distanceToPlayer: Number(camera.position.distanceTo(playerRoot.position).toFixed(3)),
    },
    model: playerModelInfo,
    animation: {
      hasMixer: Boolean(mixer),
      hasWalkAction: Boolean(actions.Walking),
      activeClip: activeActionName,
      isRunningClip: activeAction?.isRunning() ?? false,
      activeWeight: Number((activeAction?.getEffectiveWeight() ?? 0).toFixed(3)),
      time: Number((activeAction?.time ?? 0).toFixed(3)),
      availableClips: Object.keys(actions),
    },
    character: characterModel
      ? (() => {
          const q = new THREE.Quaternion();
          characterModel.getWorldQuaternion(q);
          const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
          return {
            worldForward: { x: Number(f.x.toFixed(3)), y: Number(f.y.toFixed(3)), z: Number(f.z.toFixed(3)) },
            moveDir: { x: Number(lastMoveDirection.x.toFixed(3)), z: Number(lastMoveDirection.z.toFixed(3)) },
            forwardDotMove: Number(f.clone().setY(0).normalize().dot(lastMoveDirection.clone().setY(0).normalize()).toFixed(3)),
          };
        })()
      : null,
    walkableAreaNames: walkableAreas.map((area) => area.name),
    blockerNames: blockers.map((blocker) => blocker.name),
  };
}

function onResize(): void {
  const width = window.innerWidth;
  const height = window.innerHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
  composer.setSize(width, height);
  bloomPass.resolution.set(width, height);
}

function rectBounds(rect: RectArea | RectBlocker): { minX: number; maxX: number; minZ: number; maxZ: number } {
  return {
    minX: rect.x - rect.width / 2,
    maxX: rect.x + rect.width / 2,
    minZ: rect.z - rect.depth / 2,
    maxZ: rect.z + rect.depth / 2,
  };
}

function makeCobbleTexture(base: string, high: string, low: string): THREE.CanvasTexture {
  const canvasTexture = document.createElement("canvas");
  canvasTexture.width = 512;
  canvasTexture.height = 512;
  const ctx = canvasTexture.getContext("2d");
  if (!ctx) throw new Error("2D canvas unsupported");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 512);
  for (let y = -10; y < 540; y += 42) {
    const offset = Math.floor(y / 42) % 2 === 0 ? 0 : 32;
    for (let x = -30; x < 560; x += 68) {
      const width = 50 + Math.random() * 18;
      const height = 30 + Math.random() * 11;
      ctx.fillStyle = Math.random() > 0.5 ? high : "#493b34";
      roundRect(ctx, x + offset + Math.random() * 5, y + Math.random() * 5, width, height, 8);
      ctx.fill();
      ctx.strokeStyle = low;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  }
  for (let i = 0; i < 2400; i += 1) {
    const v = Math.floor(Math.random() * 26);
    ctx.fillStyle = `rgba(${v}, ${v * 0.8}, ${v * 0.65}, 0.16)`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 1.2, 1.2);
  }
  const texture = new THREE.CanvasTexture(canvasTexture);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}

function makeWallTexture(): THREE.CanvasTexture {
  const canvasTexture = document.createElement("canvas");
  canvasTexture.width = 512;
  canvasTexture.height = 256;
  const ctx = canvasTexture.getContext("2d");
  if (!ctx) throw new Error("2D canvas unsupported");
  ctx.fillStyle = "#69564b";
  ctx.fillRect(0, 0, 512, 256);
  for (let y = 0; y < 256; y += 32) {
    const offset = (y / 32) % 2 === 0 ? 0 : 42;
    for (let x = -50; x < 540; x += 84) {
      ctx.fillStyle = Math.random() > 0.5 ? "#776459" : "#5f4d43";
      ctx.fillRect(x + offset, y + 2, 80, 28);
      ctx.strokeStyle = "#312520";
      ctx.strokeRect(x + offset, y + 2, 80, 28);
    }
  }
  const texture = new THREE.CanvasTexture(canvasTexture);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}
