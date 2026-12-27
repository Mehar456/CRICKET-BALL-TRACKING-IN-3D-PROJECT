/**
 * Vanishing Directions: Cricket Ball Tracking in 3D (Module 4 Linear Algebra)
 *
 * Focused core demo:
 *  - Clean 3D cricket pitch (20.12 m x 3.05 m), stumps, and 360-degree OrbitControls
 *  - 1 to 4 virtual orthographic cameras (linear maps R^3 -> R^2)
 *  - Live dashed lines of sight (null space N(A_i)) intersecting at the ball
 *  - Clickable 2D orthographic views -> draw full 3D preimage line
 *  - Python FastAPI (NumPy & SciPy): matrix_rank, null_space, lstsq, RMSE chart
 *  - Parallel camera demo (Nullity stays 1!)
 */

import './style.css';
import * as THREE from 'three';

import { CricketStadium } from './scene/stadium.js';
import { MatchPlayers } from './players/players.js';
import { CameraController, CAMERA_PRESETS } from './cameras/orbitPresets.js';
import { TrackingOverlay, CAM_COLORS, cameraBasisLocal } from './cameras/trackingOverlay.js';
import { simulateDelivery, STUMPS_Z } from './physics/ballPhysics.js';
import { api } from './api/client.js';
import { sound } from './audio/sound.js';
import { VENUES, fetchLiveWeather } from './data/matchReport.js';
import { render2DCameraViews } from './ui/cameraViews2D.js';
import { renderErrorChart } from './ui/errorChart.js';
import { renderMathPanel } from './ui/mathPanel.js';

const EXTRA_CAM_PRESETS = [
  { name: 'Cam 1 · Bowler', azimuth: 0, elevation: 12 },
  { name: 'Cam 2 · Side', azimuth: 90, elevation: 10 },
  { name: 'Cam 3 · Top-Ang', azimuth: 45, elevation: 60 },
  { name: 'Cam 4 · Cover', azimuth: -50, elevation: 18 },
];

const VIEW_PRESETS = ['broadcast', 'side-on', 'top-down', 'free'];

const state = {
  // Delivery physics (compact core controls)
  speedKmh: 138,
  line: 'middle',
  length: 'good',
  shotType: 'auto',
  airResistance: true,
  bowlerType: 'fast',
  soundEnabled: true,
  playedRelease: false,
  playedBounce: false,
  playedBat: false,
  playedPad: false,
  playedStumps: false,
  activeVenueId: 'melbourne',
  matchReport: null,

  // Virtual orthographic tracking cameras (1 to 4)
  cameras: [
    { ...EXTRA_CAM_PRESETS[0] },
    { ...EXTRA_CAM_PRESETS[1] },
  ],
  selectedCamIdx: 0,
  showLinesOfSight: true,
  noiseStd: 0.03,

  // Playback
  phase: 'idle', // idle | ball | done
  simTime: 0,
  paused: false,
  slowMo: 0.5,

  // Active data & FastAPI results
  delivery: null,
  analysis: null,
  reconstruction: null,
  errorCurve: null,
  lbw: null,
  showMath: true,
};

// ---------- THREE.JS SETUP ----------
const canvas = document.getElementById('stadium-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.15, 400);
const camCtrl = new CameraController(camera, canvas);
new CricketStadium(scene);
const players = new MatchPlayers(scene);
const overlay = new TrackingOverlay(scene);

// Exact 2D orthographic projection A_i * p sent to FastAPI /reconstruct
function computeObservations2D(points3d, cams) {
  return cams.map((cam) => {
    const { right, up } = cameraBasisLocal(cam.azimuth, cam.elevation);
    return points3d.map((p) => [
      p[0] * right.x + p[1] * right.y + p[2] * right.z,
      p[0] * up.x + p[1] * up.y + p[2] * up.z,
    ]);
  });
}

// ---------- UI CONTAINERS ----------
const leftPanel = document.getElementById('left-panel');
const rightPanel = document.getElementById('right-panel');
const bottomBar = document.getElementById('bottom-bar');

function renderLbwHtml(lbw) {
  if (!lbw) {
    const needCam = state.cameras.length < 2 || (state.analysis && state.analysis.rank < 3);
    const msg = needCam
      ? 'Need 2+ non-parallel cameras (Rank 3) to recover depth and predict LBW.'
      : 'Press BOWL or LBW Review to predict stump impact from the reconstructed 3D path.';
    return `<div style="color:#94a3b8;font-size:10px;line-height:1.4">${msg}</div>`;
  }
  const wCls = lbw.wickets === 'HITTING' ? 'hit' : lbw.wickets === "UMPIRE'S CALL" ? 'ump' : 'miss';
  const dec = (lbw.decision || 'NOT OUT').toUpperCase();
  const dCls = dec === 'OUT' ? 'out' : dec === "UMPIRE'S CALL" ? 'ump' : 'notout';
  const pCls = lbw.pitching === 'Outside Leg' ? 'hit' : lbw.pitching === 'Outside Off' ? 'ump' : 'miss';
  const pOff = lbw.pitchOffsetCm !== undefined ? ` (${lbw.pitchOffsetCm >= 0 ? '+' : ''}${lbw.pitchOffsetCm} cm)` : '';
  const iOff = lbw.impactOffsetCm !== undefined ? ` (${lbw.impactOffsetCm >= 0 ? '+' : ''}${lbw.impactOffsetCm} cm)` : '';
  const batNote = state.delivery?.batHit
    ? `<div class="lbw-reason" style="color:#fbbf24">Bat contact detected — projecting pre-bat trajectory to stumps</div>`
    : '';
  const reasonLine = lbw.reason ? `<div class="lbw-reason">${lbw.reason}</div>` : '';
  return `
    <div class="lbw-card">
      <div class="lbw-item">PITCHING<strong class="${pCls}">${lbw.pitching}${pOff}</strong></div>
      <div class="lbw-item">IMPACT<strong>${lbw.impact || 'IN LINE'}${iOff}</strong></div>
      <div class="lbw-item">WICKETS<strong class="${wCls}">${lbw.wickets}</strong></div>
      <div class="lbw-item">STUMPS<strong style="font-size:9.5px">${lbw.detail}</strong></div>
      <div class="lbw-decision ${dCls}">${dec}</div>
      ${reasonLine}
      ${batNote}
    </div>
    <button id="btn-replay-drs" class="mini-btn" style="width:100%;margin-top:6px;padding:4px 8px">↻ Replay DRS Angles</button>
  `;
}

function buildLeftPanel() {
  const selCam = state.cameras[Math.min(state.selectedCamIdx, state.cameras.length - 1)];

  leftPanel.innerHTML = `
    <div class="panel-section">
      <div class="section-title">
        <span>Tracking Cameras (${state.cameras.length}/4)</span>
        <button id="btn-make-parallel" class="mini-btn" title="Align Cam 2 with Cam 1 to show Nullity stays 1">Demo Parallel</button>
      </div>

      <div class="grid-4">
        ${[1, 2, 3, 4].map((n) => `
          <button class="pill-btn ${state.cameras.length === n ? 'active' : ''}" data-camcount="${n}">${n} Cam${n > 1 ? 's' : ''}</button>
        `).join('')}
      </div>

      <div class="control-row">
        <div class="control-label"><span>Edit Camera</span></div>
        <select id="sel-edit-cam">
          ${state.cameras.map((c, i) => `<option value="${i}" ${i === state.selectedCamIdx ? 'selected' : ''}>${c.name}</option>`).join('')}
        </select>
      </div>

      <div class="control-row">
        <div class="control-label"><span>Azimuth</span><span class="val" id="val-cam-az">${Math.round(selCam.azimuth)}°</span></div>
        <input type="range" id="rng-cam-az" min="-180" max="180" step="1" value="${selCam.azimuth}" />
      </div>
      <div class="control-row">
        <div class="control-label"><span>Elevation</span><span class="val" id="val-cam-el">${Math.round(selCam.elevation)}°</span></div>
        <input type="range" id="rng-cam-el" min="-10" max="85" step="1" value="${selCam.elevation}" />
      </div>

      <div class="control-row">
        <div class="control-label"><span>2D Noise (σ)</span><span class="val" id="val-noise">${(state.noiseStd * 100).toFixed(1)} cm</span></div>
        <input type="range" id="rng-noise" min="0" max="0.20" step="0.005" value="${state.noiseStd}" />
      </div>

      <label class="toggle-line">
        <input type="checkbox" id="chk-los" ${state.showLinesOfSight ? 'checked' : ''} />
        <span>Show Null-Space Lines of Sight</span>
      </label>
    </div>

    <div class="panel-section">
      <div class="section-title">
        <span>2D Camera Views</span>
        <button id="btn-clear-ray" class="mini-btn" style="padding:1px 6px;font-size:9px">Clear Ray</button>
      </div>
      <div style="font-size:10px;color:#94a3b8">Click any point in a 2D view to draw its full 3D preimage line (null space).</div>
      <div id="cam-views-container" class="cam-views-grid"></div>
    </div>

    <div class="panel-section">
      <div class="section-title"><span>RMSE vs # Cameras (lstsq)</span></div>
      <div id="error-chart-container"></div>
    </div>
  `;

  leftPanel.querySelectorAll('[data-camcount]').forEach((b) => {
    b.addEventListener('click', () => setCameraCount(Number(b.dataset.camcount)));
  });

  leftPanel.querySelector('#btn-make-parallel').addEventListener('click', () => {
    if (state.cameras.length < 2) {
      state.cameras.push({ ...EXTRA_CAM_PRESETS[1] });
    }
    state.cameras[1].azimuth = state.cameras[0].azimuth;
    state.cameras[1].elevation = state.cameras[0].elevation;
    state.selectedCamIdx = 1;
    buildLeftPanel();
    refreshCameraRays();
    refreshTrackingMath();
  });

  leftPanel.querySelector('#sel-edit-cam').addEventListener('change', (e) => {
    state.selectedCamIdx = Number(e.target.value);
    buildLeftPanel();
  });

  const azRng = leftPanel.querySelector('#rng-cam-az');
  const elRng = leftPanel.querySelector('#rng-cam-el');
  const azVal = leftPanel.querySelector('#val-cam-az');
  const elVal = leftPanel.querySelector('#val-cam-el');

  const onAngleChange = () => {
    const cam = state.cameras[state.selectedCamIdx];
    cam.azimuth = Number(azRng.value);
    cam.elevation = Number(elRng.value);
    azVal.textContent = `${Math.round(cam.azimuth)}°`;
    elVal.textContent = `${Math.round(cam.elevation)}°`;
    refreshCameraRays();
    scheduleTrackingMath();
  };
  azRng.addEventListener('input', onAngleChange);
  elRng.addEventListener('input', onAngleChange);

  const noiseRng = leftPanel.querySelector('#rng-noise');
  const noiseVal = leftPanel.querySelector('#val-noise');
  noiseRng.addEventListener('input', () => {
    state.noiseStd = Number(noiseRng.value);
    noiseVal.textContent = `${(state.noiseStd * 100).toFixed(1)} cm`;
    scheduleTrackingMath();
  });

  leftPanel.querySelector('#chk-los').addEventListener('change', (e) => {
    state.showLinesOfSight = e.target.checked;
    overlay.setShowLinesOfSight(state.showLinesOfSight);
  });

  leftPanel.querySelector('#btn-clear-ray').addEventListener('click', () => {
    overlay.clearClickedRay();
  });

  renderErrorChart(leftPanel.querySelector('#error-chart-container'), state.errorCurve);
  refresh2DViews();
}

function buildRightPanel() {
  rightPanel.innerHTML = `
    <div class="panel-section">
      <div class="section-title"><span>Module 4 · Linear Algebra Live</span></div>
      <div id="math-container"></div>
    </div>
  `;
  renderMathPanel(rightPanel.querySelector('#math-container'), state.analysis, state.reconstruction);
}

function buildBottomBar() {
  bottomBar.innerHTML = `
    <button id="btn-bowl" class="action-btn primary">▶ BOWL</button>
    <button id="btn-lbw-review" class="action-btn lbw" title="Run accurate LBW Review using the reconstructed 3D path">LBW Review</button>
    <button id="btn-replay" class="action-btn secondary">Replay</button>
    <button id="btn-pause" class="action-btn secondary">${state.paused ? 'Play' : 'Pause'}</button>
    <button id="btn-reset" class="action-btn secondary">Reset</button>

    <div class="bar-divider"></div>

    <div class="inline-ctrl">
      <span>Speed</span>
      <input type="range" id="rng-speed" min="80" max="150" step="1" value="${state.speedKmh}" style="width:74px" />
      <span id="val-speed" class="mono">${state.speedKmh}</span>
    </div>

    <select id="sel-line" title="Ball Line">
      <option value="off" ${state.line === 'off' ? 'selected' : ''}>Off</option>
      <option value="middle" ${state.line === 'middle' ? 'selected' : ''}>Middle</option>
      <option value="leg" ${state.line === 'leg' ? 'selected' : ''}>Leg</option>
      <option value="outside-leg" ${state.line === 'outside-leg' ? 'selected' : ''}>Outside Leg</option>
    </select>

    <select id="sel-shot" title="Batsman Shot">
      <option value="auto" ${state.shotType === 'auto' ? 'selected' : ''}>Shot: Auto</option>
      <option value="drive" ${state.shotType === 'drive' ? 'selected' : ''}>Drive (4)</option>
      <option value="loft" ${state.shotType === 'loft' ? 'selected' : ''}>Loft (6)</option>
      <option value="pull" ${state.shotType === 'pull' ? 'selected' : ''}>Pull (4/6)</option>
      <option value="defend" ${state.shotType === 'defend' ? 'selected' : ''}>Defend</option>
      <option value="miss" ${state.shotType === 'miss' ? 'selected' : ''}>Miss (LBW)</option>
    </select>

    <select id="sel-slowmo" title="Playback Speed">
      <option value="1" ${state.slowMo === 1 ? 'selected' : ''}>1.0×</option>
      <option value="0.5" ${state.slowMo === 0.5 ? 'selected' : ''}>0.5×</option>
      <option value="0.25" ${state.slowMo === 0.25 ? 'selected' : ''}>0.25×</option>
    </select>

    <div class="scrubber-wrap">
      <span id="time-readout" class="mono" style="font-size:10px;color:#94a3b8;min-width:34px">0.00s</span>
      <input type="range" id="rng-scrub" min="0" max="1" step="0.005" value="0" />
    </div>

    <div class="bar-divider"></div>

    <div class="preset-strip">
      ${VIEW_PRESETS.map((id) => `
        <button class="pill-btn ${camCtrl.activePreset === id ? 'active' : ''}" data-preset="${id}">${CAMERA_PRESETS[id].label}</button>
      `).join('')}
    </div>
  `;

  bottomBar.querySelector('#btn-bowl').addEventListener('click', startDelivery);
  bottomBar.querySelector('#btn-lbw-review').addEventListener('click', takeLbwReview);
  bottomBar.querySelector('#btn-replay').addEventListener('click', startReplay);
  bottomBar.querySelector('#btn-reset').addEventListener('click', resetScene);
  bottomBar.querySelector('#btn-pause').addEventListener('click', () => {
    state.paused = !state.paused;
    bottomBar.querySelector('#btn-pause').textContent = state.paused ? 'Play' : 'Pause';
  });

  const spRng = bottomBar.querySelector('#rng-speed');
  const spVal = bottomBar.querySelector('#val-speed');
  spRng.addEventListener('input', () => {
    state.speedKmh = Number(spRng.value);
    spVal.textContent = String(state.speedKmh);
  });

  bottomBar.querySelector('#sel-line').addEventListener('change', (e) => {
    state.line = e.target.value;
  });
  bottomBar.querySelector('#sel-shot').addEventListener('change', (e) => {
    state.shotType = e.target.value;
  });
  bottomBar.querySelector('#sel-slowmo').addEventListener('change', (e) => {
    state.slowMo = Number(e.target.value);
  });

  bottomBar.querySelector('#rng-scrub').addEventListener('input', (e) => {
    if (!state.delivery) return;
    state.paused = true;
    bottomBar.querySelector('#btn-pause').textContent = 'Play';
    state.phase = 'ball';
    state.simTime = Number(e.target.value) * state.delivery.duration;
    applyFrameAtTime(state.simTime, 0.016);
  });

  bottomBar.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      camCtrl.setPreset(btn.dataset.preset);
      bottomBar.querySelectorAll('[data-preset]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });
}

// Top-bar Math panel toggle & LBW modal close button
// Wire live commentary subtitle strip directly to sound engine!
let commTimer = null;
sound.onCaption((text) => {
  const bar = document.getElementById('commentary-bar');
  const txt = document.getElementById('commentary-text');
  if (!bar || !txt) return;
  txt.textContent = text;
  bar.classList.remove('hidden');
  if (commTimer) clearTimeout(commTimer);
  commTimer = setTimeout(() => bar.classList.add('hidden'), 4200);
});

// Unlock browser audio cleanly on the very first click anywhere on the page!
window.addEventListener('pointerdown', () => sound.ensureContext(), { once: true });

document.getElementById('btn-test-four')?.addEventListener('click', () => {
  sound.ensureContext();
  sound.playFour();
});

document.getElementById('btn-test-six')?.addEventListener('click', () => {
  sound.ensureContext();
  sound.playSixer();
});

// ---------- REAL-LIFE PITCH & LIVE WEATHER REPORT ----------
async function openReportModal(venueId = state.activeVenueId) {
  state.activeVenueId = venueId;
  const modal = document.getElementById('report-modal');
  const body = document.getElementById('report-modal-body');
  modal.classList.remove('hidden');
  body.innerHTML = `<div style="color:#94a3b8;font-size:11px">Fetching live weather &amp; pitch conditions…</div>`;

  const report = await fetchLiveWeather(venueId);
  state.matchReport = report;
  const { venue, weather, swingFactor, swingLabel, windX } = report;
  const badge = weather.isLive
    ? `<span class="live-pill">LIVE WEATHER</span>`
    : `<span class="live-pill offline">ESTIMATED</span>`;

  body.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
      <select id="sel-report-venue" style="flex:1">
        ${VENUES.map((v) => `<option value="${v.id}" ${v.id === venue.id ? 'selected' : ''}>${v.name}</option>`).join('')}
      </select>
      ${badge}
    </div>
    <div class="report-grid">
      <div class="report-stat">CONDITION<strong>${weather.condition}</strong></div>
      <div class="report-stat">TEMP / HUMIDITY<strong>${weather.tempC}°C · ${weather.humidity}%</strong></div>
      <div class="report-stat">WIND<strong>${weather.windKmh} km/h (${windX >= 0 ? '+' : ''}${windX} m/s)</strong></div>
      <div class="report-stat">RAIN / CLOUDS<strong>${weather.rainPct}% · ${weather.cloudPct}%</strong></div>
      <div class="report-stat">SURFACE<strong>${venue.surface}</strong></div>
      <div class="report-stat">BOUNCE<strong>${venue.bounceRating}</strong></div>
      <div class="report-stat">GRASS<strong>${venue.grassCover}</strong></div>
      <div class="report-stat">PAR SCORE<strong>${venue.parScore}</strong></div>
    </div>
    <div class="report-note"><strong>Swing &amp; Turn:</strong> ${swingLabel} (factor ${swingFactor}) · ${venue.turnRating}.<br/><strong>Toss:</strong> ${venue.tossAdvice}</div>
    <div style="display:flex;gap:6px">
      <button id="btn-speak-report" class="action-btn primary" style="flex:1;padding:6px 10px;font-size:11px">🎙 Speak Report</button>
      <button id="btn-apply-weather" class="action-btn secondary" style="padding:6px 10px;font-size:11px">Apply to Physics</button>
    </div>
  `;

  body.querySelector('#sel-report-venue').addEventListener('change', (e) => openReportModal(e.target.value));
  body.querySelector('#btn-speak-report').addEventListener('click', () => {
    sound.ensureContext();
    sound.playReport(report.spokenText);
  });
  body.querySelector('#btn-apply-weather').addEventListener('click', () => {
    showToast(`Applied ${venue.name}: swing ${swingFactor}, wind ${windX} m/s, grip ${venue.pitchGrip}`);
  });
}

document.getElementById('btn-pitch-report')?.addEventListener('click', () => openReportModal(state.activeVenueId));
document.getElementById('btn-close-report')?.addEventListener('click', () => {
  document.getElementById('report-modal')?.classList.add('hidden');
});

// Top-bar Sound toggle & Math panel toggle
document.getElementById('btn-toggle-sound')?.addEventListener('click', (e) => {
  state.soundEnabled = !state.soundEnabled;
  sound.setEnabled(state.soundEnabled);
  e.target.textContent = state.soundEnabled ? 'Sound ON' : 'Muted';
  e.target.classList.toggle('active', state.soundEnabled);
});

document.getElementById('btn-toggle-math').addEventListener('click', (e) => {
  state.showMath = !state.showMath;
  rightPanel.classList.toggle('hidden', !state.showMath);
  e.target.classList.toggle('active', state.showMath);
});

/** Smooth linear sub-frame interpolation along any 3D polyline for silky DRS slow-motion. */
function samplePolyline(pts, frac) {
  if (!pts || !pts.length) return { pos: [0, 0, 0], idx: 0 };
  if (pts.length === 1) return { pos: pts[0], idx: 0 };
  const f = Math.max(0, Math.min(1, frac)) * (pts.length - 1);
  const i0 = Math.floor(f);
  const i1 = Math.min(pts.length - 1, i0 + 1);
  const a = f - i0;
  return {
    pos: [
      pts[i0][0] + (pts[i1][0] - pts[i0][0]) * a,
      pts[i0][1] + (pts[i1][1] - pts[i0][1]) * a,
      pts[i0][2] + (pts[i1][2] - pts[i0][2]) * a,
    ],
    idx: i0,
  };
}

let reviewState = null;

function closeLbwModal() {
  reviewState = null;
  if (state.phase === 'lbw-review') state.phase = 'done';
  document.getElementById('lbw-review-modal')?.classList.add('hidden');
  overlay.setDrsMatVisible(false);
  overlay.setLbwProjection(null, 0);
  overlay.setPadImpactMarker(null);
}
document.getElementById('btn-close-lbw').addEventListener('click', closeLbwModal);

/**
 * Dedicated Real-Life 5-Angle Hawk-Eye DRS LBW Review:
 *  - Requires Rank 3 (2+ non-parallel cameras)
 *  - Runs fresh /lbw prediction ONLY when user clicks LBW Review
 *  - Replays the ACTUAL 3D ball smoothly with 5 broadcast camera angles:
 *      1. RELEASE & FLIGHT  (over bowler's shoulder)
 *      2. TOP-DOWN PITCHING (directly overhead vs DRS corridor mat)
 *      3. SIDE-ON IMPACT    (low square-leg angle at popping crease)
 *      4. STUMP LINE        (down the wicket corridor into wireframe stumps)
 *      5. OPPOSITE CLOSE-UP (reverse stump angle for final verdict verification)
 */
async function takeLbwReview() {
  if (!state.analysis || state.analysis.rank < 3) {
    showToast('Need 2+ non-parallel cameras (Rank 3) to take LBW Review!');
    return;
  }
  if (state.analysis.geometryQuality === 'weak') {
    showToast(`⚠ Weak camera angle (${state.analysis.minPairAngleDeg?.toFixed(1)}°, cond=${state.analysis.conditionNumber?.toFixed(1)}) — depth accuracy reduced`);
  }
  if (!state.delivery || !state.reconstruction) {
    showToast('Bowl a delivery first, then click LBW Review!');
    return;
  }

  closeLbwModal();
  const d = state.delivery;
  const estPts = state.reconstruction.estimatedPoints;
  const impactPt = d.padImpactPoint || d.batHitPoint || d.stumpHitPoint || null;

  let lbw;
  try {
    lbw = await api.predictLbw(
      estPts,
      d.trackingTimes,
      d.bouncePoint ? d.bounceIndex : null,
      STUMPS_Z,
      impactPt,
    );
  } catch (err) {
    showToast(`LBW Review failed: ${err.message || 'Backend offline'}`);
    return;
  }

  state.lbw = lbw;
  state.paused = false;
  bottomBar.querySelector('#btn-pause').textContent = 'Pause';

  // Build crisp smooth replay segments: actual tracked flight -> regularized DRS projection
  const trackedPts = d.trackingPoints && d.trackingPoints.length >= 4 ? d.trackingPoints : estPts;
  const bIdx = lbw.pitching === 'Full Toss'
    ? Math.max(1, Math.floor(trackedPts.length * 0.55))
    : Math.max(1, Math.min(lbw.bounceIndex ?? 1, trackedPts.length - 1));
  const preBouncePts = trackedPts.slice(0, bIdx + 1);
  const projPts = lbw.projectedPath || [];

  reviewState = {
    lbw,
    elapsed: 0,
    totalDuration: 7.5,
    stepShown: 0,
    puffTriggered: false,
    preBouncePts,
    trackedPts,
    projPts,
    bIdx,
    bouncePt: lbw.bouncePoint || d.bouncePoint || trackedPts[bIdx],
    padPt: lbw.padImpactPoint || impactPt || trackedPts[trackedPts.length - 1],
  };

  // Reset visuals cleanly for the DRS replay — ball starts right at bowler release!
  players.resetPoses(state.bowlerType);
  players.bowl();
  overlay.setTrueTrail([]);
  overlay.setReconstructedPath([]);
  overlay.setLbwProjection(null, 0);
  overlay.setBounceMarker(null);
  overlay.setPadImpactMarker(null);
  overlay.setDrsMatVisible(true);
  overlay.setBallPosition(trackedPts[0], 220, 0.016);

  const modal = document.getElementById('lbw-review-modal');
  const tag = document.getElementById('lbw-angle-tag');
  const body = document.getElementById('lbw-modal-body');
  modal.classList.remove('hidden');

  tag.textContent = '1/5 · RELEASE & FLIGHT';
  body.innerHTML = `
    <div class="lbw-card">
      <div class="lbw-item">PITCHING<strong>TRACKING…</strong></div>
      <div class="lbw-item">IMPACT<strong>—</strong></div>
      <div class="lbw-item">WICKETS<strong>—</strong></div>
      <div class="lbw-item">STUMPS<strong>—</strong></div>
    </div>
  `;
  camCtrl.setFollowGoal([0.52, 2.35, 11.8], [0, 0.65, -4.5], 0.16);
  state.phase = 'lbw-review';
}

function updateLbwReviewFrame(rawDt) {
  if (!reviewState) return;
  const rs = reviewState;
  const { lbw, trackedPts, projPts, preBouncePts, bouncePt, padPt, bIdx } = rs;
  rs.elapsed = Math.min(rs.totalDuration, rs.elapsed + rawDt);
  const t = rs.elapsed;

  const tag = document.getElementById('lbw-angle-tag');
  const body = document.getElementById('lbw-modal-body');
  const pCls = lbw.pitching === 'Outside Leg' ? 'hit' : lbw.pitching === 'Outside Off' ? 'ump' : 'miss';

  // Angle 1 (0.0 -> 1.25s): BOWLER'S END RELEASE & INITIAL FLIGHT
  if (t < 1.25) {
    const f = Math.min(1, t / 1.15);
    const { pos, idx } = samplePolyline(preBouncePts, f * 0.65);
    overlay.setBallPosition(pos, 260, rawDt);
    overlay.updateLiveTrail(preBouncePts.slice(0, idx + 1).concat([pos]), idx + 1, 0x38bdf8, 0.032);
    overlay.updateCamerasAndRays(state.cameras, pos);
    players.updateDuringBall(0.14 * f, state.delivery, pos, clock.elapsedTime);
    return;
  }

  // Angle 2 (1.25 -> 2.65s): TOP-DOWN OVERHEAD — PITCHING CHECK
  if (t < 2.65) {
    if (rs.stepShown < 2) {
      rs.stepShown = 2;
      tag.textContent = '2/5 · TOP-DOWN · PITCHING';
      camCtrl.setFollowGoal([0.15, 13.5, -4.1], [0, 0, -4.6], 0.16);
    }
    const f = Math.min(1, (t - 1.25) / 1.15);
    const { pos, idx } = samplePolyline(preBouncePts, 0.65 + 0.35 * f);
    overlay.setBallPosition(pos, 240, rawDt);
    overlay.updateLiveTrail(preBouncePts.slice(0, idx + 1).concat([pos]), idx + 1, 0x38bdf8, 0.032);
    overlay.updateCamerasAndRays(state.cameras, pos);
    players.updateDuringBall(0.14 + 0.10 * f, state.delivery, pos, clock.elapsedTime);

    if (f >= 0.85 && !rs.puffTriggered) {
      rs.puffTriggered = true;
      if (lbw.pitching !== 'Full Toss') {
        overlay.setBounceMarker(bouncePt);
        overlay.triggerBouncePuff(bouncePt);
      }
      body.innerHTML = `
        <div class="lbw-card">
          <div class="lbw-item">PITCHING<strong class="${pCls}">${lbw.pitching}</strong></div>
          <div class="lbw-item">OFFSET<strong>${lbw.pitchOffsetCm >= 0 ? '+' : ''}${lbw.pitchOffsetCm} cm</strong></div>
          <div class="lbw-item">IMPACT<strong>CHECKING…</strong></div>
          <div class="lbw-item">WICKETS<strong>—</strong></div>
        </div>
      `;
    }
    return;
  }

  // Angle 3 (2.65 -> 4.15s): LOW SIDE-ON — PAD / CREASE IMPACT
  if (t < 4.15) {
    if (rs.stepShown < 3) {
      rs.stepShown = 3;
      tag.textContent = '3/5 · SIDE-ON · IMPACT';
      camCtrl.setFollowGoal([7.8, 1.32, -8.2], [0, 0.52, -8.85], 0.16);
      if (lbw.pitching !== 'Full Toss') overlay.setBounceMarker(bouncePt);
    }
    const f = Math.min(1, (t - 2.65) / 1.15);
    const postBounceTracked = trackedPts.slice(bIdx);
    const { pos, idx } = samplePolyline(postBounceTracked, f);
    const fullTrail = preBouncePts.concat(postBounceTracked.slice(0, idx + 1), [pos]);
    overlay.setBallPosition(pos, 240, rawDt);
    overlay.updateLiveTrail(fullTrail, fullTrail.length - 1, 0x38bdf8, 0.032);
    overlay.updateCamerasAndRays(state.cameras, pos);
    players.updateDuringBall(0.24 + 0.24 * f, state.delivery, pos, clock.elapsedTime);

    if (f >= 0.85 && rs.stepShown < 4) {
      rs.stepShown = 4;
      overlay.setPadImpactMarker(padPt);
      body.innerHTML = `
        <div class="lbw-card">
          <div class="lbw-item">PITCHING<strong class="${pCls}">${lbw.pitching}</strong></div>
          <div class="lbw-item">IMPACT<strong>${lbw.impact}</strong></div>
          <div class="lbw-item">WICKETS<strong>PROJECTING…</strong></div>
          <div class="lbw-item">STUMPS<strong>—</strong></div>
        </div>
      `;
    }
    return;
  }

  // Angle 4 (4.15 -> 5.90s): STUMP CORRIDOR — PROJECTED PATH TO WICKETS
  if (t < 5.90) {
    if (rs.stepShown < 5) {
      rs.stepShown = 5;
      tag.textContent = '4/5 · STUMP LINE · WICKETS';
      camCtrl.setFollowGoal([0.36, 1.15, -3.1], [0, 0.36, STUMPS_Z], 0.15);
      overlay.setPadImpactMarker(padPt);
      overlay.updateLiveTrail(trackedPts, trackedPts.length - 1, 0x38bdf8, 0.032);
    }
    const f = Math.min(1, (t - 4.15) / 1.35);
    if (projPts.length >= 2) {
      const { pos } = samplePolyline(projPts, f);
      overlay.setBallPosition(pos, 190, rawDt);
      overlay.updateCamerasAndRays(state.cameras, pos);
      overlay.setLbwProjection(lbw, Math.max(0.06, f));
    }
    if (f >= 0.90 && rs.stepShown < 6) {
      rs.stepShown = 6;
      body.innerHTML = renderLbwHtml(lbw);
      document.getElementById('btn-replay-drs')?.addEventListener('click', takeLbwReview);
      const dec = (lbw.decision || 'NOT OUT').toUpperCase();
      const sig = dec === 'OUT' ? 'OUT' : dec === "UMPIRE'S CALL" ? 'UMPIRES_CALL' : 'NOT_OUT';
      players.postBallTime = 0.01;
      players.triggerUmpireSignal(sig, 0);
      sound.playUmpireDecision(dec);
      players.lastDelivery = { outcome: sig === 'OUT' ? 'WICKET' : 'LBW APPEAL' };
    }
    return;
  }

  // Angle 5 (5.90 -> 7.50s): UMPIRE SIGNAL VIEW — raised INDEX FINGER for OUT or NOT OUT head-shake!
  if (rs.stepShown < 7) {
    rs.stepShown = 7;
    tag.textContent = '5/5 · UMPIRE SIGNAL · VERDICT';
    camCtrl.setFollowGoal([1.75, 2.05, 8.8], [0, 1.32, 12.6], 0.10);
    overlay.setLbwProjection(lbw, 1.0);
  }
  players.updatePostBall(rawDt, clock.elapsedTime);
}

// ---------- HELPERS ----------
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2200);
}

function setCameraCount(count) {
  const n = Math.max(1, Math.min(4, count));
  while (state.cameras.length < n) {
    state.cameras.push({ ...EXTRA_CAM_PRESETS[state.cameras.length] });
  }
  while (state.cameras.length > n) {
    state.cameras.pop();
  }
  state.selectedCamIdx = Math.min(state.selectedCamIdx, state.cameras.length - 1);
  // Instant synchronous preview so Rank-Nullity banner NEVER lags even for a frame!
  if (state.cameras.length === 1) {
    document.getElementById('rn-banner').className = 'rn-banner rank-2';
    document.getElementById('rn-equation').textContent = 'Rank 2 + Nullity 1 = 3';
    document.getElementById('rn-status').textContent = 'DEPTH LOST';
  }
  buildLeftPanel();
  refreshCameraRays();
  refreshTrackingMath();
}

function setBackendBadge(mode) {
  const badge = document.getElementById('backend-badge');
  const text = document.getElementById('backend-text');
  if (!badge || !text) return;
  if (mode === 'backend' || mode === true) {
    badge.className = 'backend-badge online';
    text.textContent = 'NumPy API Live';
  } else if (mode === 'local') {
    badge.className = 'backend-badge online';
    text.textContent = 'Local Math Active';
    badge.title = 'FastAPI (:8000) not running — using exact built-in SVD / Rank-Nullity / lstsq fallback!';
  } else {
    badge.className = 'backend-badge offline';
    text.textContent = 'API Offline';
  }
}

function updateRankBanner() {
  if (!state.analysis) return;
  const { rank, rankNullityCheck, hasParallelWarning, geometryQuality, warningMessage } = state.analysis;
  const banner = document.getElementById('rn-banner');
  const warnEl = document.getElementById('parallel-warning');

  if (rank < 3) {
    banner.className = 'rn-banner rank-2';
    document.getElementById('rn-status').textContent = 'DEPTH LOST';
  } else if (geometryQuality === 'weak') {
    banner.className = 'rn-banner rank-3-weak';
    document.getElementById('rn-status').textContent = 'WEAK · HIGH ERROR';
  } else {
    banner.className = 'rn-banner rank-3';
    document.getElementById('rn-status').textContent = '3D RECOVERED';
  }
  document.getElementById('rn-equation').textContent = rankNullityCheck.equation;

  if (warnEl) {
    warnEl.classList.toggle('hidden', !hasParallelWarning);
    if (hasParallelWarning && warningMessage) {
      warnEl.innerHTML = `⚠ ${warningMessage}`;
    }
  }
}

function refreshCameraRays() {
  const bp = overlay.ballMesh.position;
  overlay.updateCamerasAndRays(state.cameras, [bp.x, bp.y, bp.z]);
  refresh2DViews();
}

function refresh2DViews() {
  const container = leftPanel.querySelector('#cam-views-container');
  if (!container) return;
  const trailPts = state.delivery ? state.delivery.trackingPoints : [];
  const bp = [overlay.ballMesh.position.x, overlay.ballMesh.position.y, overlay.ballMesh.position.z];
  render2DCameraViews(container, state.cameras, trailPts, bp, (camIdx, u, v) => {
    const cam = state.cameras[camIdx];
    const col = CAM_COLORS[camIdx % CAM_COLORS.length];
    overlay.showClickedNullSpaceLine(cam, u, v, col);
    showToast(`Drew 3D Null-Space Line from ${cam.name} at (${u.toFixed(1)}, ${v.toFixed(1)})`);
  });
}

// ---------- FASTAPI LINEAR ALGEBRA CALLS ----------
let mathTimer = null;
function scheduleTrackingMath() {
  if (mathTimer) clearTimeout(mathTimer);
  mathTimer = setTimeout(refreshTrackingMath, 90);
}

async function refreshTrackingMath() {
  try {
    const analysis = await api.analyzeCameras(state.cameras);
    state.analysis = analysis;
    setBackendBadge(analysis.source === 'local' ? 'local' : 'backend');
    updateRankBanner();

    if (state.delivery && state.delivery.trackingPoints.length >= 4) {
      const truth = state.delivery.trackingPoints;
      const obs = computeObservations2D(truth, state.cameras);
      const rec = await api.reconstruct(state.cameras, obs, truth, state.noiseStd, 42);
      state.reconstruction = rec;
      // Show reconstructed cyan dots only after delivery completes (no early ball line!)
      if (state.phase === 'done') {
        overlay.setReconstructedPath(rec.estimatedPoints, rec.rank);
      } else {
        overlay.setReconstructedPath([]);
      }

      const chartCams = state.cameras.length >= 4
        ? state.cameras
        : [...state.cameras, ...EXTRA_CAM_PRESETS.slice(state.cameras.length)];
      const curveRes = await api.errorCurve(chartCams, truth, state.noiseStd, 8, 42);
      state.errorCurve = curveRes.curve;
    }

    const mathEl = rightPanel.querySelector('#math-container');
    if (mathEl) renderMathPanel(mathEl, state.analysis, state.reconstruction);
    const chartEl = leftPanel.querySelector('#error-chart-container');
    if (chartEl) renderErrorChart(chartEl, state.errorCurve);
  } catch (err) {
    setBackendBadge(false);
    console.warn('FastAPI backend error:', err.message);
  }
}

// ---------- DELIVERY PLAYBACK ----------
function startDelivery() {
  sound.ensureContext();
  closeLbwModal();
  overlay.clearClickedRay();
  state.paused = false;
  state.playedRelease = false;
  state.playedBounce = false;
  state.playedBat = false;
  state.playedPad = false;
  state.playedStumps = false;
  bottomBar.querySelector('#btn-pause').textContent = 'Pause';

  // Automatically derive bowler style from speed slider (spin < 105 km/h -> keeper stands UP!)
  const bowlerType = state.speedKmh < 105 ? 'leg-spin' : state.speedKmh < 126 ? 'medium' : 'fast';
  state.bowlerType = bowlerType;
  const isSpin = bowlerType === 'leg-spin' || bowlerType === 'off-spin';

  const delivery = simulateDelivery(
    {
      bowlerType,
      speedKmh: state.speedKmh,
      line: state.line,
      length: state.length,
      releaseHeight: isSpin ? 2.02 : 2.06,
      swing: state.matchReport ? state.matchReport.swingFactor : (isSpin ? 0.04 : 0.25),
      spinRpm: isSpin ? 2150 : 120,
      spinAxisDeg: isSpin ? 180 : 90,
      pitchGrip: state.matchReport ? state.matchReport.venue.pitchGrip : (isSpin ? 0.88 : 0.35),
      windX: state.matchReport ? state.matchReport.windX : 0,
      windZ: 0,
      airResistance: state.airResistance,
    },
    {
      bowlerHand: 'R',
      batsmanHand: 'R',
      shotType: state.shotType,
      forceEvent: state.shotType === 'miss' ? 'lbw' : null,
    },
  );

  state.delivery = delivery;
  state.lbw = null;
  state.bounceShown = false;
  players.resetPoses(bowlerType);
  players.bowl();
  // Play the real shared pre-delivery commentary build-up clip (`buildup.mp3`) on run-up!
  if (state.soundEnabled) sound.playBuildup();
  state.phase = 'runup';
  state.runupProgress = 0;
  state.simTime = 0;

  // Hide all trails/markers until the ball is actually bowled & bounces (NO early red line!)
  overlay.setBallPosition(delivery.releasePos, isSpin ? 2150 : 120, 0.016);
  overlay.setTrueTrail([]);
  overlay.setReconstructedPath([]);
  overlay.setLbwProjection(null, 0);
  overlay.setBounceMarker(null);
  overlay.setPadImpactMarker(null);
  overlay.setShowGhost(false);

  refreshCameraRays();
  refreshTrackingMath();
}

function startReplay() {
  if (!state.delivery) {
    startDelivery();
    return;
  }
  closeLbwModal();
  state.bounceShown = false;
  players.resetPoses(state.bowlerType);
  players.bowl();
  overlay.setTrueTrail([]);
  overlay.setReconstructedPath([]);
  overlay.setBounceMarker(null);
  state.phase = 'runup';
  state.runupProgress = 0;
  state.simTime = 0;
  state.paused = false;
  bottomBar.querySelector('#btn-pause').textContent = 'Pause';
}

function resetScene() {
  closeLbwModal();
  players.resetPoses(state.bowlerType);
  state.phase = 'idle';
  state.delivery = null;
  state.simTime = 0;
  state.paused = false;
  state.bounceShown = false;
  state.reconstruction = null;
  state.errorCurve = null;
  state.lbw = null;
  overlay.setTrueTrail([]);
  overlay.setReconstructedPath([]);
  overlay.setLbwProjection(null, 0);
  overlay.setBounceMarker(null);
  overlay.setPadImpactMarker(null);
  overlay.clearClickedRay();
  overlay.setBallPosition([0.36, 2.04, 8.95], 0, 0.016);
  bottomBar.querySelector('#time-readout').textContent = '0.00s';
  bottomBar.querySelector('#rng-scrub').value = '0';
  const mathEl = rightPanel.querySelector('#math-container');
  if (mathEl) renderMathPanel(mathEl, state.analysis, null);
  const chartEl = leftPanel.querySelector('#error-chart-container');
  if (chartEl) renderErrorChart(chartEl, null);
  refreshCameraRays();
}

function applyFrameAtTime(t, dt) {
  const d = state.delivery;
  if (!d) return;
  const frames = d.frames && d.frames.length ? d.frames : null;
  const maxT = frames ? d.duration : (d.trackingTimes[d.trackingTimes.length - 1] || d.duration);

  let pos = null;
  let spinRpm = 120;
  let curIdx = 0;
  if (frames) {
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].t <= t) curIdx = i;
      else break;
    }
    pos = frames[curIdx].pos;
    spinRpm = frames[curIdx].spinRpm || 120;

    // Progressive clean trail drawn strictly behind the live ball (no early red line!)
    const trailPts = frames.map((fr) => fr.pos);
    overlay.updateLiveTrail(trailPts, curIdx, 0xf8fafc, 0.02);

    // Reveal bounce ring, dust puff & play sound ONLY when the ball actually pitches!
    if (frames[curIdx].bounced && d.bouncePoint && !state.bounceShown) {
      state.bounceShown = true;
      overlay.setBounceMarker(d.bouncePoint);
      overlay.triggerBouncePuff(d.bouncePoint);
      sound.playBounce();
    }
    // Bat crack & stumps clatter sounds + immediate umpire signal!
    if (d.batHit && d.batHitTime !== null && t >= d.batHitTime && !state.playedBat) {
      state.playedBat = true;
      if (d.outcome === 'SIX') {
        sound.playSixer();
        players.postBallTime = 0.01;
        players.triggerUmpireSignal('SIX', 0);
      } else if (d.outcome === 'FOUR') {
        sound.playFour();
        players.postBallTime = 0.01;
        players.triggerUmpireSignal('FOUR', 0);
      } else {
        sound.playBatCrack(0.78);
        sound.playShotCommentary(d.resolvedShot || 'defend', d.outcome);
      }
    }
    if (d.padImpact && d.padImpactTime !== null && t >= d.padImpactTime && !state.playedPad) {
      state.playedPad = true;
      sound.playBounce();
      sound.playHowzat();
      showToast('HOWZAT! LBW APPEAL — Click LBW Review!');
    }
    if (d.stumpHit && d.stumpHitTime !== null && t >= d.stumpHitTime && !state.playedStumps) {
      state.playedStumps = true;
      sound.playStumps();
      players.postBallTime = 0.01;
      players.triggerUmpireSignal('OUT', 0);
      sound.playUmpireDecision('OUT', 'bowled');
      showToast('☝ BOWLED! UMPIRE SIGNALS OUT!');
    }
  } else if (d.trackingPoints.length) {
    for (let i = 0; i < d.trackingTimes.length; i++) {
      if (d.trackingTimes[i] <= t) curIdx = i;
      else break;
    }
    pos = d.trackingPoints[curIdx];
    overlay.updateLiveTrail(d.trackingPoints, curIdx, 0xf8fafc, 0.02);
  }
  if (!pos) return;

  overlay.setBallPosition(pos, spinRpm, dt);
  overlay.updateCamerasAndRays(state.cameras, pos);
  players.updateDuringBall(t, d, pos, clock.elapsedTime);

  bottomBar.querySelector('#time-readout').textContent = `${t.toFixed(2)}s`;
  bottomBar.querySelector('#rng-scrub').value = String(maxT > 0 ? Math.min(1, t / maxT) : 0);
  refresh2DViews();
}

// ---------- LOOP ----------
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const rawDt = Math.min(clock.getDelta(), 0.05);
  camCtrl.update();
  overlay.updateEffects(rawDt);
  players.update(rawDt, clock.elapsedTime);

  if (state.phase === 'lbw-review' && !state.paused && reviewState) {
    updateLbwReviewFrame(rawDt);
  } else if (state.phase === 'runup' && !state.paused && state.delivery) {
    const runSpeed = state.bowlerType === 'leg-spin' ? 1.05 : 0.85;
    state.runupProgress += rawDt * runSpeed * Math.max(0.45, state.slowMo);
    if (state.runupProgress >= 1.0) {
      state.runupProgress = 1.0;
      state.phase = 'ball';
      state.simTime = 0;
      if (!state.playedRelease) {
        state.playedRelease = true;
        sound.playRelease();
      }
    }
    players.updateRunUp(Math.min(1.0, state.runupProgress), clock.elapsedTime, state.bowlerType);
    const handPos = players.getBowlerHandPosition();
    overlay.setBallPosition(handPos, 0, rawDt);
    overlay.updateCamerasAndRays(state.cameras, handPos);
  } else if (state.phase === 'ball' && !state.paused && state.delivery) {
    const dt = rawDt * state.slowMo;
    const maxT = state.delivery.duration || (state.delivery.trackingTimes[state.delivery.trackingTimes.length - 1] || 1);
    state.simTime += dt;
    if (state.simTime >= maxT) {
      state.simTime = maxT;
      state.phase = 'done';
      // Reveal lstsq reconstructed points cleanly only after delivery completes
      if (state.reconstruction?.estimatedPoints) {
        overlay.setReconstructedPath(state.reconstruction.estimatedPoints, state.reconstruction.rank);
      }
      // Announce FOUR / SIXER / CAUGHT / DOT with natural crowd roar, commentary & umpire signal!
      const out = state.delivery.outcome;
      if (out === 'FOUR') {
        players.postBallTime = 0.01;
        players.triggerUmpireSignal('FOUR', 0);
        if (!state.playedBat) sound.playFour();
      } else if (out === 'SIX') {
        players.postBallTime = 0.01;
        players.triggerUmpireSignal('SIX', 0);
        if (!state.playedBat) sound.playSixer();
      } else if (out === 'CAUGHT' && !state.playedStumps) {
        state.playedStumps = true;
        players.postBallTime = 0.01;
        players.triggerUmpireSignal('OUT', 0);
        sound.playUmpireDecision('OUT', 'caught');
      } else if (out === 'DOT' || out === 'DOT (CAUGHT WK)') {
        sound.playDotBall();
      } else if (out === 'RUN' && !state.playedBat) {
        sound.playShotCommentary(state.delivery.resolvedShot || 'drive', 'RUN');
      }
    }
    applyFrameAtTime(state.simTime, dt);
  } else if (state.phase === 'done' && !state.paused && state.delivery) {
    players.updatePostBall(rawDt, clock.elapsedTime);
  }

  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT') {
    e.preventDefault();
    startDelivery();
  }
});

// ---------- INIT ----------
buildLeftPanel();
buildRightPanel();
buildBottomBar();
refreshCameraRays();
// Connect to FastAPI immediately so Rank-Nullity & matrices load on open,
// while waiting calmly for the user to click BOWL (no auto-bowling on page load!).
refreshTrackingMath();
animate();
