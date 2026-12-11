import { createCamera } from "./camera.js";
import { createReferencePlanes } from "./referencePlanes.js";
import { createObjectRenderer } from "./laminaRenderer.js";
import { createProjectionOverlays } from "./projectionOverlays.js";

export function createScene(THREE, container) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#0d1420");

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(
    Math.max(1, container.clientWidth || 1),
    Math.max(1, container.clientHeight || 1)
  );
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0xb9d5ff, 0x172033, 1.9));

  const key = new THREE.DirectionalLight(0xffffff, 2.1);
  key.position.set(35, 65, 45);
  scene.add(key);

  const rig = createCamera(THREE, renderer, container);
  const planes = createReferencePlanes(THREE, scene);
  const object = createObjectRenderer(THREE, scene);
  const projectionOverlays = createProjectionOverlays(THREE, scene);

  // Three.js display axes: X = horizontal, Y = vertical, Z = depth.
  const axes = new THREE.AxesHelper(45);
  scene.add(axes);

  function resize() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;

    rig.resize(width, height);
    renderer.setSize(width, height);
  }

  function animate() {
    requestAnimationFrame(animate);
    if (!rig.isTransitioning()) rig.controls.update();
    renderer.render(scene, rig.camera);
  }

  animate();

  return {
    scene,
    renderer,
    get camera() { return rig.camera; },
    controls: rig.controls,
    resetCamera: () => rig.reset({ animate: true }),
    setCameraView: rig.setView,
    playCameraIntro: rig.playIntro,
    skipCameraIntro: rig.skipIntro,
    isCameraIntroActive: rig.isIntroActive,
    resize,
    planes,
    object,
    projectionOverlays,
    axes
  };
}
