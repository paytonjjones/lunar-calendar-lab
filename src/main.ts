import "./style.css";
import * as THREE from "three";

const SYNODIC_MONTH = 29.530588853;
const J2000 = 2451545;
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

type Vec = { x: number; y: number };
type Equatorial = { ra: number; dec: number };
type Horizontal = { az: number; alt: number };
type AppState = {
  date: Date;
  latitude: number;
  longitude: number;
  phaseOverride: number | null;
  orbitSpeed: number;
  compareDays: number;
};

const presets: Record<string, { lat: number; lon: number }> = {
  seattle: { lat: 47.6, lon: -122.3 },
  honolulu: { lat: 21.3, lon: -157.8 },
  reykjavik: { lat: 64.1, lon: -21.9 },
  quito: { lat: -0.2, lon: -78.5 },
  sydney: { lat: -33.9, lon: 151.2 },
};

const elements = {
  date: document.querySelector<HTMLInputElement>("#dateInput")!,
  time: document.querySelector<HTMLInputElement>("#timeInput")!,
  preset: document.querySelector<HTMLSelectElement>("#presetInput")!,
  lat: document.querySelector<HTMLInputElement>("#latInput")!,
  lon: document.querySelector<HTMLInputElement>("#lonInput")!,
  orbitSpeed: document.querySelector<HTMLInputElement>("#orbitSpeed")!,
  phaseSlider: document.querySelector<HTMLInputElement>("#phaseSlider")!,
  compare: document.querySelector<HTMLSelectElement>("#compareInput")!,
  orbitCanvas: document.querySelector<HTMLCanvasElement>("#orbitCanvas")!,
  phaseCanvas: document.querySelector<HTMLCanvasElement>("#phaseCanvas")!,
  skyCanvas: document.querySelector<HTMLCanvasElement>("#skyCanvas")!,
  earthMoon3d: document.querySelector<HTMLElement>("#earthMoon3d")!,
  earthTimeSlider: document.querySelector<HTMLInputElement>("#earthTimeSlider")!,
  moonAge: document.querySelector<HTMLElement>("#moonAge")!,
  illumination: document.querySelector<HTMLElement>("#illumination")!,
  phaseName: document.querySelector<HTMLElement>("#phaseName")!,
  nextMarker: document.querySelector<HTMLElement>("#nextMarker")!,
  phaseExplainer: document.querySelector<HTMLElement>("#phaseExplainer")!,
  skyExplainer: document.querySelector<HTMLElement>("#skyExplainer")!,
  moonAltitude3d: document.querySelector<HTMLElement>("#moonAltitude3d")!,
  moonDeclination3d: document.querySelector<HTMLElement>("#moonDeclination3d")!,
  moonFacing3d: document.querySelector<HTMLElement>("#moonFacing3d")!,
};

const now = new Date();
const state: AppState = {
  date: now,
  latitude: 47.6,
  longitude: -122.3,
  phaseOverride: null,
  orbitSpeed: 1,
  compareDays: 1,
};

let animationDayOffset = 0;
let lastFrame = performance.now();

const three = createEarthMoonScene();

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function formatDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatTimeInput(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dateFromInputs(): Date {
  const [year, month, day] = elements.date.value.split("-").map(Number);
  const [hour, minute] = elements.time.value.split(":").map(Number);
  return new Date(year, month - 1, day, hour, minute || 0, 0);
}

function julianDate(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

function normalizeRadians(value: number): number {
  const wrapped = value % (Math.PI * 2);
  return wrapped < 0 ? wrapped + Math.PI * 2 : wrapped;
}

function lunarAge(date: Date): number {
  const knownNewMoon = Date.UTC(2000, 0, 6, 18, 14) / 86400000;
  const days = date.getTime() / 86400000 - knownNewMoon;
  return ((days % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH;
}

function phaseFraction(date: Date): number {
  return lunarAge(date) / SYNODIC_MONTH;
}

function illuminationFromFraction(fraction: number): number {
  return (1 - Math.cos(fraction * Math.PI * 2)) / 2;
}

function phaseName(fraction: number): string {
  const names = [
    "New moon",
    "Waxing crescent",
    "First quarter",
    "Waxing gibbous",
    "Full moon",
    "Waning gibbous",
    "Last quarter",
    "Waning crescent",
  ];
  return names[Math.round(fraction * 8) % 8];
}

function nextPhaseMarker(age: number): string {
  const markers = [
    { name: "first quarter", day: SYNODIC_MONTH * 0.25 },
    { name: "full moon", day: SYNODIC_MONTH * 0.5 },
    { name: "last quarter", day: SYNODIC_MONTH * 0.75 },
    { name: "new moon", day: SYNODIC_MONTH },
  ];
  const marker = markers.find((item) => item.day > age) ?? markers[0];
  const days = marker.day > age ? marker.day - age : SYNODIC_MONTH - age + marker.day;
  return `${marker.name} in ${days.toFixed(1)} d`;
}

function sunEclipticLongitude(date: Date): number {
  const n = julianDate(date) - J2000;
  const meanLongitude = normalizeDegrees(280.46646 + 0.98564736 * n);
  const anomaly = normalizeDegrees(357.52911 + 0.98560028 * n) * RAD;
  return normalizeDegrees(meanLongitude + 1.914602 * Math.sin(anomaly) + 0.019993 * Math.sin(2 * anomaly));
}

function moonEclipticLongitude(date: Date): number {
  const n = julianDate(date) - J2000;
  const l = normalizeDegrees(218.316 + 13.176396 * n);
  const mMoon = normalizeDegrees(134.963 + 13.064993 * n) * RAD;
  const mSun = normalizeDegrees(357.529 + 0.98560028 * n) * RAD;
  const d = normalizeDegrees(297.85 + 12.190749 * n) * RAD;
  return normalizeDegrees(
    l +
      6.289 * Math.sin(mMoon) +
      1.274 * Math.sin(2 * d - mMoon) +
      0.658 * Math.sin(2 * d) +
      0.214 * Math.sin(2 * mMoon) -
      0.186 * Math.sin(mSun),
  );
}

function moonEquatorial(date: Date): Equatorial {
  const n = julianDate(date) - J2000;
  const longitude = moonEclipticLongitude(date) * RAD;
  const f = normalizeDegrees(93.272 + 13.22935 * n) * RAD;
  const latitude = (5.128 * Math.sin(f)) * RAD;
  const obliquity = (23.4393 - 0.00000036 * n) * RAD;
  const x = Math.cos(longitude) * Math.cos(latitude);
  const y = Math.sin(longitude) * Math.cos(latitude) * Math.cos(obliquity) - Math.sin(latitude) * Math.sin(obliquity);
  const z = Math.sin(longitude) * Math.cos(latitude) * Math.sin(obliquity) + Math.sin(latitude) * Math.cos(obliquity);
  return { ra: normalizeRadians(Math.atan2(y, x)), dec: Math.asin(z) };
}

function siderealTime(date: Date, longitude: number): number {
  const jd = julianDate(date);
  const t = (jd - J2000) / 36525;
  const degrees =
    280.46061837 +
    360.98564736629 * (jd - J2000) +
    0.000387933 * t * t -
    (t * t * t) / 38710000 +
    longitude;
  return normalizeDegrees(degrees) * RAD;
}

function horizontal(date: Date, latitude: number, longitude: number): Horizontal {
  const moon = moonEquatorial(date);
  const lat = latitude * RAD;
  const hourAngle = normalizeRadians(siderealTime(date, longitude) - moon.ra);
  const alt = Math.asin(Math.sin(lat) * Math.sin(moon.dec) + Math.cos(lat) * Math.cos(moon.dec) * Math.cos(hourAngle));
  const az = Math.atan2(
    -Math.sin(hourAngle),
    Math.tan(moon.dec) * Math.cos(lat) - Math.sin(lat) * Math.cos(hourAngle),
  );
  return { az: normalizeRadians(az), alt };
}

function directionFromRaDec(equatorial: Equatorial): THREE.Vector3 {
  return new THREE.Vector3(
    Math.cos(equatorial.dec) * Math.cos(equatorial.ra),
    Math.sin(equatorial.dec),
    Math.cos(equatorial.dec) * Math.sin(equatorial.ra),
  ).normalize();
}

function observerDirection(date: Date, latitude: number, longitude: number): THREE.Vector3 {
  const sidereal = siderealTime(date, longitude);
  const lat = latitude * RAD;
  return new THREE.Vector3(Math.cos(lat) * Math.cos(sidereal), Math.sin(lat), Math.cos(lat) * Math.sin(sidereal)).normalize();
}

function makeTextSprite(text: string, color = "#203040"): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.font = "700 42px Inter, system-ui, sans-serif";
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(1.25, 0.31, 1);
  return sprite;
}

function makeLine(color: number, opacity = 1): THREE.Line {
  const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]);
  const material = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
  return new THREE.Line(geometry, material);
}

function createEarthMoonScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf4f8fc);

  const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 100);
  camera.position.set(4.6, 2.9, 6.2);
  camera.lookAt(0, 0, 0);

  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    elements.earthMoon3d.appendChild(renderer.domElement);
  } catch {
    const warning = document.createElement("div");
    warning.className = "webgl-warning";
    warning.textContent =
      "This browser could not start WebGL, so the 3D model is paused. The 2D sky-path visualization above still uses the same date and location math.";
    elements.earthMoon3d.appendChild(warning);
  }

  scene.add(new THREE.AmbientLight(0xffffff, 1.8));
  const sunLight = new THREE.DirectionalLight(0xfff0ba, 2.6);
  sunLight.position.set(-4, 2, 3);
  scene.add(sunLight);

  const root = new THREE.Group();
  scene.add(root);

  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 32),
    new THREE.MeshStandardMaterial({ color: 0x2c79d6, roughness: 0.72, metalness: 0.02 }),
  );
  root.add(earth);

  const equator = new THREE.Mesh(
    new THREE.TorusGeometry(1.012, 0.006, 8, 160),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }),
  );
  equator.rotation.x = Math.PI / 2;
  root.add(equator);

  const axis = makeLine(0x203040, 0.5);
  root.add(axis);

  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 32, 16),
    new THREE.MeshStandardMaterial({ color: 0xd8dde5, roughness: 0.86 }),
  );
  root.add(moon);

  const observer = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 24, 12),
    new THREE.MeshBasicMaterial({ color: 0xffd45d }),
  );
  root.add(observer);

  const horizon = new THREE.Mesh(
    new THREE.CircleGeometry(1.15, 96),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.34, side: THREE.DoubleSide }),
  );
  root.add(horizon);

  const moonLine = makeLine(0x45b7dc, 1);
  root.add(moonLine);

  const pathCurve = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xf7d45d, transparent: true, opacity: 0.92 }),
  );
  root.add(pathCurve);

  const orbitRing = new THREE.Mesh(
    new THREE.TorusGeometry(2.72, 0.008, 8, 180),
    new THREE.MeshBasicMaterial({ color: 0x8ea4b8, transparent: true, opacity: 0.45 }),
  );
  orbitRing.rotation.x = Math.PI / 2 - 5.1 * RAD;
  root.add(orbitRing);

  const observerLabel = makeTextSprite("your horizon", "#30465b");
  root.add(observerLabel);
  const moonLabel = makeTextSprite("Moon", "#30465b");
  root.add(moonLabel);

  const stars = new THREE.BufferGeometry();
  const starPositions: number[] = [];
  for (let i = 0; i < 180; i += 1) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(Math.random() * 2 - 1);
    const radius = 9;
    starPositions.push(radius * Math.sin(phi) * Math.cos(theta), radius * Math.cos(phi), radius * Math.sin(phi) * Math.sin(theta));
  }
  stars.setAttribute("position", new THREE.Float32BufferAttribute(starPositions, 3));
  scene.add(
    new THREE.Points(
      stars,
      new THREE.PointsMaterial({ color: 0x9fb4c8, size: 0.018, transparent: true, opacity: 0.8 }),
    ),
  );

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  if (renderer) {
    renderer.domElement.addEventListener("pointerdown", (event) => {
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      renderer.domElement.setPointerCapture(event.pointerId);
    });
    renderer.domElement.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      root.rotation.y += dx * 0.008;
      root.rotation.x = Math.max(-0.85, Math.min(0.85, root.rotation.x + dy * 0.006));
    });
    renderer.domElement.addEventListener("pointerup", (event) => {
      dragging = false;
      renderer.domElement.releasePointerCapture(event.pointerId);
    });
    renderer.domElement.addEventListener("click", (event) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
    });
  }

  return {
    scene,
    camera,
    renderer,
    root,
    earth,
    axis,
    moon,
    observer,
    horizon,
    moonLine,
    pathCurve,
    observerLabel,
    moonLabel,
  };
}

function updateLine(line: THREE.Line, points: THREE.Vector3[]): void {
  line.geometry.dispose();
  line.geometry = new THREE.BufferGeometry().setFromPoints(points);
}

function resizeThree(): void {
  if (!three.renderer) return;
  const rect = elements.earthMoon3d.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  three.camera.aspect = width / height;
  three.camera.updateProjectionMatrix();
  three.renderer.setSize(width, height, false);
}

function simulationDate(): Date {
  return new Date(state.date.getTime() + Number(elements.earthTimeSlider.value) * 3600000);
}

function updateThreeScene(): void {
  const date = simulationDate();
  const moonEq = moonEquatorial(date);
  const moonDir = directionFromRaDec(moonEq);
  const observerDir = observerDirection(date, state.latitude, state.longitude);
  const altitude = Math.asin(observerDir.dot(moonDir));
  const moonDistance = 2.86;
  const moonPosition = moonDir.clone().multiplyScalar(moonDistance);
  const observerPosition = observerDir.clone().multiplyScalar(1.06);
  const horizonPosition = observerDir.clone().multiplyScalar(1.08);

  three.earth.rotation.y = siderealTime(date, 0);
  three.moon.position.copy(moonPosition);
  three.observer.position.copy(observerPosition);
  three.horizon.position.copy(horizonPosition);
  three.horizon.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), observerDir);
  three.moonLabel.position.copy(moonPosition.clone().add(new THREE.Vector3(0, 0.32, 0)));
  three.observerLabel.position.copy(horizonPosition.clone().multiplyScalar(1.18));

  const lineColor = altitude > 0 ? 0xf7bd45 : 0x45b7dc;
  (three.moonLine.material as THREE.LineBasicMaterial).color.setHex(lineColor);
  updateLine(three.moonLine, [observerPosition, moonPosition]);
  updateLine(three.axis, [new THREE.Vector3(0, -1.35, 0), new THREE.Vector3(0, 1.35, 0)]);

  const pathPoints: THREE.Vector3[] = [];
  for (let minutes = -6 * 60; minutes <= 6 * 60; minutes += 30) {
    const sample = new Date(date.getTime() + minutes * 60000);
    const sampleMoon = directionFromRaDec(moonEquatorial(sample)).multiplyScalar(moonDistance);
    pathPoints.push(sampleMoon);
  }
  updateLine(three.pathCurve, pathPoints);

  const facing = normalizeDegrees(siderealTime(date, state.longitude) * DEG).toFixed(0);
  elements.moonAltitude3d.textContent = `Altitude ${(altitude * DEG).toFixed(1)}°`;
  elements.moonDeclination3d.textContent = `Declination ${(moonEq.dec * DEG).toFixed(1)}°`;
  elements.moonFacing3d.textContent = `Earth facing ${facing}° sidereal`;
}

function renderThree(): void {
  resizeThree();
  updateThreeScene();
  three.renderer?.render(three.scene, three.camera);
}

function setupCanvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d")!;
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.floor(rect.width * ratio));
  canvas.height = Math.max(1, Math.floor(rect.height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign = "center"): void {
  ctx.font = "600 13px Inter, system-ui, sans-serif";
  ctx.fillStyle = "#203040";
  ctx.textAlign = align;
  ctx.fillText(text, x, y);
}

function drawOrbit(): void {
  const ctx = setupCanvas(elements.orbitCanvas);
  const { width, height } = elements.orbitCanvas.getBoundingClientRect();
  const center: Vec = { x: width * 0.5, y: height * 0.55 };
  const earthOrbit = Math.min(width, height) * 0.32;
  const moonOrbit = Math.min(width, height) * 0.11;
  const displayDate = new Date(state.date.getTime() + (animationDayOffset % 365.25) * 86400000);
  const sunAngle = sunEclipticLongitude(displayDate) * RAD;
  const earthAngle = sunAngle + Math.PI;
  const moonAngle = moonEclipticLongitude(displayDate) * RAD;
  const earth = {
    x: center.x + Math.cos(earthAngle) * earthOrbit,
    y: center.y + Math.sin(earthAngle) * earthOrbit * 0.62,
  };
  const moon = {
    x: earth.x + Math.cos(moonAngle) * moonOrbit,
    y: earth.y + Math.sin(moonAngle) * moonOrbit * 0.72,
  };

  ctx.clearRect(0, 0, width, height);
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#fff9e8");
  gradient.addColorStop(1, "#e9f3ff");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "rgba(36, 63, 92, 0.24)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(center.x, center.y, earthOrbit, earthOrbit * 0.62, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(earth.x, earth.y, moonOrbit, moonOrbit * 0.72, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(245, 169, 59, 0.45)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(center.x, center.y);
  ctx.lineTo(earth.x, earth.y);
  ctx.lineTo(moon.x, moon.y);
  ctx.stroke();

  ctx.fillStyle = "#f7bd45";
  ctx.beginPath();
  ctx.arc(center.x, center.y, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2c79d6";
  ctx.beginPath();
  ctx.arc(earth.x, earth.y, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#d8dde5";
  ctx.beginPath();
  ctx.arc(moon.x, moon.y, 11, 0, Math.PI * 2);
  ctx.fill();

  drawLabel(ctx, "Sun", center.x, center.y + 62);
  drawLabel(ctx, "Earth", earth.x, earth.y + 42);
  drawLabel(ctx, "Moon", moon.x, moon.y - 22);
  drawLabel(ctx, `${phaseName(phaseFraction(displayDate))} · ${lunarAge(displayDate).toFixed(1)} lunar days`, width / 2, 34);
}

function drawPhase(): void {
  const ctx = setupCanvas(elements.phaseCanvas);
  const { width, height } = elements.phaseCanvas.getBoundingClientRect();
  const age = state.phaseOverride ?? lunarAge(state.date);
  const fraction = age / SYNODIC_MONTH;
  const illumination = illuminationFromFraction(fraction);
  const radius = Math.min(width, height) * 0.28;
  const cx = width * 0.5;
  const cy = height * 0.48;
  const waxing = fraction < 0.5;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#f4f8fc";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#192331";
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#f5f0d6";
  const litWidth = Math.cos(fraction * Math.PI * 2) * radius;
  if (waxing) {
    ctx.fillRect(cx, cy - radius, radius, radius * 2);
  } else {
    ctx.fillRect(cx - radius, cy - radius, radius, radius * 2);
  }
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.abs(litWidth), radius, 0, 0, Math.PI * 2);
  ctx.fillStyle = litWidth > 0 ? "#192331" : "#f5f0d6";
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = "rgba(36, 63, 92, 0.18)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "#203040";
  ctx.font = "700 24px Inter, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(phaseName(fraction), cx, height - 92);
  ctx.font = "500 15px Inter, system-ui, sans-serif";
  ctx.fillText(`${age.toFixed(1)} days old · ${(illumination * 100).toFixed(0)}% illuminated`, cx, height - 62);

  elements.phaseExplainer.textContent =
    fraction < 0.05 || fraction > 0.95
      ? "Near new moon, the lit side faces mostly away from Earth, so the Moon can disappear into daylight glare."
      : fraction < 0.5
        ? "Waxing phases grow brighter each evening and generally appear farther east from the Sun."
        : "Waning phases shrink after full moon and increasingly favor the late-night or morning sky.";
}

function skyPoint(sample: Horizontal, width: number, height: number): Vec | null {
  if (sample.alt < 0) return null;
  const az = sample.az * DEG;
  const x = (az / 360) * width;
  const y = height - (sample.alt * DEG / 90) * height;
  return { x, y };
}

function drawPathForDate(ctx: CanvasRenderingContext2D, date: Date, color: string, label: string, dashed = false): number {
  const { width, height } = elements.skyCanvas.getBoundingClientRect();
  const plot = { x: 48, y: 34, w: width - 88, h: height - 112 };
  const points: Vec[] = [];
  let visibleSamples = 0;
  for (let minutes = 0; minutes <= 24 * 60; minutes += 20) {
    const sampleDate = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, minutes);
    const point = skyPoint(horizontal(sampleDate, state.latitude, state.longitude), plot.w, plot.h);
    if (point) {
      visibleSamples += 1;
      points.push({ x: plot.x + point.x, y: plot.y + point.y });
    }
  }

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  if (dashed) ctx.setLineDash([8, 7]);
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.stroke();
  ctx.restore();

  if (points.length > 0) {
    const end = points[Math.floor(points.length * 0.62)];
    ctx.fillStyle = color;
    ctx.font = "700 13px Inter, system-ui, sans-serif";
    ctx.fillText(label, end.x + 8, end.y - 8);
  }
  return visibleSamples;
}

function drawSky(): void {
  const ctx = setupCanvas(elements.skyCanvas);
  const { width, height } = elements.skyCanvas.getBoundingClientRect();
  const plot = { x: 48, y: 34, w: width - 88, h: height - 112 };
  const comparisonDate = new Date(state.date.getTime() + state.compareDays * 86400000);

  ctx.clearRect(0, 0, width, height);
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#263e68");
  sky.addColorStop(0.75, "#eef5ff");
  sky.addColorStop(1, "#f9fbfd");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i += 1) {
    const y = plot.y + (plot.h / 3) * i;
    ctx.beginPath();
    ctx.moveTo(plot.x, y);
    ctx.lineTo(plot.x + plot.w, y);
    ctx.stroke();
  }
  ["N", "E", "S", "W", "N"].forEach((label, index) => {
    ctx.fillStyle = "#203040";
    ctx.font = "700 12px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(label, plot.x + (plot.w / 4) * index, plot.y + plot.h + 24);
  });

  const visibleA = drawPathForDate(ctx, state.date, "#f7d45d", "selected night");
  const visibleB = drawPathForDate(ctx, comparisonDate, "#45b7dc", `+${state.compareDays} d`, true);
  const current = skyPoint(horizontal(state.date, state.latitude, state.longitude), plot.w, plot.h);
  if (current) {
    ctx.fillStyle = "#fff6b3";
    ctx.strokeStyle = "#203040";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(plot.x + current.x, plot.y + current.y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  const visibleHours = ((visibleA * 20) / 60).toFixed(1);
  const comparisonHours = ((visibleB * 20) / 60).toFixed(1);
  elements.skyExplainer.textContent = `At ${state.latitude.toFixed(1)}°, ${state.longitude.toFixed(
    1,
  )}°, the Moon is above the horizon for about ${visibleHours} hours on the selected date and ${comparisonHours} hours on the comparison date. The changing arc is the useful warning: lunar calendar dates are regular, but local skywatching is not.`;
}

function updateMetrics(): void {
  const age = lunarAge(state.date);
  const fraction = phaseFraction(state.date);
  elements.moonAge.textContent = `${age.toFixed(1)} / 29.5`;
  elements.illumination.textContent = `${(illuminationFromFraction(fraction) * 100).toFixed(0)}%`;
  elements.phaseName.textContent = phaseName(fraction);
  elements.nextMarker.textContent = nextPhaseMarker(age);
  if (state.phaseOverride === null) {
    elements.phaseSlider.value = age.toFixed(2);
  }
}

function render(): void {
  updateMetrics();
  drawOrbit();
  drawPhase();
  drawSky();
  renderThree();
}

function animate(nowMs: number): void {
  const elapsed = (nowMs - lastFrame) / 1000;
  lastFrame = nowMs;
  animationDayOffset += elapsed * [0, 3, 18, 60][state.orbitSpeed];
  drawOrbit();
  updateThreeScene();
  three.renderer?.render(three.scene, three.camera);
  requestAnimationFrame(animate);
}

function syncInputs(): void {
  elements.date.value = formatDateInput(state.date);
  elements.time.value = formatTimeInput(state.date);
  elements.lat.value = state.latitude.toString();
  elements.lon.value = state.longitude.toString();
  elements.phaseSlider.value = lunarAge(state.date).toFixed(2);
}

elements.date.addEventListener("input", () => {
  state.date = dateFromInputs();
  state.phaseOverride = null;
  render();
});
elements.time.addEventListener("input", () => {
  state.date = dateFromInputs();
  state.phaseOverride = null;
  render();
});
elements.preset.addEventListener("input", () => {
  const selected = presets[elements.preset.value];
  if (!selected) return;
  state.latitude = selected.lat;
  state.longitude = selected.lon;
  elements.lat.value = selected.lat.toString();
  elements.lon.value = selected.lon.toString();
  render();
});
elements.lat.addEventListener("input", () => {
  state.latitude = Number(elements.lat.value);
  elements.preset.value = "custom";
  render();
});
elements.lon.addEventListener("input", () => {
  state.longitude = Number(elements.lon.value);
  elements.preset.value = "custom";
  render();
});
elements.orbitSpeed.addEventListener("input", () => {
  state.orbitSpeed = Number(elements.orbitSpeed.value);
});
elements.phaseSlider.addEventListener("input", () => {
  state.phaseOverride = Number(elements.phaseSlider.value);
  drawPhase();
});
elements.compare.addEventListener("input", () => {
  state.compareDays = Number(elements.compare.value);
  drawSky();
});
elements.earthTimeSlider.addEventListener("input", () => {
  renderThree();
});
window.addEventListener("resize", render);

syncInputs();
render();
requestAnimationFrame(animate);
