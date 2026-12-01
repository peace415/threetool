import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const DATA = window.__THREETOOL_SCENE__ || {};
const app = document.getElementById('app');
const loading = document.getElementById('loading');
const scene = new THREE.Scene();
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = DATA.environment?.shadowsEnabled !== false;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = Number(DATA.environment?.exposure) || 1;
app.appendChild(renderer.domElement);

const textureLoader = new THREE.TextureLoader();
const objectMap = new Map();
const stateMap = new Map();
const eventMap = new Map();
const animationAssets = new Map();
const cameraTypeMap = new Map();
const tweens = new Map();
const runners = new Map();
const variables = new Map();
const distanceStates = new Map();
const collisionStates = new Map();
let lastHover = null;
let clickTimer = 0;
let camera = null;
let controls = null;

function vector(value) {
  return { x: Number(value?.x) || 0, y: Number(value?.y) || 0, z: Number(value?.z) || 0 };
}

function makeCamera(raw, aspect = 1) {
  let cam;
  if (raw.type === 'orthographic') {
    const height = Number(raw.orthoViewHeight) || 9.2;
    cam = new THREE.OrthographicCamera(-height * aspect / 2, height * aspect / 2, height / 2, -height / 2, Number(raw.near) || 0.1, Number(raw.far) || 200);
  } else {
    cam = new THREE.PerspectiveCamera(Number(raw.fov) || 42, aspect, Number(raw.near) || 0.1, Number(raw.far) || 200);
  }
  if (raw.uuid) cam.uuid = raw.uuid;
  const pos = vector(raw.position);
  cam.position.set(pos.x, pos.y, pos.z);
  cam.zoom = Number(raw.zoom) || 1;
  cam.name = raw.type === 'orthographic' ? '正交相机' : '透视相机';
  cam.userData.cameraType = raw.type;
  cam.userData.viewTarget = new THREE.Vector3();
  const target = vector(raw.target);
  cam.userData.viewTarget.set(target.x, target.y, target.z);
  cam.updateProjectionMatrix();
  return cam;
}

const cameras = new Map();
(DATA.cameras || []).forEach((raw) => {
  const cam = makeCamera(raw);
  cameras.set(raw.type, cam);
  cameraTypeMap.set(raw.type, cam);
  if (raw.uuid) {
    objectMap.set(raw.uuid, cam);
    stateMap.set(raw.uuid, raw.states || {});
    if (raw.events) eventMap.set(raw.uuid, raw.events);
  }
  scene.add(cam);
});
camera = cameras.get(DATA.camera?.type) || cameras.values().next().value || makeCamera(DATA.camera || {});
if (!cameras.size) {
  cameras.set(camera.userData.cameraType || 'perspective', camera);
  scene.add(camera);
}
const initialTarget = camera.userData.viewTarget?.clone() || new THREE.Vector3(0, 1.2, 0);
controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.copy(initialTarget);
controls.update();

function resize() {
  const width = Math.max(1, app.clientWidth || innerWidth);
  const height = Math.max(1, app.clientHeight || innerHeight);
  renderer.setSize(width, height, false);
  const aspect = width / height;
  cameras.forEach((cam) => {
    if (cam.isPerspectiveCamera) cam.aspect = aspect;
    else {
      const viewHeight = Number(cam.userData.orthoViewHeight) || 9.2;
      cam.left = -viewHeight * aspect / 2;
      cam.right = viewHeight * aspect / 2;
      cam.top = viewHeight / 2;
      cam.bottom = -viewHeight / 2;
    }
    cam.updateProjectionMatrix();
  });
}
resize();
addEventListener('resize', resize);

const pmrem = new THREE.PMREMGenerator(renderer);
const environment = DATA.environment || {};
scene.backgroundIntensity = Number(environment.backgroundIntensity) || 1;
scene.environmentIntensity = Number(environment.environmentIntensity) || 1;
scene.backgroundBlurriness = Number(environment.backgroundBlurriness) || 0;
scene.fog = environment.fogEnabled ? new THREE.Fog(environment.fogColor || '#101615', Number(environment.fogNear) || 32, Number(environment.fogFar) || 82) : null;

function gradientTexture(info) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const context = canvas.getContext('2d');
  let gradient;
  if (info.gradientType === 'radial') {
    gradient = context.createRadialGradient(512, 450, 32, 512, 512, 736);
  } else {
    const rad = THREE.MathUtils.degToRad(Number(info.gradientAngle) || 135);
    const length = Math.abs(1024 * Math.cos(rad)) + Math.abs(1024 * Math.sin(rad));
    gradient = context.createLinearGradient(
      512 - Math.cos(rad) * length / 2,
      512 - Math.sin(rad) * length / 2,
      512 + Math.cos(rad) * length / 2,
      512 + Math.sin(rad) * length / 2
    );
  }
  gradient.addColorStop(0, info.gradientStart || '#263a42');
  gradient.addColorStop(1, info.gradientEnd || '#0b1114');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 1024, 1024);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

async function applyEnvironment() {
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.background = environment.backgroundMode === 'gradient'
    ? gradientTexture(environment)
    : new THREE.Color(environment.backgroundColor || '#101615');
  if (environment.backgroundMode === 'hdr' && environment.hdrFile) {
    try {
      const type = environment.hdrExt || environment.hdrFile.split('.').pop();
      const loader = type.toLowerCase() === 'exr' ? new EXRLoader() : new RGBELoader();
      const texture = await loader.loadAsync('assets/' + environment.hdrFile);
      texture.mapping = THREE.EquirectangularReflectionMapping;
      scene.background = texture;
      scene.environment = pmrem.fromEquirectangular(texture).texture;
    } catch (error) {
      console.warn('环境贴图加载失败', error);
    }
  }
}

const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 64), new THREE.ShadowMaterial({ opacity: 0.35 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const gltfLoader = new GLTFLoader();
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('vendor/three/examples/jsm/libs/draco/');
gltfLoader.setDRACOLoader(dracoLoader);
const fbxLoader = new FBXLoader();

function baseMaterial(raw) {
  const material = new THREE.MeshPhysicalMaterial();
  applyMaterial(material, raw);
  return material;
}

async function loadTexture(fileName, color) {
  const texture = await textureLoader.loadAsync('assets/' + fileName);
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

const MATERIAL_MAP_SLOTS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'displacementMap',
  'aoMap', 'lightMap', 'alphaMap', 'clearcoatMap', 'clearcoatRoughnessMap',
  'clearcoatNormalMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap',
  'thicknessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'specularColorMap',
  'specularIntensityMap', 'anisotropyMap',
];

function serializedMaterials(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  if (value.uuid || value.type || value.color != null) return [value];
  return Object.values(value).filter(Boolean);
}

function applyVector2(target, value) {
  if (!target || value == null) return;
  if (Array.isArray(value)) target.fromArray(value);
  else if (typeof value === 'object') target.set(Number(value.x) || 0, Number(value.y) || 0);
  else target.set(Number(value) || 0, Number(value) || 0);
}

function applyTextureSettings(texture, map) {
  if (!texture) return;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  if (Array.isArray(map.repeat)) texture.repeat.fromArray(map.repeat);
  if (Array.isArray(map.offset)) texture.offset.fromArray(map.offset);
  texture.rotation = Number(map.rotation) || 0;
  if (map.channel != null) texture.channel = Number(map.channel) || 0;
  texture.needsUpdate = true;
}

async function applyMaterial(material, raw) {
  if (!material || !raw) return;
  material.name = raw.name ?? material.name;
  if (material.color && raw.color != null) material.color.setHex(raw.color);
  if ('metalness' in material && raw.metalness != null) material.metalness = raw.metalness;
  if ('roughness' in material && raw.roughness != null) material.roughness = raw.roughness;
  if ('transmission' in material && raw.transmission != null) material.transmission = raw.transmission;
  if ('thickness' in material && raw.thickness != null) material.thickness = raw.thickness;
  if ('clearcoat' in material && raw.clearcoat != null) material.clearcoat = raw.clearcoat;
  if ('sheen' in material && raw.sheen != null) material.sheen = raw.sheen;
  if ('iridescence' in material && raw.iridescence != null) material.iridescence = raw.iridescence;
  if ('anisotropy' in material && raw.anisotropy != null) material.anisotropy = raw.anisotropy;
  if ('bumpScale' in material && raw.bumpScale != null) material.bumpScale = raw.bumpScale;
  if ('displacementScale' in material && raw.displacementScale != null) material.displacementScale = raw.displacementScale;
  if ('displacementBias' in material && raw.displacementBias != null) material.displacementBias = raw.displacementBias;
  if ('aoMapIntensity' in material && raw.aoMapIntensity != null) material.aoMapIntensity = raw.aoMapIntensity;
  if ('lightMapIntensity' in material && raw.lightMapIntensity != null) material.lightMapIntensity = raw.lightMapIntensity;
  if (material.normalScale && raw.normalScale != null) applyVector2(material.normalScale, raw.normalScale);
  if (material.clearcoatNormalScale && raw.clearcoatNormalScale != null) {
    applyVector2(material.clearcoatNormalScale, raw.clearcoatNormalScale);
  }
  if (raw.side != null) material.side = raw.side;
  if (raw.opacity != null) material.opacity = raw.opacity;
  if (raw.transparent != null) material.transparent = raw.transparent;
  if (material.wireframe !== undefined && raw.wireframe != null) material.wireframe = raw.wireframe;

  const maps = raw.maps && typeof raw.maps === 'object' ? raw.maps : {};
  const mapKeys = new Set([...MATERIAL_MAP_SLOTS, ...Object.keys(maps)]);
  for (const key of mapKeys) {
    const map = maps[key];
    if (!map) {
      if (material[key]) material[key] = null;
      continue;
    }
    let texture = material[key];
    if (map.fileName) {
      texture = await loadTexture(map.fileName, map.colorSpace === 'srgb');
    }
    if (!texture) continue;
    applyTextureSettings(texture, map);
    material[key] = texture;
  }
  material.needsUpdate = true;
}

function geometryFor(node) {
  const p = node.geometryParams || [];
  if (node.geometryType === 'box') return new THREE.BoxGeometry(...p);
  if (node.geometryType === 'plane') return new THREE.PlaneGeometry(...p);
  if (node.geometryType === 'cylinder') return new THREE.CylinderGeometry(...p);
  if (node.geometryType === 'torus') return new THREE.TorusGeometry(...p);
  return new THREE.BoxGeometry(1, 1, 1);
}

async function addPrimitive(node) {
  const material = baseMaterial(node.material || {});
  await applyMaterial(material, node.material);
  const mesh = new THREE.Mesh(geometryFor(node), material);
  mesh.uuid = node.uuid;
  mesh.name = node.name || '几何体';
  mesh.position.set(node.position.x, node.position.y, node.position.z);
  mesh.quaternion.set(node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w);
  mesh.scale.set(node.scale.x, node.scale.y, node.scale.z);
  mesh.visible = node.visible !== false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  registerObject(node.uuid, mesh, node.states, node.events);
}

function addLight(node) {
  let light;
  if (node.lightType === 'ambient') {
    light = new THREE.AmbientLight(node.color, node.intensity);
  } else if (node.lightType === 'hemisphere') {
    light = new THREE.HemisphereLight(node.color, node.groundColor, node.intensity);
  } else if (node.lightType === 'directional') {
    light = new THREE.DirectionalLight(node.color, node.intensity);
    light.castShadow = !!node.castShadow;
    if (node.shadow) {
      light.shadow.mapSize.set(node.shadow.mapSize?.[0] || 2048, node.shadow.mapSize?.[1] || 2048);
      light.shadow.camera.left = node.shadow.left;
      light.shadow.camera.right = node.shadow.right;
      light.shadow.camera.top = node.shadow.top;
      light.shadow.camera.bottom = node.shadow.bottom;
      light.shadow.camera.updateProjectionMatrix();
    }
  } else if (node.lightType === 'spot') {
    light = new THREE.SpotLight(node.color, node.intensity, node.distance, node.angle, node.penumbra, node.decay);
    light.castShadow = !!node.castShadow;
  } else {
    light = new THREE.PointLight(node.color, node.intensity, node.distance, node.decay);
    light.castShadow = !!node.castShadow;
  }
  light.uuid = node.uuid;
  light.name = node.name || '灯光';
  light.position.set(node.position.x, node.position.y, node.position.z);
  light.quaternion.set(node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w);
  if (light.isSpotLight) {
    if (node.spotTarget) {
      const localTarget = vector(node.spotTarget);
      light.target.position.set(localTarget.x, localTarget.y, localTarget.z);
    } else {
      const localTarget = new THREE.Vector3(-node.position.x, -node.position.y, -node.position.z);
      if (localTarget.lengthSq() < 0.000001) localTarget.set(0, 0, -1);
      localTarget.applyQuaternion(light.quaternion.clone().invert());
      light.target.position.copy(localTarget);
    }
    light.add(light.target);
  }
  light.visible = node.visible !== false;
  scene.add(light);
  registerObject(node.uuid, light, node.states, node.events);
}

function objectAtPath(root, path) {
  let current = root;
  for (const index of path || []) current = current?.children?.[index] || null;
  return current;
}

async function applyOverride(override, object) {
  if (!override || !object) return;
  object.uuid = override.uuid;
  object.name = override.name || object.name;
  object.position.set(override.position.x, override.position.y, override.position.z);
  object.quaternion.set(override.quaternion.x, override.quaternion.y, override.quaternion.z, override.quaternion.w);
  object.scale.set(override.scale.x, override.scale.y, override.scale.z);
  object.visible = override.visible !== false;
  if (object.isMesh) {
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const rawMaterials = serializedMaterials(override.materials);
    const primary = override.material && typeof override.material === 'object'
      ? override.material
      : rawMaterials[0];
    if (primary || rawMaterials.length) {
      await Promise.all(materials.map((material, index) => {
        if (!material) return undefined;
        const byUuid = rawMaterials.find((raw) => raw?.uuid === material.uuid);
        const raw = byUuid || rawMaterials[index] || primary;
        return applyMaterial(material, raw);
      }));
    }
  }
  registerObject(override.uuid, object, override.states, override.events);
}

async function addModel(node) {
  const source = node.source || {};
  const url = 'assets/' + source.fileName;
  let root;
  let animations = [];
  if (source.type === 'fbx') {
    root = await fbxLoader.loadAsync(url);
    animations = root.animations || [];
  } else {
    const gltf = await gltfLoader.loadAsync(url);
    root = gltf.scene;
    animations = gltf.animations || [];
  }
  root.uuid = node.uuid;
  root.name = node.name || source.name || '模型';
  root.userData = { ...(node.userData || {}) };
  const rootPosition = vector(node.position);
  root.position.set(rootPosition.x, rootPosition.y, rootPosition.z);
  const rotation = node.quaternion || {};
  root.quaternion.set(
    Number(rotation.x) || 0,
    Number(rotation.y) || 0,
    Number(rotation.z) || 0,
    rotation.w == null ? 1 : Number(rotation.w)
  );
  const rootScale = node.scale || {};
  root.scale.set(
    rootScale.x == null ? 1 : Number(rootScale.x),
    rootScale.y == null ? 1 : Number(rootScale.y),
    rootScale.z == null ? 1 : Number(rootScale.z)
  );
  root.visible = node.visible !== false;
  root.traverse((object) => {
    if (!object.isMesh) return;
    object.castShadow = true;
    object.receiveShadow = true;
  });
  scene.add(root);
  registerObject(node.uuid, root, node.states, node.events);
  for (const override of node.overrides || []) {
    const object = objectAtPath(root, override.path);
    await applyOverride(override, object);
  }
  if (animations.length) {
    animationAssets.set(root.uuid, {
      clips: animations,
      mixer: new THREE.AnimationMixer(root),
      actions: new Map(),
      currentClip: '',
    });
  }
  if (node.currentState && node.states?.[node.currentState]) {
    applyState(root, node.currentState, 0, 'linear');
  }
}

function registerObject(uuid, object, states, events) {
  if (!uuid || !object) return;
  objectMap.set(uuid, object);
  stateMap.set(uuid, states || {});
  if (events) eventMap.set(uuid, events);
}

async function loadScene() {
  await applyEnvironment();
  for (const node of DATA.nodes || []) {
    if (node.kind === 'primitive') await addPrimitive(node);
    else if (node.kind === 'light') addLight(node);
    else if (node.kind === 'model') await addModel(node);
  }
  document.body.classList.add('is-ready');
  window.__THREETOOL_READY__ = true;
  window.__THREETOOL__ = { scene, camera, controls, renderer, objectMap, stateMap, eventMap, setActiveCamera, sceneId: DATA.sceneId || '' };
  if (loading) {
    loading.classList.add('is-hidden');
    setTimeout(() => loading.remove(), 400);
  }
}

function reportLoadError(error) {
  console.error('场景载入失败', error);
  if (!loading) return;
  loading.classList.remove('is-hidden');
  loading.textContent = '场景载入失败，请检查资源文件';
}

function findObject(uuid) {
  return uuid ? objectMap.get(uuid) || scene.getObjectByProperty('uuid', uuid) || null : null;
}

function getCamera(type) {
  return cameraTypeMap.get(type) || null;
}

function setActiveCamera(next) {
  if (!next || next === camera) return;
  const previous = camera;
  previous.userData.viewTarget = previous.userData.viewTarget || controls.target.clone();
  camera = next;
  controls.object = camera;
  controls.target.copy(camera.userData.viewTarget || new THREE.Vector3());
  controls.update();
  resize();
}

function captureState(object) {
  const snapshot = {
    pos: vector(object.position),
    rot: { x: object.rotation.x, y: object.rotation.y, z: object.rotation.z },
    sca: vector(object.scale),
  };
  if (object.isMesh && object.material) {
    const material = Array.isArray(object.material) ? object.material[0] : object.material;
    snapshot.mat = {};
    if (material.color) snapshot.mat.color = material.color.getHex();
    if ('metalness' in material) snapshot.mat.metalness = material.metalness;
    if ('roughness' in material) snapshot.mat.roughness = material.roughness;
  }
  if (object.isCamera) {
    snapshot.cam = {
      target: vector(object.userData.viewTarget || controls.target),
      near: object.near,
      far: object.far,
      zoom: object.zoom,
    };
    if (object.isPerspectiveCamera) snapshot.cam.fov = object.fov;
    if (object.isOrthographicCamera) snapshot.cam.orthoViewHeight = object.userData.orthoViewHeight;
  }
  return snapshot;
}

function ease(mode, t) {
  const x = Math.min(1, Math.max(0, t));
  if (mode === 'easeInCubic') return x * x * x;
  if (mode === 'easeOutCubic') return 1 - Math.pow(1 - x, 3);
  if (mode === 'easeInOutCubic') return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  if (mode === 'backOut') {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }
  if (mode === 'elasticOut') {
    if (x === 0 || x === 1) return x;
    const c4 = (2 * Math.PI) / 3;
    return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
  }
  return x;
}

function applySnapshot(object, snapshot, duration = 0, easing = 'linear', stateName = '') {
  if (!object || !snapshot) return Promise.resolve();
  const previous = tweens.get(object.uuid);
  if (previous) previous.cancelled = true;
  if (duration <= 0) {
    writeSnapshot(object, snapshot, snapshot, 1);
    completeState(object, stateName);
    return Promise.resolve();
  }
  const from = captureState(object);
  const token = { cancelled: false };
  tweens.set(object.uuid, token);
  const start = performance.now();
  return new Promise((resolve) => {
    const tick = () => {
      if (token.cancelled) return resolve();
      const t = Math.min(1, (performance.now() - start) / duration);
      writeSnapshot(object, from, snapshot, ease(easing, t));
      if (t < 1) requestAnimationFrame(tick);
      else {
        if (tweens.get(object.uuid) === token) tweens.delete(object.uuid);
        completeState(object, stateName);
        resolve();
      }
    };
    tick();
  });
}

function writeSnapshot(object, from, target, progress) {
  object.position.set(
    from.pos.x + (target.pos.x - from.pos.x) * progress,
    from.pos.y + (target.pos.y - from.pos.y) * progress,
    from.pos.z + (target.pos.z - from.pos.z) * progress
  );
  object.rotation.set(
    from.rot.x + (target.rot.x - from.rot.x) * progress,
    from.rot.y + (target.rot.y - from.rot.y) * progress,
    from.rot.z + (target.rot.z - from.rot.z) * progress
  );
  object.scale.set(
    from.sca.x + (target.sca.x - from.sca.x) * progress,
    from.sca.y + (target.sca.y - from.sca.y) * progress,
    from.sca.z + (target.sca.z - from.sca.z) * progress
  );
  if (object.isMesh && target.mat && from.mat) {
    const material = Array.isArray(object.material) ? object.material[0] : object.material;
    if (!material) return;
    const p = Math.min(1, Math.max(0, progress));
    if (target.mat.color != null && from.mat.color != null && material.color) material.color.setHex(from.mat.color + (target.mat.color - from.mat.color) * p);
    if (target.mat.metalness != null && 'metalness' in material) material.metalness = from.mat.metalness + (target.mat.metalness - from.mat.metalness) * p;
    if (target.mat.roughness != null && 'roughness' in material) material.roughness = from.mat.roughness + (target.mat.roughness - from.mat.roughness) * p;
  }
  if (object.isCamera && target.cam && from.cam) {
    const p = Math.min(1, Math.max(0, progress));
    object.userData.viewTarget = new THREE.Vector3(
      from.cam.target.x + (target.cam.target.x - from.cam.target.x) * p,
      from.cam.target.y + (target.cam.target.y - from.cam.target.y) * p,
      from.cam.target.z + (target.cam.target.z - from.cam.target.z) * p
    );
    if (object.isPerspectiveCamera && target.cam.fov != null) object.fov = from.cam.fov + (target.cam.fov - from.cam.fov) * p;
    if (target.cam.near != null) object.near = from.cam.near + (target.cam.near - from.cam.near) * p;
    if (target.cam.far != null) object.far = from.cam.far + (target.cam.far - from.cam.far) * p;
    if (target.cam.zoom != null) object.zoom = from.cam.zoom + (target.cam.zoom - from.cam.zoom) * p;
    if (object.isOrthographicCamera && target.cam.orthoViewHeight != null) {
      const fh = Number(from.cam.orthoViewHeight) || object.userData.orthoViewHeight || 9.2;
      object.userData.orthoViewHeight = fh + ((Number(target.cam.orthoViewHeight) || fh) - fh) * p;
    }
    if (p >= 1 && object.isOrthographicCamera) resize();
    else object.updateProjectionMatrix();
    if (object === camera) {
      controls.target.copy(object.userData.viewTarget);
      controls.update();
    }
  }
}

function completeState(object, stateName) {
  if (!stateName) return;
  const events = eventMap.get(object.uuid);
  const config = events?.stateChange;
  if (!config?.action) return;
  if (config.config?.state && config.config.state !== stateName) return;
  dispatch(object, 'stateChange', null);
}

function applyState(object, name, duration = 0, easing = 'linear') {
  const snapshot = stateMap.get(object.uuid)?.[name];
  if (!snapshot) return Promise.resolve();
  return applySnapshot(object, snapshot, duration, easing, name);
}

function parseValue(raw) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null' || raw === '') return null;
  const number = Number(raw);
  return Number.isNaN(number) ? raw : number;
}

function getAnimationOwner(object) {
  for (let node = object; node && node !== scene; node = node.parent) {
    if (animationAssets.has(node.uuid)) return node;
  }
  return null;
}

function playAnimation(owner, params) {
  const asset = animationAssets.get(owner.uuid);
  if (!asset?.clips?.length) return;
  const clip = asset.clips.find((item) => item.name === params?.clip) || asset.clips[0];
  let action = asset.actions.get(clip.name);
  if (!action) {
    action = asset.mixer.clipAction(clip);
    asset.actions.set(clip.name, action);
  }
  asset.actions.forEach((item) => {
    if (item !== action) item.stop();
  });
  action.stop();
  action.reset();
  const once = params?.loopMode === 'once';
  action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
  action.clampWhenFinished = once;
  action.timeScale = Math.max(0.05, Number(params?.speed) || 1);
  action.setEffectiveWeight(1);
  action.play();
  asset.currentClip = clip.name;
}

function stopAnimation(owner, params) {
  const asset = animationAssets.get(owner.uuid);
  if (!asset) return;
  const fade = Math.max(0, Number(params?.fade) || 0) / 1000;
  asset.actions.forEach((action) => {
    if (params?.clip && action.getClip().name !== params.clip) return;
    if (fade > 0) action.fadeOut(fade);
    else action.stop();
  });
  setTimeout(() => {
    asset.actions.forEach((action) => {
      if (!params?.clip || action.getClip().name === params.clip) action.stop();
    });
  }, fade * 1000);
}

function applyCameraState(type, stateName, duration = 0, easing = 'linear') {
  const targetCamera = getCamera(type);
  if (!targetCamera || !stateName) return;
  if (targetCamera !== camera) setActiveCamera(targetCamera);
  return applyState(targetCamera, stateName, duration, easing);
}

function runReset() {
  for (const [uuid, states] of stateMap) {
    const object = findObject(uuid);
    if (!object) continue;
    const firstName = Object.keys(states || {})[0];
    if (firstName) applyState(object, firstName, 0, 'linear');
  }
}

function createRunner(object, trigger) {
  const key = object.uuid + ':' + trigger;
  const old = runners.get(key);
  if (old) {
    old.cancelled = true;
    old.timers.forEach((timer) => clearTimeout(timer));
  }
  const runner = { cancelled: false, timers: [] };
  runners.set(key, runner);
  return runner;
}

function wait(runner, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      runner.timers = runner.timers.filter((item) => item !== timer);
      resolve();
    }, Math.max(0, ms));
    runner.timers.push(timer);
  });
}

async function playGotoState(object, action, runner) {
  const params = action.params || {};
  const loop = action.loop || {};
  const duration = Number(params.duration) || 0;
  const easing = params.easing || 'linear';
  const origin = loop.enabled ? captureState(object) : null;
  let round = 0;
  while (!runner.cancelled) {
    await applyState(object, params.state, duration, easing);
    if (runner.cancelled) return;
    round++;
    if (!loop.enabled) return;
    if (Number(loop.count) > 0 && round >= Number(loop.count)) return;
    await wait(runner, Number(loop.interval) || 0);
    if (runner.cancelled) return;
    await applySnapshot(object, origin, duration, easing);
    if (runner.cancelled) return;
    await wait(runner, Number(loop.interval) || 0);
  }
}

async function playSequence(object, action, runner) {
  const steps = action.params?.steps || [];
  if (!steps.length) return;
  const loopCount = Number(action.params?.loopCount) || 0;
  let round = 0;
  while (!runner.cancelled) {
    round++;
    for (const step of steps) {
      await wait(runner, Number(step.delay) || 0);
      if (runner.cancelled) return;
      await applyState(object, step.state, Number(step.duration) || 0, step.easing || 'linear');
      if (runner.cancelled) return;
    }
    if (loopCount > 0 && round >= loopCount) return;
  }
}

async function dispatchAction(object, action, runner) {
  if (!action || runner.cancelled) return;
  switch (action.type) {
    case 'gotoState': return playGotoState(object, action, runner);
    case 'sequence': return playSequence(object, action, runner);
    case 'playAnimation': {
      const owner = getAnimationOwner(object);
      if (owner) playAnimation(owner, action.params || {});
      return;
    }
    case 'stopAnimation': {
      const owner = getAnimationOwner(object);
      if (owner) stopAnimation(owner, action.params || {});
      return;
    }
    case 'switchCamera': setActiveCamera(getCamera(action.params?.cameraType)); return;
    case 'applyCameraState': return applyCameraState(action.params?.cameraType, action.params?.state, Number(action.params?.duration) || 0, action.params?.easing || 'linear');
    case 'openLink': if (action.params?.url) window.open(action.params.url, action.params.target || '_blank'); return;
    case 'resetScene': runReset(); return;
    case 'setVariable': if (action.params?.name) variables.set(action.params.name, parseValue(action.params.value)); return;
    case 'conditional': {
      const value = variables.get(action.params?.variable);
      const compare = parseValue(action.params?.compareValue);
      const op = action.params?.op || '==';
      let pass = false;
      if (op === '==') pass = value == compare;
      else if (op === '!=') pass = value != compare;
      else if (op === '>') pass = Number(value) > Number(compare);
      else if (op === '<') pass = Number(value) < Number(compare);
      else if (op === '>=') pass = Number(value) >= Number(compare);
      else if (op === '<=') pass = Number(value) <= Number(compare);
      else if (op === 'truthy') pass = !!value;
      else if (op === 'falsy') pass = !value;
      return dispatchAction(object, pass ? action.params?.thenAction : action.params?.elseAction, runner);
    }
    case 'showTooltip': showHint(action.params?.text); return;
    case 'consoleLog': console.log('[ThreeTool]', action.params?.message || object.name); return;
  }
}

function runAction(object, action, trigger, event) {
  if (!action) return;
  const runner = createRunner(object, trigger);
  (async () => {
    try {
      const delay = Number(action.delay) || 0;
      if (delay > 0) {
        await wait(runner, delay);
        if (runner.cancelled) return;
      }
      await dispatchAction(object, action, runner, event);
    } finally {
      if (runners.get(object.uuid + ':' + trigger) === runner) runners.delete(object.uuid + ':' + trigger);
    }
  })();
}

function dispatch(object, trigger, event) {
  if (!object) return;
  const config = eventMap.get(object.uuid)?.[trigger];
  if (!config?.action) return;
  if ((trigger === 'keyDown' || trigger === 'keyUp') && config.config?.key && event?.code !== config.config.key) return;
  runAction(object, config.action, trigger, event);
}

function findTriggerOwner(object, trigger) {
  for (let node = object; node && node !== scene; node = node.parent) {
    if (eventMap.get(node.uuid)?.[trigger]) return node;
  }
  return null;
}

function dispatchAll(trigger, event) {
  for (const uuid of eventMap.keys()) {
    const object = findObject(uuid);
    if (object) dispatch(object, trigger, event);
  }
}

function showHint(text) {
  const element = document.getElementById('hint');
  if (!element || !text) return;
  element.textContent = text;
  element.classList.add('is-visible');
  clearTimeout(showHint.timer);
  showHint.timer = setTimeout(() => element.classList.remove('is-visible'), 2600);
}

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
function hitAt(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObjects(scene.children.filter((object) => object !== ground && object.visible), true)[0]?.object || null;
}

renderer.domElement.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const hit = hitAt(event);
  if (hit) dispatch(findTriggerOwner(hit, 'pointerDown') || hit, 'pointerDown', event);
});
renderer.domElement.addEventListener('pointerup', (event) => {
  if (event.button !== 0) return;
  const hit = hitAt(event);
  if (hit) dispatch(findTriggerOwner(hit, 'pointerUp') || hit, 'pointerUp', event);
});
renderer.domElement.addEventListener('click', (event) => {
  const hit = hitAt(event);
  if (!hit) return;
  const owner = findTriggerOwner(hit, 'click') || hit;
  clearTimeout(clickTimer);
  clickTimer = setTimeout(() => dispatch(owner, 'click', event), 230);
});
renderer.domElement.addEventListener('dblclick', (event) => {
  const hit = hitAt(event);
  if (!hit) return;
  clearTimeout(clickTimer);
  dispatch(findTriggerOwner(hit, 'dblclick') || hit, 'dblclick', event);
});
renderer.domElement.addEventListener('pointermove', (event) => {
  const hit = hitAt(event);
  const owner = hit ? findTriggerOwner(hit, 'hover') : null;
  if (lastHover && lastHover !== owner) dispatch(lastHover, 'hoverOut', event);
  if (owner && owner !== lastHover) dispatch(owner, 'hover', event);
  lastHover = owner;
});
renderer.domElement.addEventListener('wheel', (event) => {
  if (event.ctrlKey || event.metaKey) return;
  dispatchAll(event.deltaY < 0 ? 'scrollUp' : 'scrollDown', event);
}, { passive: true });
addEventListener('keydown', (event) => {
  if (!event.repeat) dispatchAll('keyDown', event);
});
addEventListener('keyup', (event) => dispatchAll('keyUp', event));

function pollTriggers() {
  for (const [uuid, events] of eventMap) {
    const object = findObject(uuid);
    if (!object) continue;
    if (events.distance?.action) {
      const params = events.distance.action.params || {};
      const distance = camera.position.distanceTo(object.getWorldPosition(new THREE.Vector3()));
      const inside = (params.op || '<') === '<' ? distance < Number(params.distance) : distance > Number(params.distance);
      const previous = distanceStates.get(uuid);
      if (previous !== inside) {
        distanceStates.set(uuid, inside);
        if (inside) dispatch(object, 'distance', null);
      }
    }
    if (events.collision?.action) {
      const params = events.collision.action.params || {};
      const target = findObject(params.target);
      if (!target) continue;
      const colliding = new THREE.Box3().setFromObject(object).intersectsBox(new THREE.Box3().setFromObject(target));
      const key = uuid + ':' + params.target;
      if (collisionStates.get(key) !== colliding) {
        collisionStates.set(key, colliding);
        if (colliding) dispatch(object, 'collision', null);
      }
    }
  }
}

const clock = new THREE.Clock();
loadScene().catch(reportLoadError);
renderer.setAnimationLoop(() => {
  const delta = Math.min(clock.getDelta(), 0.1);
  animationAssets.forEach((asset) => asset.mixer.update(delta));
  pollTriggers();
  controls.update();
  renderer.render(scene, camera);
});
