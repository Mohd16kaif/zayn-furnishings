import { Component, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Float } from "@react-three/drei";
import * as THREE from "three";
import type { Hero3DProduct } from "../hero-3d-types";

type MountOptions = {
  root: HTMLElement;
  hero: HTMLElement;
  products: Hero3DProduct[];
  onReady?: () => void;
};

type LoadedPhoto = {
  texture: THREE.Texture;
  objectUrl: string;
  width: number;
  height: number;
};

type PanelRuntime = {
  index: number;
  product: Hero3DProduct;
  texture: THREE.Texture;
  aspect: number;
  base: THREE.Vector3;
  offset: THREE.Vector2;
  velocity: THREE.Vector2;
  width: number;
  height: number;
  depth: number;
  tilt: number;
  rotationY: number;
  hoverLift: number;
  group: THREE.Group | null;
  mesh: THREE.Mesh | null;
  frameMesh: THREE.Mesh | null;
  shadowMesh: THREE.Mesh | null;
  screenX: number;
  screenY: number;
  screenHeight: number;
};

type DragState = {
  pointerId: number;
  slug: string;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  distance: number;
  startOffsetX: number;
  startOffsetY: number;
  moved: boolean;
};

type Runtime = {
  root: HTMLElement;
  hero: HTMLElement;
  stage: HTMLElement;
  products: Hero3DProduct[];
  panels: PanelRuntime[];
  camera: THREE.PerspectiveCamera | null;
  gl: THREE.WebGLRenderer | null;
  scene: THREE.Scene | null;
  invalidate: (() => void) | null;
  active: boolean;
  inView: boolean;
  fatal: boolean;
  ready: boolean;
  contextLost: boolean;
  hoveredSlug: string | null;
  draggingSlug: string | null;
  drag: DragState | null;
  pointerTarget: THREE.Vector2;
  pointerSmooth: THREE.Vector2;
  raycaster: THREE.Raycaster;
  worldPerPx: number;
  halfHeight: number;
  frameCount: number;
  shadowTexture: THREE.Texture | null;
  label: HTMLElement;
  onReady?: () => void;
  onFatal?: () => void;
};

const CAMERA_FOV = 38;
const CAMERA_Z = 7;
const MIN_PRODUCTS = 4;
const DRAG_THRESHOLD_PX = 6;

const DEPTHS = [0.95, 0.2, -0.65, 0.55, -1.0, 1.1, -0.3];
const SIZE_FACTORS = [1.22, 1.04, 0.92, 1.14, 0.88, 1.26, 1.0];
const TILTS = [-0.05, 0.045, 0.03, -0.035, 0.055, -0.04, 0.025];
const ROTATION_Y = [0.12, -0.16, 0.1, -0.12, 0.16, -0.08, 0.14];

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }

  return Boolean(
    target.closest(
      "a,button,input,select,textarea,label,[role='button'],.zf-hero__copy,.zf-hero__controls,.zf-scroll-cue,.zf-nav",
    ),
  );
}

function loadPhoto(product: Hero3DProduct): Promise<LoadedPhoto> {
  return fetch(product.imageUrl, {
    credentials: "same-origin",
    cache: "force-cache",
  }).then((response) => {
    if (!response.ok) {
      throw new Error(`image ${response.status}`);
    }
    return response.blob();
  }).then((blob) => new Promise<LoadedPhoto>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("empty image"));
        return;
      }
      const texture = new THREE.Texture(image);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
      resolve({
        texture,
        objectUrl,
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("image decode failed"));
    };
    image.src = objectUrl;
  }));
}

function disposeLoaded(loaded: LoadedPhoto[]): void {
  for (const photo of loaded) {
    try {
      photo.texture.dispose();
    } catch {}
    try {
      URL.revokeObjectURL(photo.objectUrl);
    } catch {}
  }
}

function createShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 8, 64, 64, 64);
    gradient.addColorStop(0, "rgba(0, 0, 0, 0.55)");
    gradient.addColorStop(0.55, "rgba(0, 0, 0, 0.25)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function sumRectOverlap(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
): boolean {
  return (
    a.left < b.right &&
    a.right > b.left &&
    a.top < b.bottom &&
    a.bottom > b.top
  );
}

function computeLayout(runtime: Runtime): void {
  const rect = runtime.hero.getBoundingClientRect();
  const heroW = Math.max(1, rect.width);
  const heroH = Math.max(1, rect.height);
  const aspect = heroW / heroH;
  const halfHeight =
    Math.tan(((CAMERA_FOV * Math.PI) / 180) / 2) * CAMERA_Z;
  const halfWidth = halfHeight * aspect;
  runtime.halfHeight = halfHeight;
  runtime.worldPerPx = (2 * halfHeight) / heroH;

  const copyEl = runtime.hero.querySelector(".zf-hero__copy");
  const copyRect = copyEl ? copyEl.getBoundingClientRect() : null;
  const avoid = copyRect
    ? {
        left: copyRect.left - rect.left - 30,
        top: copyRect.top - rect.top - 30,
        right: copyRect.right - rect.left + 30,
        bottom: copyRect.bottom - rect.top + 30,
      }
    : null;

  const minCount = Math.min(runtime.panels.length, 7);
  const baseSize = Math.min(Math.max(heroH * 0.16, 102), 170);
  const navSurface = document.querySelector(".zf-nav__surface");
  const navBottom = navSurface
    ? navSurface.getBoundingClientRect().bottom - rect.top
    : 0;
  const topLimit = Math.min(
    Math.max(navBottom + 28, 120),
    heroH * 0.38,
  );
  const bottomLimit = heroH - Math.max(120, Math.min(156, heroH * 0.17));
  const edgeX = Math.max(34, Math.min(58, heroW * 0.04));
  const rows = [
    0.3, 0.36, 0.42, 0.48, 0.54, 0.6, 0.66, 0.72, 0.78, 0.84, 0.9, 0.24, 0.18,
    0.12, 0.96,
  ];
  const cols = [
    0.8, 0.66, 0.52, 0.38, 0.24, 0.1, 0.9, 0.74, 0.6, 0.46, 0.32, 0.18, 0.94,
    0.86, 0.7, 0.56, 0.42, 0.28, 0.14,
  ];
  const targets = runtime.panels.slice(0, minCount);
  let bestKeep: PanelRuntime[] = [];
  let bestSnapshot: Array<{
    panel: PanelRuntime;
    x: number;
    y: number;
    z: number;
    width: number;
    height: number;
  }> = [];

  for (let globalScale = 1; globalScale >= 0.45; globalScale -= 0.07) {
    const placed: Array<{
      left: number;
      top: number;
      right: number;
      bottom: number;
    }> = [];
    const keep: PanelRuntime[] = [];
    const scaledBase = baseSize * globalScale;

    const placePanel = (panel: PanelRuntime): boolean => {
      const factor = SIZE_FACTORS[panel.index % SIZE_FACTORS.length];
      const heightPx = scaledBase * factor;
      const widthPx = heightPx * panel.aspect;
      for (const fy of rows) {
        for (const fx of cols) {
          const cx = fx * heroW;
          const cy = fy * heroH;
          const panelRect = {
            left: cx - widthPx / 2,
            top: cy - heightPx / 2,
            right: cx + widthPx / 2,
            bottom: cy + heightPx / 2,
          };
          if (
            panelRect.left < edgeX ||
            panelRect.right > heroW - edgeX ||
            panelRect.top < topLimit ||
            panelRect.bottom > bottomLimit
          ) {
            continue;
          }
          if (avoid && sumRectOverlap(panelRect, avoid)) {
            continue;
          }
          if (
            placed.some((other) =>
              sumRectOverlap(panelRect, {
                left: other.left - 16,
                top: other.top - 16,
                right: other.right + 16,
                bottom: other.bottom + 16,
              }),
            )
          ) {
            continue;
          }
          placed.push(panelRect);
          const ndcX = (cx / heroW) * 2 - 1;
          const ndcY = -((cy / heroH) * 2 - 1);
          panel.base.set(ndcX * halfWidth, ndcY * halfHeight, panel.depth);
          panel.width = widthPx * runtime.worldPerPx;
          panel.height = heightPx * runtime.worldPerPx;
          return true;
        }
      }
      return false;
    };

    for (const panel of targets) {
      if (placePanel(panel)) {
        keep.push(panel);
      }
    }
    if (keep.length > bestKeep.length) {
      bestKeep = keep;
      bestSnapshot = keep.map((panel) => ({
        panel,
        x: panel.base.x,
        y: panel.base.y,
        z: panel.base.z,
        width: panel.width,
        height: panel.height,
      }));
    }
    if (keep.length === targets.length) {
      break;
    }
  }

  for (const snap of bestSnapshot) {
    snap.panel.base.set(snap.x, snap.y, snap.z);
    snap.panel.width = snap.width;
    snap.panel.height = snap.height;
    snap.panel.offset.set(0, 0);
    snap.panel.velocity.set(0, 0);
  }
  runtime.panels = bestKeep;
}

function updateCursor(runtime: Runtime): void {
  const canvas = runtime.gl?.domElement;
  if (!canvas) return;
  canvas.style.cursor = runtime.drag?.moved
    ? "grabbing"
    : runtime.draggingSlug
      ? "grabbing"
      : runtime.hoveredSlug
        ? "grab"
        : "";
}

function pickPanel(
  runtime: Runtime,
  clientX: number,
  clientY: number,
): PanelRuntime | null {
  if (!runtime.camera) return null;
  const meshes = runtime.panels
    .map((panel) => panel.mesh)
    .filter((mesh): mesh is THREE.Mesh => Boolean(mesh));
  if (meshes.length === 0) return null;
  const rect = runtime.hero.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const ndc = new THREE.Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -(((clientY - rect.top) / rect.height) * 2 - 1),
  );
  runtime.camera.updateMatrixWorld();
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
  }
  runtime.raycaster.setFromCamera(ndc, runtime.camera);
  const hits = runtime.raycaster.intersectObjects(meshes, false);
  if (hits.length === 0) return null;
  const slug = hits[0].object.userData?.slug;
  if (typeof slug !== "string") return null;
  return runtime.panels.find((panel) => panel.product.slug === slug) ?? null;
}

function setHovered(runtime: Runtime, slug: string | null): void {
  if (runtime.hoveredSlug === slug) return;
  runtime.hoveredSlug = slug;
  if (slug) {
    const panel = runtime.panels.find((p) => p.product.slug === slug);
    if (panel) {
      runtime.label.textContent = panel.product.name;
      runtime.label.dataset.visible = "1";
    }
  } else {
    runtime.label.dataset.visible = "0";
  }
  updateCursor(runtime);
  runtime.invalidate?.();
}

function attachStageEvents(runtime: Runtime): () => void {
  const stage = runtime.stage;

  const onPointerMove = (event: PointerEvent) => {
    const rect = runtime.hero.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      runtime.pointerTarget.set(
        Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1)),
        Math.max(-1, Math.min(1, -(((event.clientY - rect.top) / rect.height) * 2 - 1))),
      );
    }

    if (runtime.drag) {
      const drag = runtime.drag;
      if (event.pointerId !== drag.pointerId) return;
      const now = performance.now();
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      drag.distance = Math.hypot(dx, dy);
      if (drag.distance > DRAG_THRESHOLD_PX) {
        const panel = runtime.panels.find((p) => p.product.slug === drag.slug);
        if (panel) {
          if (!drag.moved) {
            drag.moved = true;
            runtime.draggingSlug = drag.slug;
            setHovered(runtime, drag.slug);
            updateCursor(runtime);
          }
          const nextX = Math.max(
            -1.5,
            Math.min(
              1.5,
              drag.startOffsetX + dx * runtime.worldPerPx,
            ),
          );
          const nextY = Math.max(
            -1.1,
            Math.min(
              1.1,
              drag.startOffsetY - dy * runtime.worldPerPx,
            ),
          );
          const dt = Math.max(8, now - drag.lastTime) / 1000;
          panel.velocity.set(
            Math.max(-18, Math.min(18, (nextX - panel.offset.x) / dt)),
            Math.max(-18, Math.min(18, (nextY - panel.offset.y) / dt)),
          );
          panel.offset.set(nextX, nextY);
          drag.lastTime = now;
          drag.lastX = event.clientX;
          drag.lastY = event.clientY;
          runtime.invalidate?.();
        }
      }
      return;
    }

    if (event.pointerType === "touch") return;
    if (isInteractiveTarget(event.target)) {
      setHovered(runtime, null);
      return;
    }
    const hit = pickPanel(runtime, event.clientX, event.clientY);
    setHovered(runtime, hit ? hit.product.slug : null);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || runtime.fatal) return;
    if (isInteractiveTarget(event.target)) return;
    const hit = pickPanel(runtime, event.clientX, event.clientY);
    if (!hit) return;
    event.preventDefault();
    runtime.drag = {
      pointerId: event.pointerId,
      slug: hit.product.slug,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      lastTime: performance.now(),
      distance: 0,
      startOffsetX: hit.offset.x,
      startOffsetY: hit.offset.y,
      moved: false,
    };
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {}
    setHovered(runtime, hit.product.slug);
    updateCursor(runtime);
    runtime.invalidate?.();
  };

  const finishDrag = (event: PointerEvent) => {
    const drag = runtime.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    runtime.drag = null;
    runtime.draggingSlug = null;
    try {
      stage.releasePointerCapture(drag.pointerId);
    } catch {}
    if (drag.distance <= DRAG_THRESHOLD_PX && !drag.moved) {
      window.location.assign(`/p/${drag.slug}`);
      return;
    }
    updateCursor(runtime);
    runtime.invalidate?.();
  };

  const onPointerUp = (event: PointerEvent) => {
    finishDrag(event);
  };

  const onPointerCancel = (event: PointerEvent) => {
    const drag = runtime.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    runtime.drag = null;
    runtime.draggingSlug = null;
    updateCursor(runtime);
    runtime.invalidate?.();
  };

  const onPointerLeave = () => {
    if (runtime.drag) return;
    runtime.pointerTarget.set(0, 0);
    setHovered(runtime, null);
  };

  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointerleave", onPointerLeave);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerCancel);

  return () => {
    stage.removeEventListener("pointermove", onPointerMove);
    stage.removeEventListener("pointerdown", onPointerDown);
    stage.removeEventListener("pointerleave", onPointerLeave);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
  };
}

function PanelMesh({
  panel,
  shadowTexture,
}: {
  panel: PanelRuntime;
  shadowTexture: THREE.Texture;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const photoRef = useRef<THREE.Mesh>(null);
  const frameRef = useRef<THREE.Mesh>(null);
  const shadowRef = useRef<THREE.Mesh>(null);

  useEffect(() => {
    panel.group = groupRef.current;
    panel.mesh = photoRef.current;
    panel.frameMesh = frameRef.current;
    panel.shadowMesh = shadowRef.current;
    if (photoRef.current) {
      photoRef.current.userData.slug = panel.product.slug;
    }
    return () => {
      if (panel.group === groupRef.current) panel.group = null;
      if (panel.mesh === photoRef.current) panel.mesh = null;
      if (panel.frameMesh === frameRef.current) panel.frameMesh = null;
      if (panel.shadowMesh === shadowRef.current) panel.shadowMesh = null;
    };
  }, [panel]);

  return (
    <group ref={groupRef} position={[panel.base.x, panel.base.y, panel.base.z]}>
      <Float
        speed={0.55}
        rotationIntensity={0.12}
        floatIntensity={0.16}
        floatingRange={[-0.05, 0.05]}
      >
        <group rotation={[0, panel.rotationY, panel.tilt]}>
          <mesh ref={shadowRef} position={[0, -0.02, -0.05]}>
            <planeGeometry args={[1, 1]} />
            <meshBasicMaterial
              map={shadowTexture}
              transparent
              opacity={0.34}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
          <mesh ref={frameRef} position={[0, 0, -0.02]}>
            <planeGeometry args={[1, 1]} />
            <meshBasicMaterial color="#f4eee4" toneMapped={false} />
          </mesh>
          <mesh ref={photoRef}>
            <planeGeometry args={[1, 1]} />
            <meshBasicMaterial map={panel.texture} toneMapped={false} />
          </mesh>
        </group>
      </Float>
    </group>
  );
}

function SceneDriver({ runtime }: { runtime: Runtime }) {
  const invalidate = useThree((state) => state.invalidate);
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);

  useEffect(() => {
    runtime.camera = camera as THREE.PerspectiveCamera;
    runtime.gl = gl;
    runtime.scene = scene;
    runtime.invalidate = () => invalidate();
    const canvas = gl.domElement;
    canvas.style.touchAction = "pan-y";
    const onContextLost = (event: Event) => {
      event.preventDefault();
      runtime.contextLost = true;
      runtime.onFatal?.();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    return () => {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      if (runtime.invalidate) runtime.invalidate = null;
      if (runtime.camera === camera) runtime.camera = null;
      if (runtime.gl === gl) runtime.gl = null;
      if (runtime.scene === scene) runtime.scene = null;
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = mesh.material as
          | THREE.Material
          | THREE.Material[]
          | undefined;
        if (Array.isArray(material)) {
          for (const item of material) item.dispose();
        } else if (material) {
          material.dispose();
        }
      });
    };
  }, [camera, gl, invalidate, runtime, scene]);

  useFrame((state, delta) => {
    if (!runtime.active) return;
    runtime.frameCount += 1;
    const dt = Math.min(Math.max(delta, 0.001), 0.05);

    if (!runtime.ready) {
      runtime.ready = true;
      runtime.onReady?.();
    }

    const smooth = 1 - Math.exp(-7 * dt);
    runtime.pointerSmooth.x +=
      (runtime.pointerTarget.x - runtime.pointerSmooth.x) * smooth;
    runtime.pointerSmooth.y +=
      (runtime.pointerTarget.y - runtime.pointerSmooth.y) * smooth;

    const cam = runtime.camera;
    if (cam) {
      cam.position.x = runtime.pointerSmooth.x * 0.24;
      cam.position.y = runtime.pointerSmooth.y * 0.15;
      cam.position.z = CAMERA_Z;
      cam.lookAt(0, 0, 0);
    }

    const heroRect = runtime.hero.getBoundingClientRect();
    const springK = 54;
    const damping = 9.5;
    const temp = new THREE.Vector3();

    for (const panel of runtime.panels) {
      const targetLift = runtime.hoveredSlug === panel.product.slug ? 1 : 0;
      panel.hoverLift += (targetLift - panel.hoverLift) * Math.min(1, dt * 12);

      const isDragging = runtime.drag?.slug === panel.product.slug && runtime.drag.moved;
      if (!isDragging) {
        panel.velocity.x +=
          (-springK * panel.offset.x - damping * panel.velocity.x) * dt;
        panel.velocity.y +=
          (-springK * panel.offset.y - damping * panel.velocity.y) * dt;
        panel.offset.x += panel.velocity.x * dt;
        panel.offset.y += panel.velocity.y * dt;
        if (
          Math.abs(panel.offset.x) < 0.0008 &&
          Math.abs(panel.velocity.x) < 0.004
        ) {
          panel.offset.x = 0;
          panel.velocity.x = 0;
        }
        if (
          Math.abs(panel.offset.y) < 0.0008 &&
          Math.abs(panel.velocity.y) < 0.004
        ) {
          panel.offset.y = 0;
          panel.velocity.y = 0;
        }
      }

      if (panel.group) {
        panel.group.position.set(
          panel.base.x + panel.offset.x,
          panel.base.y + panel.offset.y + panel.hoverLift * 0.11,
          panel.base.z + panel.hoverLift * 0.14,
        );
        const scale = 1 + panel.hoverLift * 0.038;
        panel.group.scale.setScalar(scale);
      }
      if (panel.mesh) {
        panel.mesh.scale.set(panel.width, panel.height, 1);
      }
      if (panel.frameMesh) {
        panel.frameMesh.scale.set(panel.width + 0.085, panel.height + 0.085, 1);
      }
      if (panel.shadowMesh) {
        panel.shadowMesh.scale.set(panel.width * 1.24, panel.height * 1.16, 1);
      }

      if (panel.mesh && runtime.camera && heroRect.width > 0) {
        panel.mesh.getWorldPosition(temp);
        temp.project(runtime.camera);
        panel.screenX = heroRect.left + (temp.x * 0.5 + 0.5) * heroRect.width;
        panel.screenY = heroRect.top + (-temp.y * 0.5 + 0.5) * heroRect.height;
        panel.screenHeight =
          (panel.height / (2 * runtime.halfHeight)) * heroRect.height;
      }
    }

    if (runtime.hoveredSlug) {
      const hovered = runtime.panels.find(
        (panel) => panel.product.slug === runtime.hoveredSlug,
      );
      if (hovered) {
        runtime.label.textContent = hovered.product.name;
        runtime.label.dataset.visible = "1";
        const localX = hovered.screenX - heroRect.left;
        const localY =
          hovered.screenY -
          heroRect.top -
          hovered.screenHeight * 0.5 -
          14;
        runtime.label.style.transform = `translate3d(${Math.round(localX)}px, ${Math.round(localY)}px, 0) translate(-50%, -100%)`;
      }
    }

    invalidate();
  });

  return null;
}

class SceneErrorBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function mountHero3D(options: MountOptions): (() => void) | null {
  const { root, hero, products } = options;
  if (products.length < MIN_PRODUCTS) return null;
  const stage = hero.parentElement;
  if (!stage) return null;

  const label = document.createElement("div");
  label.className = "zf-hero-3d__label";
  label.setAttribute("aria-hidden", "true");
  label.dataset.visible = "0";
  root.appendChild(label);

  const runtime: Runtime = {
    root,
    hero,
    stage,
    products,
    panels: [],
    camera: null,
    gl: null,
    scene: null,
    invalidate: null,
    active: !document.hidden,
    inView: true,
    fatal: false,
    ready: false,
    contextLost: false,
    hoveredSlug: null,
    draggingSlug: null,
    drag: null,
    pointerTarget: new THREE.Vector2(),
    pointerSmooth: new THREE.Vector2(),
    raycaster: new THREE.Raycaster(),
    worldPerPx: 0.005,
    halfHeight: 2.4,
    frameCount: 0,
    shadowTexture: null,
    label,
    onReady: options.onReady,
  };

  let disposed = false;
  let loadedPhotos: LoadedPhoto[] = [];
  let canvasHost: HTMLDivElement | null = null;
  let reactRoot: ReturnType<typeof createRoot> | null = null;
  let detachEvents: (() => void) | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let intersectionObserver: IntersectionObserver | null = null;
  const onResize = () => {
    if (disposed || runtime.panels.length === 0) return;
    computeLayout(runtime);
    runtime.invalidate?.();
  };
  const onVisibility = () => {
    const active = runtime.inView && !document.hidden && !runtime.fatal;
    if (runtime.active !== active) {
      runtime.active = active;
      if (active) runtime.invalidate?.();
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    runtime.active = false;
    runtime.fatal = true;
    runtime.onReady = undefined;
    detachEvents?.();
    detachEvents = null;
    window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", onVisibility);
    resizeObserver?.disconnect();
    resizeObserver = null;
    intersectionObserver?.disconnect();
    intersectionObserver = null;
    if (
      (window as unknown as { __hero3d?: unknown }).__hero3d
    ) {
      delete (window as unknown as { __hero3d?: unknown }).__hero3d;
    }
    try {
      reactRoot?.unmount();
    } catch {}
    reactRoot = null;
    try {
      runtime.gl?.dispose();
      runtime.gl?.forceContextLoss();
    } catch {}
    runtime.shadowTexture?.dispose();
    runtime.shadowTexture = null;
    disposeLoaded(loadedPhotos);
    loadedPhotos = [];
    canvasHost?.remove();
    canvasHost = null;
    label.remove();
    root.innerHTML = "";
    stage.removeAttribute("data-hero3d-ready");
    runtime.scene = null;
    runtime.camera = null;
    runtime.gl = null;
  };

  runtime.onFatal = dispose;

  const start = () => {
    if (disposed) return;
    const shadowTexture = createShadowTexture();
    runtime.shadowTexture = shadowTexture;
    runtime.panels = loadedPhotos.map((photo, index) => {
      const product = products[index];
      return {
        index,
        product,
        texture: photo.texture,
        aspect: photo.width / photo.height,
        base: new THREE.Vector3(),
        offset: new THREE.Vector2(),
        velocity: new THREE.Vector2(),
        width: 0.5,
        height: 0.5,
        depth: DEPTHS[index % DEPTHS.length],
        tilt: TILTS[index % TILTS.length],
        rotationY: ROTATION_Y[index % ROTATION_Y.length],
        hoverLift: 0,
        group: null,
        mesh: null,
        frameMesh: null,
        shadowMesh: null,
        screenX: 0,
        screenY: 0,
        screenHeight: 0,
      };
    });
    computeLayout(runtime);
    if (runtime.panels.length < MIN_PRODUCTS) {
      dispose();
      return;
    }

    detachEvents = attachStageEvents(runtime);

    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisibility);
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(hero);
    }
    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.target !== hero) continue;
            runtime.inView = entry.isIntersecting;
            onVisibility();
          }
        },
        { threshold: 0.02 },
      );
      intersectionObserver.observe(hero);
    }

    if (document.fonts?.ready) {
      document.fonts.ready
        .then(() => {
          if (!disposed) {
            computeLayout(runtime);
            runtime.invalidate?.();
          }
        })
        .catch(() => {});
    }

    canvasHost = document.createElement("div");
    canvasHost.className = "zf-hero-3d__canvas";
    root.appendChild(canvasHost);
    reactRoot = createRoot(canvasHost);

    const debug = {
      getState: () => ({
        ready: runtime.ready,
        frameCount: runtime.frameCount,
        active: runtime.active,
        inView: runtime.inView,
        contextLost: runtime.contextLost,
        hoveredSlug: runtime.hoveredSlug,
        draggingSlug: runtime.draggingSlug,
        pointerSmoothX: runtime.pointerSmooth.x,
        pointerSmoothY: runtime.pointerSmooth.y,
        pointerTargetX: runtime.pointerTarget.x,
        pointerTargetY: runtime.pointerTarget.y,
        cursor: runtime.gl?.domElement.style.cursor ?? "",
        labelVisible: runtime.label.dataset.visible === "1",
        labelText: runtime.label.textContent ?? "",
        panels: runtime.panels.map((panel) => ({
          slug: panel.product.slug,
          name: panel.product.name,
          screenX: panel.screenX,
          screenY: panel.screenY,
          screenHeight: panel.screenHeight,
          offsetX: panel.offset.x,
          offsetY: panel.offset.y,
          velocityX: panel.velocity.x,
          velocityY: panel.velocity.y,
        })),
      }),
    };
    (window as unknown as { __hero3d?: typeof debug }).__hero3d = debug;

    reactRoot.render(
      <SceneErrorBoundary onError={dispose}>
        <Canvas
          frameloop="demand"
          dpr={[1, 1.5]}
          camera={{ fov: CAMERA_FOV, position: [0, 0, CAMERA_Z], near: 0.1, far: 40 }}
          gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
          style={{ position: "absolute", inset: 0, pointerEvents: "auto" }}
        >
          <SceneDriver runtime={runtime} />
          {runtime.panels.map((panel) => (
            <PanelMesh
              key={panel.product.slug}
              panel={panel}
              shadowTexture={shadowTexture}
            />
          ))}
        </Canvas>
      </SceneErrorBoundary>,
    );
  };

  Promise.all(products.map((product) => loadPhoto(product)))
    .then((loaded) => {
      if (disposed) {
        disposeLoaded(loaded);
        return;
      }
      loadedPhotos = loaded;
      start();
    })
    .catch(() => {
      if (!disposed) dispose();
    });

  return dispose;
}
