import { FilesetResolver, HandLandmarker } from '../vendor/vision_bundle.mjs';
import { clamp } from './settings.js';

// [tip, base, reference] for thumb, index, middle, ring, pinky
const FINGER_INDICES = [
  [4, 2, 17],
  [8, 5, 0],
  [12, 9, 0],
  [16, 13, 0],
  [20, 17, 0],
];

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index
  [0, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [0, 13], [13, 14], [14, 15], [15, 16],// Ring
  [0, 17], [17, 18], [18, 19], [19, 20],// Pinky
  [5, 9], [9, 13], [13, 17],            // Palm arch
];

const FINGERTIPS = new Set([4, 8, 12, 16, 20]);

const dist3D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function createTracker({ videoEl, canvasEl, onStatusChange, onError }) {
  let landmarker = null;
  let stream = null;
  let facingMode = 'user';
  let ready = false;
  let cameraActive = false;

  const ctx = canvasEl.getContext('2d');

  const initModel = async () => {
    try {
      onStatusChange?.('loading', 'Loading tracking model…');
      const files = await FilesetResolver.forVisionTasks('./vendor/wasm');
      landmarker = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: './hand_landmarker.task' },
        runningMode: 'VIDEO',
        numHands: 1,
      });
      ready = true;
      onStatusChange?.('ready', 'Model ready');
      return true;
    } catch (err) {
      ready = false;
      onStatusChange?.('error', 'Model failed to load');
      onError?.(`Tracking model failed to load: ${err?.message || err}`);
      return false;
    }
  };

  const stopCamera = () => {
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      stream = null;
    }
    videoEl.srcObject = null;
    cameraActive = false;
    clearOverlay();
  };

  const startCamera = async (nextFacingMode = facingMode) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      onStatusChange?.('error', 'Camera API unavailable');
      onError?.('Camera access is not supported in this browser.');
      return false;
    }

    facingMode = nextFacingMode === 'environment' ? 'environment' : 'user';
    stopCamera();
    onStatusChange?.('starting', 'Starting camera…');

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      videoEl.srcObject = stream;
      videoEl.classList.toggle('is-mirrored', facingMode === 'user');
      await videoEl.play();
      cameraActive = true;
      onStatusChange?.('live', facingMode === 'user' ? 'Front camera' : 'Back camera');
      return true;
    } catch (err) {
      cameraActive = false;
      onStatusChange?.('error', 'Camera blocked');
      onError?.(`Camera error: ${err?.message || err}`);
      return false;
    }
  };

  const switchCamera = async () => {
    const next = facingMode === 'user' ? 'environment' : 'user';
    const ok = await startCamera(next);
    return ok ? facingMode : null;
  };

  const clearOverlay = () => {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
  };

  const drawSkeleton = (landmarks) => {
    if (!ctx || !landmarks || !videoEl.videoWidth || !videoEl.videoHeight) {
      clearOverlay();
      return;
    }

    const rect = canvasEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
      canvasEl.width = targetW;
      canvasEl.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    // Match CSS object-fit: cover projection
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const scale = Math.max(rect.width / vw, rect.height / vh);
    const renderedW = vw * scale;
    const renderedH = vh * scale;
    const offsetX = (rect.width - renderedW) / 2;
    const offsetY = (rect.height - renderedH) / 2;
    const mirrored = facingMode === 'user';

    const project = (lm) => ({
      x: offsetX + (mirrored ? 1 - lm.x : lm.x) * renderedW,
      y: offsetY + lm.y * renderedH,
    });

    const pts = landmarks.map(project);

    // Bone connections
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.85)';
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
    }
    ctx.stroke();

    // Joint nodes
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const isTip = FINGERTIPS.has(i);
      const isWrist = i === 0;

      ctx.beginPath();
      ctx.arc(p.x, p.y, isTip ? 6 : isWrist ? 6.5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = isTip ? '#f59e0b' : isWrist ? '#22d3ee' : '#e2e8f0';
      ctx.fill();

      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#0b0f17';
      ctx.stroke();
    }
  };

  const detect = (nowMs, cal) => {
    if (!ready || !landmarker || !cameraActive) return null;
    if (videoEl.readyState < 2 || !videoEl.videoWidth) return null;

    let result;
    try {
      result = landmarker.detectForVideo(videoEl, nowMs);
    } catch {
      return null;
    }

    const world = result?.worldLandmarks?.[0];
    const image = result?.landmarks?.[0];

    if (!world || !image) {
      clearOverlay();
      return null;
    }

    drawSkeleton(image);

    const ratios = FINGER_INDICES.map(([tip, base, ref]) => {
      const denom = dist3D(world[base], world[ref]) || 1e-6;
      return dist3D(world[tip], world[ref]) / denom;
    });

    const curls = ratios.map((v, i) => {
      const span = cal.open[i] - cal.fist[i] || 1;
      return clamp((cal.open[i] - v) / span, 0, 1);
    });

    return { ratios, curls };
  };

  return {
    initModel,
    startCamera,
    stopCamera,
    switchCamera,
    clearOverlay,
    detect,
    isReady: () => ready,
    isCameraActive: () => cameraActive,
    getFacingMode: () => facingMode,
  };
}
