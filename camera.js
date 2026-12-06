import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const DEFAULT_TARGET = { x: 0, y: 10, z: 30 };

// Keep the same front-view direction, but frame the model about 10% farther away.
const DEFAULT_FRONT_OFFSET = { x: 0, y: 27.8, z: 141.7 };
const INTRO_CLOSE_OFFSET = { x: 0, y: 8, z: 34 };
const RESET_TRANSITION_DURATION = 950;

export function createCamera(THREE, renderer, container) {
  const width = Math.max(1, container.clientWidth || 1);
  const height = Math.max(1, container.clientHeight || 1);

  const camera = new THREE.PerspectiveCamera(
    48,
    width / height,
    0.1,
    10000
  );

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.target.set(
    DEFAULT_TARGET.x,
    DEFAULT_TARGET.y,
    DEFAULT_TARGET.z
  );
  controls.minDistance = 20;
  controls.maxDistance = 2000;

  let introActive = false;
  let introFrame = null;
  let introCompletion = null;
  let dampingBeforeIntro = controls.enableDamping;

  let resetTransitionActive = false;
  let resetFrame = null;
  let dampingBeforeReset = controls.enableDamping;

  function defaultTarget() {
    return new THREE.Vector3(
      DEFAULT_TARGET.x,
      DEFAULT_TARGET.y,
      DEFAULT_TARGET.z
    );
  }

  function defaultPosition() {
    return new THREE.Vector3(
      DEFAULT_TARGET.x + DEFAULT_FRONT_OFFSET.x,
      DEFAULT_TARGET.y + DEFAULT_FRONT_OFFSET.y,
      DEFAULT_TARGET.z + DEFAULT_FRONT_OFFSET.z
    );
  }

  function applyDefaultView() {
    controls.target.copy(defaultTarget());
    camera.up.set(0, 1, 0);
    camera.position.copy(defaultPosition());
    camera.lookAt(controls.target);
    controls.update();
  }

  function completeIntro() {
    if (!introActive) return false;

    if (introFrame !== null) {
      cancelAnimationFrame(introFrame);
      introFrame = null;
    }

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
    return Math.max(
      camera.position.distanceTo(controls.target),
      controls.minDistance
    );
  }

  function cancelResetTransition() {
    if (!resetTransitionActive) return false;

    if (resetFrame !== null) {
      cancelAnimationFrame(resetFrame);
      resetFrame = null;
    }

    resetTransitionActive = false;
    controls.enableDamping = dampingBeforeReset;
    return true;
  }

  // OrbitControls emits `start` as soon as the user begins a camera gesture.
  // Stop the reset animation immediately so manual input always takes over.
  controls.addEventListener("start", cancelResetTransition);

  function prefersReducedMotion() {
    return typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  }

  function setView(view) {
    // Camera shortcuts interrupt either animation and take control immediately.
    if (introActive) completeIntro();
    cancelResetTransition();

    // Camera frames are defined from the observer's position, not from
    // guessed Euler angles. This keeps every preset tied to the engineering
    // axes: +Y is above HP, +Z is in front of VP, and +X is the right side.
    const frames = {
      front: {
        direction: new THREE.Vector3(0, 0, 1),
        up: new THREE.Vector3(0, 1, 0)
      },
      back: {
        direction: new THREE.Vector3(0, 0, -1),
        up: new THREE.Vector3(0, 1, 0)
      },
      right: {
        direction: new THREE.Vector3(1, 0, 0),
        up: new THREE.Vector3(0, 1, 0)
      },
      left: {
        direction: new THREE.Vector3(-1, 0, 0),
        up: new THREE.Vector3(0, 1, 0)
      },
      top: {
        direction: new THREE.Vector3(0, 1, 0),
        up: new THREE.Vector3(0, 0, -1)
      },
      bottom: {
        direction: new THREE.Vector3(0, -1, 0),
        up: new THREE.Vector3(0, 0, 1)
      },
      isometric: {
        direction: new THREE.Vector3(1, 0.8, 1).normalize(),
        up: new THREE.Vector3(0, 1, 0)
      }
    };

    const frame = frames[view];
    if (!frame) return false;

    const target = controls.target.clone();
    const distance = getViewDistance();

    camera.up.copy(frame.up);
    camera.position.copy(target).addScaledVector(frame.direction, distance);
    camera.lookAt(target);
    controls.update();
    return true;
  }

  function reset({ animate = false } = {}) {
    if (introActive) completeIntro();
    cancelResetTransition();
    controls.enabled = true;

    // The initial camera setup and reduced-motion preference stay immediate.
    if (!animate || prefersReducedMotion()) {
      applyDefaultView();
      return false;
    }

    const startPosition = camera.position.clone();
    const startTarget = controls.target.clone();
    const startUp = camera.up.clone();
    const endPosition = defaultPosition();
    const endTarget = defaultTarget();
    const endUp = new THREE.Vector3(0, 1, 0);

    resetTransitionActive = true;
    dampingBeforeReset = controls.enableDamping;
    controls.enableDamping = false;

    let startTime = null;
    const animateReset = timestamp => {
      if (!resetTransitionActive) return;
      if (startTime === null) startTime = timestamp;

      const progress = Math.min(1, (timestamp - startTime) / RESET_TRANSITION_DURATION);
      // A short ease-out settles naturally without making reset feel slow.
      const eased = 1 - Math.pow(1 - progress, 3);

      camera.position.lerpVectors(startPosition, endPosition, eased);
      controls.target.lerpVectors(startTarget, endTarget, eased);
      camera.up.lerpVectors(startUp, endUp, eased).normalize();
      camera.lookAt(controls.target);
      controls.update();

      if (progress < 1) {
        resetFrame = requestAnimationFrame(animateReset);
        return;
      }

      camera.position.copy(endPosition);
      controls.target.copy(endTarget);
      camera.up.copy(endUp);
      camera.lookAt(controls.target);
      controls.update();

      resetFrame = null;
      resetTransitionActive = false;
      controls.enableDamping = dampingBeforeReset;
      controls.update();
    };

    resetFrame = requestAnimationFrame(animateReset);
    return true;
  }

  function playIntro(duration = 1800, onComplete = null) {
    if (introActive) completeIntro();

    cancelResetTransition();

    if (prefersReducedMotion()) {
      reset();
      onComplete?.();
      return false;
    }

    const target = defaultTarget();
    const startPosition = target.clone().add(new THREE.Vector3(
      INTRO_CLOSE_OFFSET.x,
      INTRO_CLOSE_OFFSET.y,
      INTRO_CLOSE_OFFSET.z
    ));
    const endPosition = defaultPosition();

    introActive = true;
    introCompletion = onComplete;
    dampingBeforeIntro = controls.enableDamping;
    controls.enabled = false;
    controls.enableDamping = false;
    controls.target.copy(target);
    camera.up.set(0, 1, 0);
    camera.position.copy(startPosition);
    camera.lookAt(target);
    controls.update();

    let startTime = null;
    const durationMs = Math.max(250, Number(duration) || 1800);

    const animate = timestamp => {
      if (!introActive) return;
      if (startTime === null) startTime = timestamp;

      const progress = Math.min(1, (timestamp - startTime) / durationMs);
      // Smooth ease-in/ease-out keeps the move cinematic without lingering.
      const eased = progress < 0.5
        ? 4 * progress * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;

      camera.position.lerpVectors(startPosition, endPosition, eased);
      camera.lookAt(target);

      if (progress < 1) {
        introFrame = requestAnimationFrame(animate);
      } else {
        introFrame = null;
        completeIntro();
      }
    };

    introFrame = requestAnimationFrame(animate);
    return true;
  }

  function skipIntro() {
    return completeIntro();
  }

  // Set the initial camera synchronously; the animated reset is reserved for
  // explicit user requests from the workspace controls.
  reset();

  return {
    camera,
    controls,
    reset,
    setView,
    playIntro,
    skipIntro,
    isIntroActive: () => introActive
  };
}
