import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const DEFAULT_TARGET = { x: 0, y: 10, z: 30 };
const DEFAULT_FRONT_OFFSET = { x: 0, y: 24.2, z: 123.2 };
const INTRO_CLOSE_OFFSET = { x: 0, y: 8, z: 34 };
const TRANSITION_DURATION = 800;
const RESET_TRANSITION_DURATION = 450;
const CAMERA_FOV = 42;

export function createCamera(THREE, renderer, container) {
  const width = Math.max(1, container.clientWidth || 1);
  const height = Math.max(1, container.clientHeight || 1);
  const aspect = width / height;

  const perspectiveCamera = new THREE.PerspectiveCamera(
    CAMERA_FOV, aspect, 0.1, 10000
  );
  const orthographicCamera = new THREE.OrthographicCamera(
    -50 * aspect, 50 * aspect, 50, -50, 0.1, 10000
  );
  let activeCamera = perspectiveCamera;

  const controls = new OrbitControls(activeCamera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.target.set(DEFAULT_TARGET.x, DEFAULT_TARGET.y, DEFAULT_TARGET.z);
  controls.minDistance = 8;
  controls.maxDistance = 2000;

  let introActive = false;
  let introFrame = null;
  let introCompletion = null;
  let dampingBeforeIntro = controls.enableDamping;
  let transitionActive = false;
  let transitionFrame = null;
  let dampingBeforeTransition = controls.enableDamping;

  function defaultTarget() {
    return new THREE.Vector3(DEFAULT_TARGET.x, DEFAULT_TARGET.y, DEFAULT_TARGET.z);
  }

  function defaultPosition() {
    return new THREE.Vector3(
      DEFAULT_TARGET.x + DEFAULT_FRONT_OFFSET.x,
      DEFAULT_TARGET.y + DEFAULT_FRONT_OFFSET.y,
      DEFAULT_TARGET.z + DEFAULT_FRONT_OFFSET.z
    );
  }

  function setActiveCamera(camera) {
    activeCamera = camera;
    controls.object = camera;
  }

  function applyDefaultView() {
    setActiveCamera(perspectiveCamera);
    controls.target.copy(defaultTarget());
    perspectiveCamera.up.set(0, 1, 0);
    perspectiveCamera.position.copy(defaultPosition());
    perspectiveCamera.lookAt(controls.target);
    perspectiveCamera.updateProjectionMatrix();
    controls.update();
  }

  function cancelTransition() {
    if (!transitionActive) return false;
    if (transitionFrame !== null) cancelAnimationFrame(transitionFrame);
    transitionFrame = null;
    transitionActive = false;
    controls.enableDamping = dampingBeforeTransition;
    return true;
  }

  function completeIntro() {
    if (!introActive) return false;
    if (introFrame !== null) cancelAnimationFrame(introFrame);
    introFrame = null;
    introActive = false;
    controls.enabled = true;
    controls.enableDamping = dampingBeforeIntro;
    applyDefaultView();
    const callback = introCompletion;
    introCompletion = null;
    callback?.();
    return true;
  }

  function getViewDistance() {
    return Math.max(activeCamera.position.distanceTo(controls.target), controls.minDistance);
  }

  function prefersReducedMotion() {
    return typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  }

  function prepareOrthographic(distance, width, height, requestedHeight = null) {
    const aspectRatio = width / height;
    const viewHeight = requestedHeight ||
      2 * distance * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
    orthographicCamera.left = -viewHeight * aspectRatio / 2;
    orthographicCamera.right = viewHeight * aspectRatio / 2;
    orthographicCamera.top = viewHeight / 2;
    orthographicCamera.bottom = -viewHeight / 2;
    orthographicCamera.near = 0.1;
    orthographicCamera.far = 10000;
    orthographicCamera.zoom = 1;
    orthographicCamera.updateProjectionMatrix();
  }

  function animateCameraTo(camera, endPosition, endTarget, endUp, duration = TRANSITION_DURATION, easingMode = "smooth") {
    cancelTransition();
    const startPosition = camera.position.clone();
    const startTarget = controls.target.clone();
    const startQuaternion = camera.quaternion.clone();
    const startUp = camera.up.clone();
    camera.position.copy(endPosition);
    camera.up.copy(endUp);
    camera.lookAt(endTarget);
    const endQuaternion = camera.quaternion.clone();
    camera.position.copy(startPosition);
    camera.up.copy(startUp);
    camera.quaternion.copy(startQuaternion);
    const startDistance = startPosition.distanceTo(startTarget);
    const endDistance = endPosition.distanceTo(endTarget);
    const localBackward = new THREE.Vector3(0, 0, 1);
    const localUp = new THREE.Vector3(0, 1, 0);

    transitionActive = true;
    dampingBeforeTransition = controls.enableDamping;
    controls.enableDamping = false;
    let startTime = null;

    const tick = timestamp => {
      if (!transitionActive) return;
      if (startTime === null) startTime = timestamp;
      const progress = Math.min(1, (timestamp - startTime) / duration);
      const eased = easingMode === "ease-out"
        ? 1 - Math.pow(1 - progress, 3)
        : (progress < 0.5
            ? 4 * progress * progress * progress
            : 1 - Math.pow(-2 * progress + 2, 3) / 2);

      controls.target.lerpVectors(startTarget, endTarget, eased);
      camera.quaternion.slerpQuaternions(startQuaternion, endQuaternion, eased);
      const distance = THREE.MathUtils.lerp(startDistance, endDistance, eased);
      const offset = localBackward.clone().applyQuaternion(camera.quaternion).multiplyScalar(distance);
      camera.position.copy(controls.target).add(offset);
      camera.up.copy(localUp.clone().applyQuaternion(camera.quaternion).normalize());
      camera.updateMatrixWorld();

      if (progress < 1) {
        transitionFrame = requestAnimationFrame(tick);
      } else {
        camera.position.copy(endPosition);
        controls.target.copy(endTarget);
        camera.quaternion.copy(endQuaternion);
        camera.up.copy(endUp);
        camera.updateMatrixWorld();
        transitionFrame = null;
        transitionActive = false;
        controls.enableDamping = dampingBeforeTransition;
        controls.update();
      }
    };
    transitionFrame = requestAnimationFrame(tick);
    return true;
  }

  function setView(view) {
    if (introActive) completeIntro();
    cancelTransition();

    const frames = {
      front: { direction: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) },
      back: { direction: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, 1, 0) },
      right: { direction: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) },
      left: { direction: new THREE.Vector3(-1, 0, 0), up: new THREE.Vector3(0, 1, 0) },
      top: { direction: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, -1) },
      bottom: { direction: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1) },
      isometric: { direction: new THREE.Vector3(1, 0.8, 1).normalize(), up: new THREE.Vector3(0, 1, 0) }
    };
    const frame = frames[view];
    if (!frame) return false;

    const target = controls.target.clone();
    const distance = getViewDistance();
    const widthNow = Math.max(1, container.clientWidth || 1);
    const heightNow = Math.max(1, container.clientHeight || 1);
    const currentOrthoHeight = activeCamera.isOrthographicCamera
      ? (activeCamera.top - activeCamera.bottom) / activeCamera.zoom
      : null;
    prepareOrthographic(distance, widthNow, heightNow, currentOrthoHeight);

    // Match the current perspective framing before switching projection type,
    // then animate the camera orientation into the exact orthographic frame.
    orthographicCamera.position.copy(activeCamera.position);
    orthographicCamera.up.copy(activeCamera.up);
    orthographicCamera.lookAt(target);
    setActiveCamera(orthographicCamera);

    const endPosition = target.clone().addScaledVector(frame.direction, distance);
    if (prefersReducedMotion()) {
      orthographicCamera.position.copy(endPosition);
      orthographicCamera.up.copy(frame.up);
      orthographicCamera.lookAt(target);
      controls.target.copy(target);
      controls.update();
      return true;
    }
    return animateCameraTo(orthographicCamera, endPosition, target, frame.up);
  }

  function reset({ animate = false } = {}) {
    if (introActive) completeIntro();
    cancelTransition();
    controls.enabled = true;
    if (!animate || prefersReducedMotion()) {
      applyDefaultView();
      return false;
    }

    const currentTarget = controls.target.clone();
    const currentDistance = getViewDistance();
    perspectiveCamera.position.copy(activeCamera.position);
    perspectiveCamera.up.copy(activeCamera.up);
    if (activeCamera.isOrthographicCamera) {
      const currentHeight = (orthographicCamera.top - orthographicCamera.bottom) / orthographicCamera.zoom;
      const matchedDistance = currentHeight / (2 * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)));
      const direction = activeCamera.position.clone();
      direction.x -= currentTarget.x;
      direction.y -= currentTarget.y;
      direction.z -= currentTarget.z;
      direction.normalize();
      perspectiveCamera.position.copy(currentTarget).addScaledVector(direction, matchedDistance);
    }
    perspectiveCamera.lookAt(currentTarget);
    setActiveCamera(perspectiveCamera);
    const endTarget = defaultTarget();
    const endPosition = defaultPosition();
    if (prefersReducedMotion()) {
      applyDefaultView();
      return false;
    }
    return animateCameraTo(
      perspectiveCamera, endPosition, endTarget, new THREE.Vector3(0, 1, 0),
      RESET_TRANSITION_DURATION, "ease-out"
    );
  }

  function playIntro(duration = 1800, onComplete = null) {
    if (introActive) completeIntro();
    cancelTransition();
    if (prefersReducedMotion()) {
      reset();
      onComplete?.();
      return false;
    }

    setActiveCamera(perspectiveCamera);
    const target = defaultTarget();
    const startPosition = target.clone().add(new THREE.Vector3(
      INTRO_CLOSE_OFFSET.x, INTRO_CLOSE_OFFSET.y, INTRO_CLOSE_OFFSET.z
    ));
    const endPosition = defaultPosition();
    introActive = true;
    introCompletion = onComplete;
    dampingBeforeIntro = controls.enableDamping;
    controls.enabled = false;
    controls.enableDamping = false;
    controls.target.copy(target);
    perspectiveCamera.up.set(0, 1, 0);
    perspectiveCamera.position.copy(startPosition);
    perspectiveCamera.lookAt(target);
    controls.update();

    let startTime = null;
    const durationMs = Math.max(250, Number(duration) || 1800);
    const animate = timestamp => {
      if (!introActive) return;
      if (startTime === null) startTime = timestamp;
      const progress = Math.min(1, (timestamp - startTime) / durationMs);
      const eased = progress < 0.5
        ? 4 * progress * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;
      perspectiveCamera.position.lerpVectors(startPosition, endPosition, eased);
      perspectiveCamera.lookAt(target);
      if (progress < 1) introFrame = requestAnimationFrame(animate);
      else { introFrame = null; completeIntro(); }
    };
    introFrame = requestAnimationFrame(animate);
    return true;
  }

  function resize(width, height) {
    const w = Math.max(1, width || container.clientWidth || 1);
    const h = Math.max(1, height || container.clientHeight || 1);
    perspectiveCamera.aspect = w / h;
    perspectiveCamera.updateProjectionMatrix();
    const distance = getViewDistance();
    const currentOrthoHeight = activeCamera.isOrthographicCamera
      ? (activeCamera.top - activeCamera.bottom) / activeCamera.zoom
      : null;
    prepareOrthographic(distance, w, h, currentOrthoHeight);
  }

  controls.addEventListener("start", cancelTransition);
  applyDefaultView();

  return {
    get camera() { return activeCamera; },
    controls,
    reset,
    setView,
    playIntro,
    skipIntro: completeIntro,
    isIntroActive: () => introActive,
    isTransitioning: () => transitionActive,
    resize
  };
}
