/**
 * Realistic Articulated Cricket Players & Natural Reactions
 * -------------------------------------------------------
 * Replaces static statue GLBs with fully articulated hierarchical 3D players
 * inspired by the reference gameplay clips (NO mobile-game UI buttons added):
 *   - Striker Batsman (IND blue/orange kit, helmet, pads, gloves, willow bat)
 *   - Non-Striker Batsman (backs up naturally & watches bowler/ball)
 *   - Bowler (AUS green/gold kit; distinct Fast vs Spin run-up, leap, windmill, release, follow-through, appeal)
 *   - Wicketkeeper (stands back for pace, right up to stumps for spin, deep squat, glove track, appeal)
 *   - 2 Umpires (burgundy shirt, cream wide-brim hat; tracks ball, signals FOUR / SIX / OUT / NOT OUT / WIDE)
 *   - 9 Fielders (staggered crouch, walk-in, ball look-at, sprint chase, scoop pickup, catch, throw-back, huddle)
 *
 * Exposes backward-compatible API used by main.js:
 *   bowl(), update(), updateRunUp(), updateDuringBall(), updatePostBall(),
 *   updateIdle(), reset(), resetPoses(), setHands(), setFieldersVisible(),
 *   triggerUmpireSignal(), getBowlerHandPosition()
 */

import * as THREE from 'three';
import { FIELDER_SPOTS, STUMPS_Z } from '../physics/ballPhysics.js';
import { createCricketPlayer } from './rig.js';

const UMPIRE_SPOTS = [
  { name: 'Bowler End Umpire', x: 0.0, z: 12.6, rotY: Math.PI },
  { name: 'Square Leg Umpire', x: 14.0, z: -9.2, rotY: -Math.PI / 2 },
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clamp01 = (x) => clamp(x, 0, 1);
const smooth = (t) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};
const lerp = (a, b, t) => a + (b - a) * clamp01(t);
const range01 = (v, a, b) => clamp01((v - a) / Math.max(1e-5, b - a));

/** Smoothly damp a joint Euler angle without snapping. */
function setRot(obj, x, y, z, alpha = 1) {
  if (!obj) return;
  if (alpha >= 1) {
    obj.rotation.set(x, y, z);
  } else {
    obj.rotation.x += (x - obj.rotation.x) * alpha;
    obj.rotation.y += (y - obj.rotation.y) * alpha;
    obj.rotation.z += (z - obj.rotation.z) * alpha;
  }
}

/** Rotate a player's head smoothly toward a world point (clamped anatomically). */
function lookHeadAtWorld(player, worldX, worldY, worldZ, maxYaw = 1.05, maxPitch = 0.45, alpha = 0.14) {
  if (!player?.head || !player?.root) return;
  const dx = worldX - player.root.position.x;
  const dz = worldZ - player.root.position.z;
  const dy = worldY - 1.58;
  const distH = Math.max(0.25, Math.hypot(dx, dz));
  const worldYaw = Math.atan2(dx, dz);
  let relYaw = worldYaw - player.root.rotation.y - (player.chest?.rotation.y || 0) - (player.spine?.rotation.y || 0);
  // Wrap to [-PI, PI]
  while (relYaw > Math.PI) relYaw -= Math.PI * 2;
  while (relYaw < -Math.PI) relYaw += Math.PI * 2;
  const yaw = clamp(relYaw, -maxYaw, maxYaw);
  const pitch = clamp(-Math.atan2(dy, distH), -maxPitch, maxPitch);
  player.head.rotation.y += (yaw - player.head.rotation.y) * alpha;
  player.head.rotation.x += (pitch - player.head.rotation.x) * alpha;
}

/** Exact kinematic pelvis height so both spiked boots rest flush on the grass (y = 0). */
function crouchedPelvisY(hipAngleRad, kneeAngleRad = null) {
  const h = Math.abs(hipAngleRad);
  const k = kneeAngleRad !== null ? kneeAngleRad : h * 1.55;
  const shinTilt = Math.max(-1.4, Math.min(1.4, k - h));
  // ankle top (0.064) + pelvis-to-hip (0.04) + thigh*cos(h) + shin*cos(shinTilt)
  return 0.104 + 0.42 * Math.cos(Math.min(1.4, h)) + 0.41 * Math.cos(shinTilt);
}

const _ikShoulderW = new THREE.Vector3();
const _ikParentQuat = new THREE.Quaternion();
const _ikInvParentQuat = new THREE.Quaternion();
const _ikTargetLocal = new THREE.Vector3();
const _ikDir = new THREE.Vector3();
const _ikX = new THREE.Vector3();
const _ikY = new THREE.Vector3();
const _ikZ = new THREE.Vector3();
const _ikM = new THREE.Matrix4();
const _ikQ = new THREE.Quaternion();
const _ikGripTarget = new THREE.Vector3();
const _ikGripUp = new THREE.Vector3();

/**
 * Exact 2-bone analytical Inverse Kinematics for an arm (upperLen = 0.30, lowerLen = 0.26).
 * Keeps the wrist/glove LOCKED onto a world target point (e.g. top of cricket bat handle)!
 */
function solveArmToTargetWorld(arm, targetWorld, poleDirLocal, upperLen = 0.30, lowerLen = 0.26) {
  const parent = arm.shoulder.parent;
  if (!parent) return;
  parent.updateMatrixWorld(true);

  arm.shoulder.getWorldPosition(_ikShoulderW);
  parent.getWorldQuaternion(_ikParentQuat);
  _ikInvParentQuat.copy(_ikParentQuat).invert();

  // Express target offset from shoulder in parent (chest) local space
  _ikTargetLocal.subVectors(targetWorld, _ikShoulderW).applyQuaternion(_ikInvParentQuat);
  // Undo scale if skeleton scaled by height
  const parentScale = parent.getWorldScale(_ikX).y || 1;
  _ikTargetLocal.divideScalar(parentScale);

  const minReach = Math.abs(upperLen - lowerLen) + 0.015;
  const maxReach = upperLen + lowerLen - 0.008;
  const d = clamp(_ikTargetLocal.length(), minReach, maxReach);
  _ikDir.copy(_ikTargetLocal).normalize();

  // Law of cosines for shoulder & elbow bend angles
  const cosShoulder = clamp((upperLen * upperLen + d * d - lowerLen * lowerLen) / (2 * upperLen * d), -1, 1);
  const cosElbow = clamp((upperLen * upperLen + lowerLen * lowerLen - d * d) / (2 * upperLen * lowerLen), -1, 1);
  const shoulderAngle = Math.acos(cosShoulder);
  const elbowFlex = Math.PI - Math.acos(cosElbow); // Positive bend magnitude

  // Build orthonormal basis in chest local space with upper arm resting along -Y
  // Project pole direction perpendicular to _ikDir for elbow bend plane
  _ikX.copy(poleDirLocal).sub(_ikDir.clone().multiplyScalar(poleDirLocal.dot(_ikDir)));
  if (_ikX.lengthSq() < 1e-5) _ikX.set(1, 0, 0);
  _ikX.normalize();

  // Upper arm direction (unit vector pointing FROM shoulder TO elbow)
  const upperDir = _ikDir.clone().multiplyScalar(Math.cos(shoulderAngle))
    .add(_ikX.clone().multiplyScalar(Math.sin(shoulderAngle))).normalize();

  // Align local -Y axis along upperDir, with local +Z perpendicular toward bend target
  _ikY.copy(upperDir).negate(); // Local +Y points back toward shoulder
  _ikZ.copy(_ikDir).sub(upperDir.clone().multiplyScalar(_ikDir.dot(upperDir)));
  if (_ikZ.lengthSq() < 1e-5) _ikZ.set(0, 0, 1);
  _ikZ.normalize();
  _ikX.crossVectors(_ikY, _ikZ).normalize();
  _ikZ.crossVectors(_ikX, _ikY).normalize();

  _ikM.makeBasis(_ikX, _ikY, _ikZ);
  _ikQ.setFromRotationMatrix(_ikM);
  arm.shoulder.quaternion.copy(_ikQ);
  arm.elbow.rotation.set(-elbowFlex, 0, 0);
}

/** Lock batsman's top hand cleanly onto the bat grip handle (0.12 m above bottom hand!). */
function attachTopHandToBat(batsman) {
  if (!batsman?.bat) return;
  batsman.root.updateMatrixWorld(true);
  const topArm = batsman.hand === 'L' ? batsman.rightArm : batsman.leftArm;
  const sign = batsman.hand === 'L' ? -1 : 1;
  batsman.bat.getWorldPosition(_ikGripTarget);
  batsman.bat.getWorldQuaternion(_ikQ);
  _ikGripUp.set(0, 1, 0).applyQuaternion(_ikQ).normalize();
  // Slide 0.13 m up the grip handle from the bottom hand origin
  _ikGripTarget.addScaledVector(_ikGripUp, 0.13);
  // Natural cricket elbow pole: front elbow high & pointing toward bowler/front!
  const pole = new THREE.Vector3(sign * 0.65, 0.25, 0.72).normalize();
  solveArmToTargetWorld(topArm, _ikGripTarget, pole, 0.30, 0.26);
}

/** Generic standing running cycle (alternating thighs, knees, arms, forward lean). */
function applyRunPose(p, phase, intensity = 1.0) {
  if (intensity < 0.04) {
    // Clean relaxed standing pose (both boots planted flush on grass!)
    p.pelvis.position.y = 0.915;
    setRot(p.pelvis, 0, 0, 0);
    setRot(p.spine, 0.03, 0, 0);
    setRot(p.chest, 0.02, 0, 0);
    setRot(p.leftLeg.hip, -0.03, 0, 0.06);
    setRot(p.rightLeg.hip, -0.03, 0, -0.06);
    setRot(p.leftLeg.knee, 0.06, 0, 0);
    setRot(p.rightLeg.knee, 0.06, 0, 0);
    setRot(p.leftLeg.ankle, -0.03, 0, 0);
    setRot(p.rightLeg.ankle, -0.03, 0, 0);
    setRot(p.leftArm.shoulder, -0.06, 0, 0.14);
    setRot(p.rightArm.shoulder, -0.10, 0, -0.14);
    setRot(p.leftArm.elbow, -0.25, 0, 0);
    setRot(p.rightArm.elbow, -0.35, 0, 0);
    return;
  }

  const stride = Math.sin(phase) * intensity;
  const bounce = Math.abs(Math.cos(phase)) * 0.065 * intensity;

  p.pelvis.position.y = 0.89 + bounce;
  p.pelvis.rotation.set(0.10 * intensity, -stride * 0.12, Math.sin(phase) * 0.04 * intensity);
  p.spine.rotation.set(0.14 * intensity, stride * 0.10, 0);
  p.chest.rotation.set(0.06 * intensity, stride * 0.16, 0);

  // Legs: thigh swings forward (-X) with knee bending backward (+X) on recovery
  const lLeg = stride * 0.72;
  const rLeg = -stride * 0.72;
  setRot(p.leftLeg.hip, lLeg, 0, 0);
  setRot(p.rightLeg.hip, rLeg, 0, 0);
  setRot(p.leftLeg.knee, clamp(0.18 + Math.max(0, Math.cos(phase)) * 0.95 * intensity, 0.05, 1.35), 0, 0);
  setRot(p.rightLeg.knee, clamp(0.18 + Math.max(0, -Math.cos(phase)) * 0.95 * intensity, 0.05, 1.35), 0, 0);
  setRot(p.leftLeg.ankle, -lLeg * 0.25, 0, 0);
  setRot(p.rightLeg.ankle, -rLeg * 0.25, 0, 0);

  // Opposite arm pump with bent elbows (~90 deg)
  setRot(p.leftArm.shoulder, rLeg * 0.95, 0, 0.16);
  setRot(p.rightArm.shoulder, lLeg * 0.95, 0, -0.16);
  setRot(p.leftArm.elbow, -1.25 - Math.max(0, -rLeg) * 0.35, 0, 0);
  setRot(p.rightArm.elbow, -1.25 - Math.max(0, -lLeg) * 0.35, 0, 0);
}

/** Athletic cricket ready crouch (fielders, pre-release wait). */
function applyFielderReadyPose(p, crouchAmt = 0.35, breathe = 0) {
  const b = clamp(crouchAmt + breathe * 0.025, 0.06, 0.92);
  const hipA = b * 0.85;
  const kneeA = b * 1.35;
  p.pelvis.position.y = crouchedPelvisY(hipA, kneeA);
  setRot(p.pelvis, 0.18 * b, 0, 0);
  setRot(p.spine, 0.26 * b, 0, 0);
  setRot(p.chest, 0.12 * b, 0, 0);

  setRot(p.leftLeg.hip, -hipA, 0, 0.12);
  setRot(p.rightLeg.hip, -hipA, 0, -0.12);
  setRot(p.leftLeg.knee, kneeA, 0, 0);
  setRot(p.rightLeg.knee, kneeA, 0, 0);
  setRot(p.leftLeg.ankle, -(kneeA - hipA), 0, 0);
  setRot(p.rightLeg.ankle, -(kneeA - hipA), 0, 0);

  // Arms ready low & slightly out for quick dive/catch
  setRot(p.leftArm.shoulder, -0.45 - b * 0.35, 0, 0.26);
  setRot(p.rightArm.shoulder, -0.45 - b * 0.35, 0, -0.26);
  setRot(p.leftArm.elbow, -0.55 - b * 0.35, 0, 0);
  setRot(p.rightArm.elbow, -0.55 - b * 0.35, 0, 0);
}

/** Calm upright stance for umpire (hands clasped behind back or resting gently). */
function createUmpireSignalBadge() {
  const canvas = document.createElement('canvas');
  canvas.width = 420;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  sprite.position.set(0, 2.38, 0);
  sprite.scale.set(1.85, 0.56, 1);
  sprite.visible = false;

  const setSignal = (sig) => {
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!sig || sig === 'none') {
      sprite.visible = false;
      return;
    }
    let bg = 'rgba(15,23,42,0.92)';
    let border = '#38bdf8';
    let text = sig;
    let font = '900 44px Inter, sans-serif';
    if (sig === 'OUT') {
      bg = 'rgba(185,28,28,0.96)'; border = '#fecaca'; text = '☝ OUT!'; font = '900 54px Inter, sans-serif';
    } else if (sig === 'NOT_OUT') {
      bg = 'rgba(21,128,61,0.96)'; border = '#bbf7d0'; text = '✕ NOT OUT'; font = '900 46px Inter, sans-serif';
    } else if (sig === 'UMPIRES_CALL') {
      bg = 'rgba(180,83,9,0.96)'; border = '#fde68a'; text = "⚖ UMPIRE'S CALL"; font = '900 32px Inter, sans-serif';
    } else if (sig === 'FOUR') {
      bg = 'rgba(29,78,216,0.96)'; border = '#93c5fd'; text = 'FOUR (4)';
    } else if (sig === 'SIX') {
      bg = 'rgba(16,185,129,0.96)'; border = '#a7f3d0'; text = 'SIX (6)!';
    }
    ctx.fillStyle = bg;
    ctx.strokeStyle = border;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(10, 14, w - 20, h - 28, 24);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
    tex.needsUpdate = true;
    sprite.visible = true;
  };
  return { sprite, setSignal };
}

function applyUmpireIdlePose(u, breathe = 0, handsBehind = true) {
  u.pelvis.position.y = 0.91 + breathe * 0.008;
  setRot(u.pelvis, 0, 0, 0);
  setRot(u.spine, breathe * 0.015, 0, 0);
  setRot(u.chest, breathe * 0.01, 0, 0);

  setRot(u.leftLeg.hip, -0.02, 0, 0.06);
  setRot(u.rightLeg.hip, -0.02, 0, -0.06);
  setRot(u.leftLeg.knee, 0.04, 0, 0);
  setRot(u.rightLeg.knee, 0.04, 0, 0);
  setRot(u.leftLeg.ankle, -0.02, 0, 0);
  setRot(u.rightLeg.ankle, -0.02, 0, 0);

  if (handsBehind) {
    setRot(u.leftArm.shoulder, 0.36, -0.25, 0.22);
    setRot(u.rightArm.shoulder, 0.36, 0.25, -0.22);
    setRot(u.leftArm.elbow, -1.05, 0.35, 0);
    setRot(u.rightArm.elbow, -1.05, -0.35, 0);
  } else {
    setRot(u.leftArm.shoulder, -0.22, 0.25, 0.14);
    setRot(u.rightArm.shoulder, -0.22, -0.25, -0.14);
    setRot(u.leftArm.elbow, -0.68, -0.2, 0);
    setRot(u.rightArm.elbow, -0.68, 0.2, 0);
  }
}

/** Authentic umpire signal animations (matching the reference clip!). */
function applyUmpireSignal(u, signal, tSinceSignal, breathe = 0) {
  applyUmpireIdlePose(u, breathe, false);
  const ramp = smooth(range01(tSinceSignal, 0, 0.28));

  if (signal === 'FOUR') {
    // Classic shoulder-height horizontal right-arm sweep across chest (matching 00:44-00:47 & 01:02-01:11!)
    const wave = Math.sin(tSinceSignal * 6.5);
    setRot(u.chest, 0, wave * 0.12 * ramp, 0);
    setRot(u.rightArm.shoulder, lerp(-0.22, -Math.PI / 2, ramp), lerp(-0.25, 0.0, ramp), lerp(-0.14, -0.15 + wave * 0.82, ramp));
    setRot(u.rightArm.elbow, lerp(-0.68, -0.22 - Math.max(0, wave) * 0.55, ramp), 0, 0);
    setRot(u.leftArm.shoulder, 0.08, 0, 0.18);
    setRot(u.leftArm.elbow, -0.25, 0, 0);
  } else if (signal === 'SIX') {
    // Both arms raised straight overhead!
    setRot(u.leftArm.shoulder, lerp(-0.22, -0.15, ramp), 0, lerp(0.14, Math.PI - 0.18, ramp));
    setRot(u.rightArm.shoulder, lerp(-0.22, -0.15, ramp), 0, lerp(-0.14, -(Math.PI - 0.18), ramp));
    setRot(u.leftArm.elbow, lerp(-0.68, -0.10, ramp), 0, 0);
    setRot(u.rightArm.elbow, lerp(-0.68, -0.10, ramp), 0, 0);
  } else if (signal === 'OUT') {
    // Classic deliberate raised right arm & extended INDEX FINGER!
    setRot(u.rightArm.shoulder, lerp(-0.22, -Math.PI + 0.14, ramp), 0, lerp(-0.14, -0.18, ramp));
    setRot(u.rightArm.elbow, lerp(-0.68, -0.06, ramp), 0, 0);
    setRot(u.leftArm.shoulder, 0.05, 0, 0.12);
    setRot(u.leftArm.elbow, -0.22, 0, 0);
    if (u.indexFinger) u.indexFinger.visible = true;
  } else if (signal === 'UMPIRES_CALL') {
    // Steady attentive pause / open palm
    applyUmpireIdlePose(u, breathe, false);
    setRot(u.rightArm.shoulder, lerp(-0.22, -1.05, ramp), 0, -0.35);
    if (u.indexFinger) u.indexFinger.visible = false;
  } else if (signal === 'NOT_OUT') {
    // Calm, composed head shake left-right (matching real cricket!)
    applyUmpireIdlePose(u, breathe, true);
    const shake = Math.sin(tSinceSignal * 7.2) * Math.exp(-tSinceSignal * 0.45);
    u.head.rotation.y = shake * 0.42;
    u.head.rotation.x = 0.05;
    if (u.indexFinger) u.indexFinger.visible = false;
  } else if (signal === 'WIDE') {
    // Both arms stretched straight out horizontally
    setRot(u.leftArm.shoulder, 0, 0, lerp(0.14, Math.PI / 2 - 0.05, ramp));
    setRot(u.rightArm.shoulder, 0, 0, lerp(-0.14, -(Math.PI / 2 - 0.05), ramp));
    setRot(u.leftArm.elbow, -0.05, 0, 0);
    setRot(u.rightArm.elbow, -0.05, 0, 0);
  }
}

/**
 * Determine natural batting shot name matching delivery physics & line/length.
 * Uses delivery.resolvedShot when available so the batsman ALWAYS reacts to the ball!
 */
function pickShotName(delivery) {
  const r = delivery?.resolvedShot;
  if (r === 'drive' || r === 'defend' || r === 'pull' || r === 'cut' || r === 'loft' || r === 'leave' || r === 'miss') {
    return r;
  }
  const line = delivery?.params?.line || 'middle';
  const length = delivery?.params?.length || 'good';
  if (line === 'wide-off' && (length === 'good' || length === 'short')) return 'leave';
  if (length === 'short' || length === 'bouncer') {
    return (line === 'off' || line === 'fourth-stump' || line === 'wide-off') ? 'cut' : 'pull';
  }
  if (length === 'full' || length === 'yorker') return 'drive';
  return 'defend';
}

export class MatchPlayers {
  constructor(scene) {
    this.scene = scene;
    this.fieldersVisible = true;
    this.batsmanHand = 'R';
    this.bowlerHand = 'R';
    this.umpireSignal = 'none';
    this.signalStartTime = 0;
    this.bowlerReleased = false;
    this.ballReleasedCallback = null;
    this.activeShot = 'defend';
    this.postBallTime = 0;
    this.lastDelivery = null;
    this.chaserIdx = -1;
    this.chaserPickupDone = false;
    this.chaserThrowStart = -1;
    this.isAppeal = false;
    this.appealStartTime = 0;
    this.huddleActive = false;

    this.group = new THREE.Group();
    this.scene.add(this.group);

    // Striker Batsman (IND Royal Blue & Saffron, helmet, white pads, gloves, willow bat)
    this.batsman = createCricketPlayer({
      role: 'batsman',
      kitKey: 'BAT_IND',
      jerseyNumber: 18,
      height: 1.78,
      skinIdx: 0,
      hairIdx: 0,
      hand: 'R',
    });

    // Non-Striker Batsman (IND Royal Blue & Saffron, backing up at bowler's end)
    this.nonStriker = createCricketPlayer({
      role: 'nonstriker',
      kitKey: 'BAT_IND',
      jerseyNumber: 45,
      height: 1.76,
      skinIdx: 1,
      hairIdx: 1,
      hand: 'R',
    });

    // Bowler (AUS Deep Green & Canary Gold)
    this.bowler = createCricketPlayer({
      role: 'bowler',
      kitKey: 'FIELD_AUS',
      jerseyNumber: 56,
      height: 1.92,
      skinIdx: 2,
      hairIdx: 2,
      hand: 'R',
    });

    // Wicketkeeper (AUS Deep Green & Gold, keeping pads & big padded gloves)
    this.keeper = createCricketPlayer({
      role: 'keeper',
      kitKey: 'FIELD_AUS',
      jerseyNumber: 35,
      height: 1.79,
      skinIdx: 2,
      hairIdx: 3,
    });

    // 2 Umpires (Burgundy shirt, dark trousers, cream wide-brim sun hat)
    this.umpires = UMPIRE_SPOTS.map((_, i) =>
      createCricketPlayer({
        role: 'umpire',
        kitKey: 'UMP',
        height: 1.82,
        skinIdx: 2,
        hairIdx: i,
        longSleeve: true,
      }),
    );
    this.umpire = this.umpires[0];

    // 9 Outfielders (varied heights, skin tones, hair & jersey numbers!)
    const fielderNums = [88, 38, 12, 17, 62, 33, 42, 19, 25];
    const fielderHeights = [1.80, 1.86, 1.77, 1.83, 1.79, 1.82, 1.94, 1.78, 1.81];
    this.fielders = FIELDER_SPOTS.map((sp, i) => {
      const f = createCricketPlayer({
        role: 'fielder',
        kitKey: 'FIELD_AUS',
        jerseyNumber: fielderNums[i % fielderNums.length],
        height: fielderHeights[i % fielderHeights.length],
        skinIdx: (i + 2) % 6,
        hairIdx: i % 6,
      });
      f.homePos.set(sp.x, 0, sp.z);
      f._phase = i * 0.93;
      return f;
    });

    // Keep Bowler, Batsman (striker), Wicketkeeper, and BOTH Umpires visible on the field!
    this.group.add(this.bowler.root, this.batsman.root, this.keeper.root);
    this.nonStriker.root.visible = false;
    this.umpires.forEach((u) => {
      u.root.visible = true;
      u.signalSprite = createUmpireSignalBadge();
      u.root.add(u.signalSprite.sprite);
      // Sculpted extended index finger attached right on the umpire's right hand/elbow tip
      const fMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.5 });
      const idxFinger = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 0.14, 8), fMat);
      idxFinger.position.set(0, -0.32, 0.02);
      idxFinger.visible = false;
      u.rightArm.elbow.add(idxFinger);
      u.indexFinger = idxFinger;
      this.group.add(u.root);
    });

    this.fieldersGroup = new THREE.Group();
    this.fieldersGroup.visible = false;
    this.fieldersVisible = false;
    this.fielders.forEach((f) => this.fieldersGroup.add(f.root));

    this.resetPoses();
  }

  /** Set batting guard stance for a striker or non-striker (side-on!). */
  _applyBatsmanStance(b, backlift = 0, tap = 0, breathe = 0) {
    const c = 0.28 + breathe * 0.02;
    const hipA = c * 0.72;
    const kneeA = c * 1.15;
    b.pelvis.position.set(0, crouchedPelvisY(hipA, kneeA), 0);
    setRot(b.pelvis, 0.06, 0, 0);
    setRot(b.spine, 0.34 + backlift * 0.05, -0.05, 0.04);
    setRot(b.chest, 0.14, 0.08 - backlift * 0.14, 0.04);

    // Side-on balanced knees bent slightly
    setRot(b.leftLeg.hip, -hipA, 0.12, 0.16);
    setRot(b.rightLeg.hip, -hipA, -0.10, -0.16);
    setRot(b.leftLeg.knee, kneeA, 0, 0);
    setRot(b.rightLeg.knee, kneeA, 0, 0);
    setRot(b.leftLeg.ankle, -(kneeA - hipA), 0, 0);
    setRot(b.rightLeg.ankle, -(kneeA - hipA), 0, 0);

    // Bat lift smoothly from ground crease tap -> poised high backlift toward 2nd slip!
    const lift = clamp01(backlift);
    // Right hand (bottom hand on grip) brought comfortably across center so both hands grip bat!
    setRot(b.rightArm.shoulder, lerp(-0.62 - tap * 0.08, -0.82, lift), lerp(0.10, 0.22, lift), lerp(0.22, 0.08, lift));
    setRot(b.rightArm.elbow, lerp(-0.55, -0.95, lift), 0, 0);

    // Willow bat angle relative to bottom hand wrist (tucked cleanly up & back on backlift!)
    if (b.bat) {
      setRot(b.bat, lerp(0.95 + tap * 0.12, 2.55, lift), lerp(0.15, -0.22, lift), lerp(-0.12, -0.45, lift));
    }

    // Lock top hand (left glove) EXACTLY onto the upper bat handle via 2-bone analytical IK!
    attachTopHandToBat(b);
  }

  /** Natural relaxed non-striker stance at bowler's end crease. */
  _applyNonStrikerPose(ns, backingUp = 0, breathe = 0) {
    ns.pelvis.position.set(0, 0.90 + breathe * 0.01, 0);
    setRot(ns.pelvis, 0.05 + backingUp * 0.12, 0, 0);
    setRot(ns.spine, 0.12 + backingUp * 0.16, 0, 0);
    setRot(ns.chest, 0.04, 0, 0);
    setRot(ns.leftLeg.hip, -0.10 - backingUp * 0.15, 0, 0.08);
    setRot(ns.rightLeg.hip, -0.05 + backingUp * 0.12, 0, -0.08);
    setRot(ns.leftLeg.knee, 0.18 + backingUp * 0.12, 0, 0);
    setRot(ns.rightLeg.knee, 0.16 + backingUp * 0.10, 0, 0);
    // Resting bat comfortably near ground
    setRot(ns.rightArm.shoulder, -0.28, 0.08, -0.12);
    setRot(ns.rightArm.elbow, -0.35, 0, 0);
    setRot(ns.leftArm.shoulder, -0.18, -0.15, 0.12);
    setRot(ns.leftArm.elbow, -0.45, 0, 0);
    if (ns.bat) setRot(ns.bat, 0.42, 0.05, 0.05);
  }

  /** Deep wicketkeeper squat with hands cupped low between knees. */
  _applyKeeperCrouchPose(k, depth = 0.85, handsYOffset = 0, breathe = 0) {
    const d = clamp(depth + breathe * 0.02, 0.15, 1.05);
    const hipA = d * 0.92;
    const kneeA = d * 1.48;
    k.pelvis.position.set(0, crouchedPelvisY(hipA, kneeA), 0);
    setRot(k.pelvis, 0.20 * d, 0, 0);
    setRot(k.spine, 0.36 * d, 0, 0);
    setRot(k.chest, 0.18 * d, 0, 0);

    setRot(k.leftLeg.hip, -hipA, 0.16, 0.22);
    setRot(k.rightLeg.hip, -hipA, -0.16, -0.22);
    setRot(k.leftLeg.knee, kneeA, 0, 0);
    setRot(k.rightLeg.knee, kneeA, 0, 0);
    setRot(k.leftLeg.ankle, -(kneeA - hipA), 0, 0);
    setRot(k.rightLeg.ankle, -(kneeA - hipA), 0, 0);

    // Big keeping gloves cupped closely together ready to gather!
    const armRaise = clamp(handsYOffset, -0.35, 0.85);
    setRot(k.leftArm.shoulder, -0.86 - d * 0.20 - armRaise, 0.10, -0.24);
    setRot(k.rightArm.shoulder, -0.86 - d * 0.20 - armRaise, -0.10, 0.24);
    setRot(k.leftArm.elbow, -0.68 + armRaise * 0.25, 0, -0.18);
    setRot(k.rightArm.elbow, -0.68 + armRaise * 0.25, 0, 0.18);
  }

  /** Authentic batsman shot execution reacting dynamically to ball line/length/type. */
  _applyBatsmanShot(b, shot, sw, ft, ballPos) {
    const sign = this.batsmanHand === 'L' ? -1 : 1;
    // Lateral reach nudge toward ball line so bat genuinely meets ball!
    const targetShiftX = ballPos ? clamp((ballPos[0] - 0.10) * 0.45, -0.24, 0.24) : 0;

    if (shot === 'drive' || shot === 'loft') {
      // Crisp front-foot drive / lofted swing: big left-leg lunge, hip-shoulder uncoil, full high follow-through!
      const isLoft = shot === 'loft';
      const lunge = sw * (isLoft ? 0.42 : 0.34);
      b.root.position.set(0.26 + targetShiftX * sw, 0, -8.70 + lunge * sign);

      const crouch = lerp(0.32, isLoft ? 0.40 : 0.46, sw) - ft * 0.18;
      b.pelvis.position.set(0, crouchedPelvisY(crouch), 0);
      setRot(b.pelvis, 0.10 * sw, lerp(0, 0.38, sw + ft * 0.45), 0);
      setRot(b.spine, lerp(0.34, isLoft ? 0.16 : 0.42, sw) - ft * 0.22, lerp(-0.05, 0.28, sw + ft * 0.35), 0.04);
      setRot(b.chest, lerp(0.14, isLoft ? 0.02 : 0.20, sw) - ft * 0.18, lerp(-0.14, 0.48, sw + ft * 0.4), 0.06);

      // Front (left) knee bent strongly forward, back (right) leg trailing straight!
      setRot(b.leftLeg.hip, lerp(-0.22, -0.68, sw), 0.08, 0.32 * sw);
      setRot(b.leftLeg.knee, lerp(0.34, 0.92, sw), 0, 0);
      setRot(b.rightLeg.hip, lerp(-0.22, 0.22, sw), -0.05, -0.18 * sw);
      setRot(b.rightLeg.knee, lerp(0.34, 0.16, sw), 0, 0);

      // Full high pendulum bat arc through the line and over the front shoulder!
      const swingArc = sw + ft * (isLoft ? 0.95 : 0.65);
      setRot(b.rightArm.shoulder, lerp(-0.95, -1.95 - (isLoft ? 0.45 : 0.15), swingArc * 0.65), lerp(0.42, -0.25, swingArc), lerp(-0.35, -0.18, swingArc));
      setRot(b.rightArm.elbow, lerp(-1.05, -0.28, sw) - ft * 0.55, 0, 0);
      setRot(b.leftArm.shoulder, lerp(-0.98, -1.85 - (isLoft ? 0.38 : 0.1), swingArc * 0.65), lerp(-0.25, 0.22, swingArc), lerp(0.28, 0.32, swingArc));
      setRot(b.leftArm.elbow, lerp(-0.78, -0.25, sw) - ft * 0.45, 0, 0);

      if (b.bat) {
        setRot(b.bat, lerp(1.55, 0.25, sw) - ft * (isLoft ? 0.72 : 0.42), lerp(0.15, -0.08, sw), 0.05);
      }
    } else if (shot === 'defend') {
      // Compact forward defensive block: head over ball, soft hands, dead vertical bat
      b.root.position.set(0.26 + targetShiftX * sw * 0.8, 0, -8.70 + 0.18 * sw);
      const crouch = lerp(0.32, 0.48, sw);
      b.pelvis.position.set(0, crouchedPelvisY(crouch), 0);
      setRot(b.pelvis, 0.12 * sw, 0.08 * sw, 0);
      setRot(b.spine, lerp(0.34, 0.50, sw), 0, 0);
      setRot(b.chest, lerp(0.14, 0.24, sw), 0.05 * sw, 0);

      setRot(b.leftLeg.hip, lerp(-0.22, -0.58, sw), 0.06, 0.24 * sw);
      setRot(b.leftLeg.knee, lerp(0.34, 0.82, sw), 0, 0);
      setRot(b.rightLeg.hip, lerp(-0.22, 0.14, sw), -0.06, -0.14);
      setRot(b.rightLeg.knee, lerp(0.34, 0.24, sw), 0, 0);

      setRot(b.rightArm.shoulder, lerp(-0.95, -1.05, sw), 0.12, -0.18);
      setRot(b.rightArm.elbow, lerp(-1.05, -0.45, sw), 0, 0);
      setRot(b.leftArm.shoulder, lerp(-0.98, -1.18, sw), -0.18, 0.18);
      setRot(b.leftArm.elbow, lerp(-0.78, -0.52, sw), 0, 0);
      if (b.bat) setRot(b.bat, lerp(1.55, 0.72, sw), 0.08, -0.04);
    } else if (shot === 'pull') {
      // Back-foot swivel pull shot across to mid-wicket / square leg!
      b.root.position.set(0.26, 0, -8.70 - 0.18 * sw);
      const crouch = lerp(0.30, 0.24, sw);
      b.pelvis.position.set(0, crouchedPelvisY(crouch), 0);
      setRot(b.pelvis, 0, lerp(0, -0.65, sw + ft * 0.45), 0);
      setRot(b.spine, lerp(0.30, 0.08, sw), lerp(0, -0.55, sw + ft * 0.45), -0.08 * sw);
      setRot(b.chest, 0.08, lerp(-0.14, -0.78, sw + ft * 0.45), -0.08 * sw);

      setRot(b.rightLeg.hip, lerp(-0.20, -0.35, sw), -0.12, -0.22);
      setRot(b.rightLeg.knee, lerp(0.32, 0.52, sw), 0, 0);
      setRot(b.leftLeg.hip, lerp(-0.20, 0.10, sw), 0.20, 0.18);
      setRot(b.leftLeg.knee, lerp(0.32, 0.22, sw), 0, 0);

      // Horizontal whip across chest (within two-handed grip reach!)
      setRot(b.rightArm.shoulder, lerp(-0.95, -1.25, sw), lerp(0.42, -0.35, sw + ft * 0.4), lerp(-0.35, -0.15, sw));
      setRot(b.rightArm.elbow, lerp(-1.05, -0.58, sw) - ft * 0.35, 0, 0);
      if (b.bat) setRot(b.bat, lerp(1.55, 1.35, sw), 0.25, lerp(0.10, -1.15, sw));
    } else if (shot === 'cut') {
      // Back-foot crisp square cut out to point!
      b.root.position.set(0.26 - 0.14 * sw, 0, -8.70 - 0.16 * sw);
      b.pelvis.position.set(0, crouchedPelvisY(0.28), 0);
      setRot(b.pelvis, 0.08, lerp(0, 0.45, sw + ft * 0.3), 0);
      setRot(b.spine, 0.22, lerp(0, 0.38, sw), 0.08 * sw);
      setRot(b.chest, 0.14, lerp(-0.14, 0.55, sw + ft * 0.25), 0.06 * sw);

      setRot(b.rightLeg.hip, -0.35 * sw, -0.15, -0.22);
      setRot(b.rightLeg.knee, 0.52 * sw + 0.18, 0, 0);
      setRot(b.leftLeg.hip, -0.12, 0.18, 0.18);
      setRot(b.leftLeg.knee, 0.26, 0, 0);

      setRot(b.rightArm.shoulder, lerp(-0.95, -1.15, sw), lerp(0.42, 0.85, sw + ft * 0.2), lerp(-0.35, 0.55, sw));
      setRot(b.rightArm.elbow, lerp(-1.05, -0.35, sw), 0, 0);
      setRot(b.leftArm.shoulder, lerp(-0.98, -1.15, sw), lerp(-0.25, 0.55, sw + ft * 0.2), lerp(0.28, 0.65, sw));
      setRot(b.leftArm.elbow, lerp(-0.78, -0.45, sw), 0, 0);
      if (b.bat) setRot(b.bat, lerp(1.55, 1.25, sw), -0.3, lerp(0.10, 0.95, sw));
    } else if (shot === 'leave') {
      // Shoulder arms leave: bat lifted well out of line, knees relaxed, watching ball!
      b.root.position.set(0.26 + 0.08 * sw, 0, -8.70);
      b.pelvis.position.set(0, crouchedPelvisY(0.18), 0);
      setRot(b.pelvis, 0, 0, 0);
      setRot(b.spine, lerp(0.32, 0.08, sw), -0.18 * sw, 0);
      setRot(b.chest, lerp(0.12, -0.02, sw), -0.22 * sw, 0);
      setRot(b.leftLeg.hip, -0.18, 0.1, 0.12);
      setRot(b.rightLeg.hip, -0.18, -0.1, -0.12);
      setRot(b.leftLeg.knee, 0.30, 0, 0);
      setRot(b.rightLeg.knee, 0.30, 0, 0);
      setRot(b.rightArm.shoulder, lerp(-0.95, -0.42, sw), 0.35, -0.82 * sw);
      setRot(b.rightArm.elbow, lerp(-1.05, -1.65, sw), 0, 0);
      setRot(b.leftArm.shoulder, lerp(-0.98, -0.58, sw), -0.35, 0.32);
      setRot(b.leftArm.elbow, lerp(-0.78, -1.55, sw), 0, 0);
      if (b.bat) setRot(b.bat, lerp(1.55, 2.05, sw), 0.2, 0.25);
    } else {
      // Beaten / LBW pad hit: brief defensive push then recoil checking pad/looking down!
      const recoil = smooth(ft);
      b.root.position.set(0.26, 0, -8.70 + 0.12 * sw);
      b.pelvis.position.set(0, crouchedPelvisY(0.36), 0);
      setRot(b.spine, lerp(0.34, 0.44, sw) - recoil * 0.22, lerp(-0.05, 0.16, sw) - recoil * 0.15, 0);
      setRot(b.chest, lerp(0.14, 0.18, sw) - recoil * 0.12, lerp(-0.14, 0.10, sw), 0);
      setRot(b.leftLeg.hip, -0.48 * sw - 0.15, 0.1, 0.18);
      setRot(b.leftLeg.knee, 0.68 * sw + 0.20, 0, 0);
      setRot(b.rightLeg.hip, -0.14, -0.1, -0.16);
      setRot(b.rightLeg.knee, 0.28, 0, 0);
      setRot(b.rightArm.shoulder, lerp(-0.95, -0.78, sw), 0.15, -0.22 - recoil * 0.15);
      setRot(b.rightArm.elbow, lerp(-1.05, -0.62, sw), 0, 0);
      setRot(b.leftArm.shoulder, lerp(-0.98, -0.82, sw), -0.22, 0.22);
      setRot(b.leftArm.elbow, lerp(-0.78, -0.58, sw), 0, 0);
      if (b.bat) setRot(b.bat, lerp(1.55, 0.92, sw), 0.12, -0.10);
    }

    // Lock batsman's top hand onto the bat grip throughout every swing!
    if (shot !== 'leave') {
      attachTopHandToBat(b);
    }
  }

  bowl(onRelease = null) {
    this.bowlerReleased = false;
    this.ballReleasedCallback = onRelease;
    this.postBallTime = 0;
    this.chaserIdx = -1;
    this.chaserPickupDone = false;
    this.chaserThrowStart = -1;
    this.isAppeal = false;
    this.huddleActive = false;
    this.umpireSignal = 'none';
    if (this.bowler.handBall) this.bowler.handBall.visible = true;
  }

  getBowlerHandPosition() {
    this.bowler.root.updateMatrixWorld(true);
    const wp = new THREE.Vector3();
    if (this.bowler.handBall) {
      this.bowler.handBall.getWorldPosition(wp);
      return [wp.x, wp.y, wp.z];
    }
    return [this.bowler.root.position.x - 0.18, 2.02, this.bowler.root.position.z];
  }

  setHands(bowlerHand = 'R', batsmanHand = 'R') {
    this.bowlerHand = bowlerHand;
    this.batsmanHand = batsmanHand;
    this.resetPoses();
  }

  setFieldersVisible(visible) {
    this.fieldersVisible = Boolean(visible);
    if (this.fieldersGroup) this.fieldersGroup.visible = false;
  }

  triggerUmpireSignal(signal, nowTime = 0) {
    if (this.umpireSignal !== signal) {
      this.umpireSignal = signal;
      this.signalStartTime = nowTime;
      const u0 = this.umpires[0];
      if (u0?.signalSprite) u0.signalSprite.setSignal(signal);
      if (u0?.indexFinger) u0.indexFinger.visible = signal === 'OUT';
    }
  }

  reset() {
    this.resetPoses();
  }

  resetPoses(bowlerType = 'fast') {
    this.bowlerReleased = false;
    this.umpireSignal = 'none';
    this.postBallTime = 0;
    this.lastDelivery = null;
    this.chaserIdx = -1;
    this.chaserPickupDone = false;
    this.chaserThrowStart = -1;
    this.isAppeal = false;
    this.huddleActive = false;

    const isSpin = bowlerType === 'off-spin' || bowlerType === 'leg-spin';
    const startZ = isSpin ? 14.0 : 18.0;

    // Bowler at run-up mark facing batsman (-Z)
    this.bowler.root.position.set(0.38, 0, startZ);
    this.bowler.root.rotation.set(0, Math.PI, 0);
    if (this.bowler.handBall) this.bowler.handBall.visible = true;
    applyRunPose(this.bowler, 0, 0);
    setRot(this.bowler.head, 0, 0, 0);

    // Striker Batsman: true side-on right-handed guard facing off-side (-X world)
    // Left shoulder (+X local) points straight down the pitch toward bowler (+Z world)!
    const batSign = this.batsmanHand === 'L' ? 1 : -1;
    this.batsman.root.position.set(0.26, 0, -8.70);
    this.batsman.root.rotation.set(0, batSign * (Math.PI / 2 - 0.12), 0);
    this._applyBatsmanStance(this.batsman, 0, 0, 0);
    setRot(this.batsman.head, 0.08, -batSign * 1.38, 0);

    // Non-Striker Batsman standing calmly on leg/left side of umpire
    this.nonStriker.root.position.set(-0.56, 0, 8.95);
    this.nonStriker.root.rotation.set(0, Math.PI - 0.25, 0);
    this._applyNonStrikerPose(this.nonStriker, 0, 0);
    setRot(this.nonStriker.head, 0, 0.25, 0);

    // Wicketkeeper: stand UP to the stumps for spin, BACK for pace!
    this.keeper.root.position.set(0, 0, isSpin ? -11.35 : -13.5);
    this.keeper.root.rotation.set(0, 0, 0);
    this._applyKeeperCrouchPose(this.keeper, isSpin ? 0.88 : 0.72, 0, 0);
    setRot(this.keeper.head, -0.15, 0, 0);

    // Both Umpires
    this.umpires.forEach((u, i) => {
      const sp = UMPIRE_SPOTS[i];
      u.root.position.set(sp.x, 0, sp.z);
      u.root.rotation.set(0, sp.rotY, 0);
      applyUmpireIdlePose(u, 0, true);
      setRot(u.head, 0, 0, 0);
      if (u.signalSprite) u.signalSprite.setSignal('none');
      if (u.indexFinger) u.indexFinger.visible = false;
    });

    // 9 Outfielders at home positions facing the striker
    this.fielders.forEach((f) => {
      f.root.position.copy(f.homePos);
      f.root.rotation.set(0, 0, 0);
      f.root.lookAt(0, 0, -8.7);
      applyFielderReadyPose(f, 0.22, 0);
      setRot(f.head, 0, 0, 0);
    });
  }

  /** Called every frame for smooth idle breathing when ball isn't in flight. */
  update(dt, elapsed = 0) {
    void dt;
    this.updateIdle(elapsed);
  }

  /** Subtle alive breathing, bat tapping & weight shifting so nobody stands like a dummy! */
  updateIdle(elapsed = 0) {
    const bBat = Math.sin(elapsed * 2.8);
    const tap = Math.max(0, Math.sin(elapsed * 3.8)) * 0.55;
    if (this.postBallTime <= 0 && !this.bowlerReleased) {
      // Only overwrite poses gently during pure idle before delivery
      this.batsman.pelvis.position.y += Math.sin(elapsed * 2.4) * 0.0012;
      if (this.batsman.bat) {
        // Gentle pre-delivery bat tap on turf
        this.batsman.bat.rotation.x += (0.95 + tap * 0.14 - this.batsman.bat.rotation.x) * 0.08;
      }
      this.keeper.pelvis.position.y += Math.sin(elapsed * 2.9 + 0.5) * 0.001;
      this.nonStriker.pelvis.position.y += Math.sin(elapsed * 2.2 + 1.0) * 0.0008;
      this.fielders.forEach((f) => {
        f.pelvis.position.y += Math.sin(elapsed * 2.1 + f._phase) * 0.0008;
      });
      void bBat;
    }
  }

  /**
   * Run-up, gather bound, side-on coil, over-the-top windmill & release!
   * Simultaneously drives batsman trigger/backlift, non-striker backing up,
   * keeper dropping into deep squat, fielders walking in & crouching, umpire tracking!
   */
  updateRunUp(progress, elapsed = 0, bowlerType = 'fast') {
    const p = clamp01(progress);
    const isSpin = bowlerType === 'off-spin' || bowlerType === 'leg-spin';
    const startZ = isSpin ? 14.0 : 18.0;
    const z = lerp(startZ, 8.95, Math.pow(p, isSpin ? 1.05 : 1.15));
    this.bowler.root.position.set(0.38, 0, z);
    this.bowler.root.rotation.set(0, Math.PI, 0);

    // Keeper settles into exact depth (up to stumps for spin, back for pace)
    const targetKz = isSpin ? -11.35 : -13.5;
    this.keeper.root.position.z = lerp(this.keeper.root.position.z, targetKz, 0.25);

    const bArm = this.bowlerHand === 'L' ? this.bowler.leftArm : this.bowler.rightArm;
    const fArm = this.bowlerHand === 'L' ? this.bowler.rightArm : this.bowler.leftArm;
    const bSign = this.bowlerHand === 'L' ? 1 : -1;

    if (p < 0.68) {
      // Phase 1: Natural accelerating run-up stride cycle
      const cycles = isSpin ? 7.5 : 19.0;
      const runIntensity = isSpin ? 0.55 + p * 0.25 : 0.72 + p * 0.35;
      applyRunPose(this.bowler, p * cycles, runIntensity);
      lookHeadAtWorld(this.bowler, 0, 0.6, -8.7, 0.35, 0.25, 0.35);
      // Keep ball tucked neatly near hip/chest while accelerating
      setRot(bArm.shoulder, Math.sin(p * cycles) * 0.55 - 0.15, 0, -bSign * 0.18);
      setRot(bArm.elbow, -1.35, 0, 0);
    } else if (p < 0.83) {
      // Phase 2: Gather & athletic bound leap into side-on coil!
      const k = smooth(range01(p, 0.68, 0.83));
      const hop = Math.sin(k * Math.PI) * (isSpin ? 0.12 : 0.30);
      this.bowler.pelvis.position.set(0, 0.90 + hop, 0);
      setRot(this.bowler.pelvis, -0.06, -bSign * 0.55 * k, -bSign * 0.08 * k);
      setRot(this.bowler.spine, lerp(0.14, -0.14, k), -bSign * 0.45 * k, -bSign * 0.10 * k);
      setRot(this.bowler.chest, -0.08 * k, -bSign * 0.42 * k, -bSign * 0.08 * k);

      // Front knee tucked high in leap, back leg loading!
      setRot(this.bowler.leftLeg.hip, lerp(0.2, -0.88, k), 0, 0.08);
      setRot(this.bowler.leftLeg.knee, lerp(0.3, 1.15, k), 0, 0);
      setRot(this.bowler.rightLeg.hip, lerp(-0.2, 0.35, k), 0, -0.08);
      setRot(this.bowler.rightLeg.knee, lerp(0.3, 0.65, k), 0, 0);

      // Bowling arm sweeps BACK (+X); non-bowling front arm reaches UP & forward!
      setRot(bArm.shoulder, lerp(0.3, 1.48, k), 0, -bSign * 0.22);
      setRot(bArm.elbow, lerp(-1.2, -0.25, k), 0, 0);
      setRot(fArm.shoulder, lerp(-0.5, -2.55, k), 0, bSign * 0.18);
      setRot(fArm.elbow, lerp(-1.0, -0.20, k), 0, 0);

      lookHeadAtWorld(this.bowler, 0, 0.6, -8.7, 0.85, 0.25, 0.45);
    } else {
      // Phase 3: Front-foot brace -> explosive over-the-top windmill -> RELEASE at p=1.0!
      const k = smooth(range01(p, 0.83, 1.0));
      this.bowler.pelvis.position.set(0, lerp(0.92, 0.85, k), 0);
      setRot(this.bowler.pelvis, 0.12 * k, lerp(-bSign * 0.55, bSign * 0.15, k), 0);
      setRot(this.bowler.spine, lerp(-0.14, 0.26, k), lerp(-bSign * 0.45, bSign * 0.22, k), lerp(-bSign * 0.10, bSign * 0.16, k));
      setRot(this.bowler.chest, lerp(-0.08, 0.18, k), lerp(-bSign * 0.42, bSign * 0.35, k), bSign * 0.14 * k);

      // Front leg braced straight; back leg driving through!
      setRot(this.bowler.leftLeg.hip, lerp(-0.88, -0.62, k), 0, 0.06);
      setRot(this.bowler.leftLeg.knee, lerp(1.15, 0.14, k), 0, 0);
      setRot(this.bowler.rightLeg.hip, lerp(0.35, 0.42, k), 0, -0.06);
      setRot(this.bowler.rightLeg.knee, lerp(0.65, 0.45, k), 0, 0);

      // EXACT windmill math: +1.48 (back) -> +PI (straight overhead release!)
      const armRx = isSpin
        ? lerp(1.42, 2.75, k) // Slightly rounder high-arm wrist release for spinners!
        : lerp(1.48, Math.PI - 0.18, k);
      setRot(bArm.shoulder, armRx, 0, -bSign * (isSpin ? 0.42 : 0.16));
      setRot(bArm.elbow, isSpin ? -0.32 : -0.10, 0, 0);

      // Front arm pulls down sharply toward ribs for rotational torque!
      setRot(fArm.shoulder, lerp(-2.55, -0.12, k), 0, bSign * 0.28);
      setRot(fArm.elbow, lerp(-0.20, -1.45, k), 0, 0);

      lookHeadAtWorld(this.bowler, 0, 0.5, -8.7, 0.85, 0.35, 0.45);
      if (this.bowler.handBall) this.bowler.handBall.visible = p < 0.99;
    }

    // Striker Batsman: trigger step & smooth backlift synchronized to bowler!
    const backlift = smooth(range01(p, 0.52, 0.96));
    const tap = (1 - backlift) * Math.max(0, Math.sin(elapsed * 4.2)) * 0.6;
    this._applyBatsmanStance(this.batsman, backlift, tap, Math.sin(elapsed * 2.5));
    lookHeadAtWorld(this.batsman, this.bowler.root.position.x, 1.85, this.bowler.root.position.z, 1.55, 0.35, 0.35);

    // Non-striker backs up naturally along crease toward striker!
    const backUp = smooth(range01(p, 0.60, 1.0));
    this.nonStriker.root.position.set(-0.56, 0, 8.95 - backUp * 1.15);
    this._applyNonStrikerPose(this.nonStriker, backUp, Math.sin(elapsed * 2.4));
    lookHeadAtWorld(this.nonStriker, this.bowler.root.position.x, 1.6, this.bowler.root.position.z, 1.25, 0.25, 0.25);

    // Wicketkeeper drops smoothly into deep focused squat tracking bowler's hand!
    const squat = smooth(range01(p, 0.45, 0.95));
    this._applyKeeperCrouchPose(this.keeper, lerp(isSpin ? 0.82 : 0.62, isSpin ? 0.94 : 0.86, squat), 0, Math.sin(elapsed * 3.0));
    lookHeadAtWorld(this.keeper, this.bowler.root.position.x, 1.9, this.bowler.root.position.z, 0.75, 0.3, 0.25);

    // Umpires watch bowler run-up calmly
    this.umpires.forEach((u) => {
      applyUmpireIdlePose(u, Math.sin(elapsed * 1.8), true);
      lookHeadAtWorld(u, this.bowler.root.position.x, 1.7, this.bowler.root.position.z, 0.95, 0.25, 0.16);
    });

    // Fielders walk in slightly with staggered timing, then settle into low ready crouch!
    this.fielders.forEach((f) => {
      const walkDist = Math.min(1.4, Math.max(0, p - 0.08) * 1.55);
      const dirX = -f.homePos.x;
      const dirZ = -8.7 - f.homePos.z;
      const dLen = Math.max(0.1, Math.hypot(dirX, dirZ));
      f.root.position.set(
        f.homePos.x + (dirX / dLen) * walkDist,
        0,
        f.homePos.z + (dirZ / dLen) * walkDist,
      );
      f.root.lookAt(0, 0, -8.7);
      if (p < 0.78) {
        applyRunPose(f, elapsed * 5.2 + f._phase, 0.32 * (1 - range01(p, 0.62, 0.78)));
      } else {
        const ck = smooth(range01(p, 0.78, 0.96));
        applyFielderReadyPose(f, lerp(0.16, 0.56, ck), Math.sin(elapsed * 2.2 + f._phase));
      }
      lookHeadAtWorld(f, this.bowler.root.position.x, 1.7, this.bowler.root.position.z, 0.85, 0.25, 0.18);
    });

    if (p >= 1.0 && !this.bowlerReleased) {
      this.bowlerReleased = true;
      if (this.bowler.handBall) this.bowler.handBall.visible = false;
      if (this.ballReleasedCallback) this.ballReleasedCallback();
    }
  }

  /**
   * During ball flight & shot contact:
   *  - Bowler finishes follow-through whip & slows down
   *  - Batsman executes line/length-matched shot with real footwork & bat arc
   *  - Keeper tracks ball line & rises/gathers with gloves
   *  - Non-striker watches ball & jogs/reacts
   *  - Nearest fielder breaks into sprint to chase/intercept/catch!
   *  - Umpire tracks ball intently
   */
  updateDuringBall(simTime, delivery, ballPos, elapsed = 0) {
    this.lastDelivery = delivery;
    this.postBallTime = 0;

    const isSpin = delivery?.params?.bowlerType === 'off-spin' || delivery?.params?.bowlerType === 'leg-spin';
    const bArm = this.bowlerHand === 'L' ? this.bowler.leftArm : this.bowler.rightArm;
    const fArm = this.bowlerHand === 'L' ? this.bowler.rightArm : this.bowler.leftArm;
    const bSign = this.bowlerHand === 'L' ? 1 : -1;

    // 1. Bowler follow-through arm whip across body & stride deceleration!
    const ft = smooth(range01(simTime, 0, isSpin ? 0.55 : 0.72));
    const stepLen = isSpin ? 1.05 : 2.95;
    this.bowler.root.position.set(0.38 - ft * 0.26, 0, 8.95 - ft * stepLen);
    if (simTime < 0.36) {
      const k = smooth(range01(simTime, 0, 0.36));
      applyRunPose(this.bowler, k * (isSpin ? 2.5 : 6.0), (1 - k * 0.4) * (isSpin ? 0.45 : 0.92));
      setRot(bArm.shoulder, lerp(Math.PI, Math.PI * 1.92, k), bSign * 0.25 * k, -bSign * (0.18 + k * 0.22));
      setRot(bArm.elbow, lerp(-0.15, -0.85, k), 0, 0);
      setRot(fArm.shoulder, lerp(-0.12, 0.65, k), 0, bSign * 0.26);
    } else {
      const stopK = smooth(range01(simTime, 0.36, 0.82));
      applyRunPose(this.bowler, 6.0 + (simTime - 0.36) * 6.0, (1 - stopK) * (isSpin ? 0.25 : 0.55));
    }
    if (this.bowler.handBall) this.bowler.handBall.visible = false;
    if (ballPos) lookHeadAtWorld(this.bowler, ballPos[0], ballPos[1], ballPos[2], 1.15, 0.35, 0.25);

    // 2. Batsman natural delivery-reactive shot!
    this.activeShot = pickShotName(delivery);
    const impactTime = delivery?.batHitTime ?? delivery?.padImpactTime ?? delivery?.stumpHitTime ?? 0.46;
    const sw = smooth(range01(simTime, impactTime - 0.20, impactTime + 0.04));
    const ftBat = smooth(range01(simTime, impactTime + 0.04, impactTime + 0.45));
    this._applyBatsmanShot(this.batsman, this.activeShot, sw, ftBat, ballPos);
    if (ballPos) lookHeadAtWorld(this.batsman, ballPos[0], ballPos[1], ballPos[2], 1.55, 0.45, 0.32);

    // 3. Non-striker watches ball & takes another responsive stride!
    if (ballPos) {
      const runIntent = delivery?.batHit && (delivery.outcome === 'RUN' || delivery.outcome === 'FOUR');
      if (runIntent && simTime > impactTime + 0.1) {
        const rk = smooth(range01(simTime, impactTime + 0.1, impactTime + 0.9));
        this.nonStriker.root.position.z = 7.80 - rk * 4.5;
        applyRunPose(this.nonStriker, elapsed * 13.0, 0.85);
      } else {
        this._applyNonStrikerPose(this.nonStriker, 1.0, Math.sin(elapsed * 2.5));
      }
      lookHeadAtWorld(this.nonStriker, ballPos[0], ballPos[1], ballPos[2], 1.3, 0.3, 0.22);
    }

    // 4. Wicketkeeper tracks ball X/Y dynamically & rises with bounce!
    if (ballPos) {
      const ballPastCrease = simTime > impactTime - 0.06;
      const targetKx = clamp(ballPos[0], -1.85, 1.85);
      this.keeper.root.position.x = lerp(this.keeper.root.position.x, targetKx, 0.22);
      const liftY = clamp((ballPos[1] - 0.45) * 0.55, -0.25, 0.72);
      const depth = ballPastCrease ? clamp(0.85 - (ballPos[1] - 0.35) * 0.5, 0.28, 0.95) : 0.88;
      this._applyKeeperCrouchPose(this.keeper, depth, liftY, 0);
      // Slight lean into the ball direction
      this.keeper.spine.rotation.z = clamp((this.keeper.root.position.x - targetKx) * 0.65, -0.28, 0.28);
      lookHeadAtWorld(this.keeper, ballPos[0], ballPos[1], ballPos[2], 1.15, 0.4, 0.35);
    }

    // 5. Outfielders watch intently; nearest fielder sprints cleanly to intercept or catch!
    if (this.fieldersVisible && ballPos) {
      if (delivery?.batHit && simTime >= (delivery.batHitTime || 0) && this.chaserIdx < 0) {
        if (delivery.caughtByFielderIdx >= 0) {
          this.chaserIdx = delivery.caughtByFielderIdx;
        } else {
          // Pick closest fielder along post-bat trajectory
          let bestIdx = 0;
          let bestDist = Infinity;
          const postPts = (delivery.frames || []).filter((fr) => fr.t >= (delivery.batHitTime || 0));
          this.fielders.forEach((f, idx) => {
            for (let k = 0; k < postPts.length; k += 2) {
              const pt = postPts[k].pos;
              const d = Math.hypot(pt[0] - f.homePos.x, pt[2] - f.homePos.z);
              if (d < bestDist) {
                bestDist = d;
                bestIdx = idx;
              }
            }
          });
          this.chaserIdx = bestIdx;
        }
      }

      this.fielders.forEach((f, idx) => {
        f.root.lookAt(ballPos[0], 0, ballPos[2]);
        lookHeadAtWorld(f, ballPos[0], ballPos[1], ballPos[2], 0.9, 0.45, 0.25);

        if (idx === this.chaserIdx) {
          const tx = delivery.caught && delivery.catchPoint ? delivery.catchPoint[0] : ballPos[0];
          const tz = delivery.caught && delivery.catchPoint ? delivery.catchPoint[2] : ballPos[2];
          const dx = tx - f.root.position.x;
          const dz = tz - f.root.position.z;
          const dist = Math.hypot(dx, dz);

          if (dist > 0.75) {
            const speedStep = Math.min(dist, 0.16);
            f.root.position.x += (dx / dist) * speedStep;
            f.root.position.z += (dz / dist) * speedStep;
            applyRunPose(f, elapsed * 14.0 + f._phase, 0.95);
          } else if (delivery.caught) {
            // Raise both hands cleanly for the catch!
            applyFielderReadyPose(f, 0.14, 0);
            setRot(f.leftArm.shoulder, -2.05, -0.22, 0.22);
            setRot(f.rightArm.shoulder, -2.05, 0.22, -0.22);
            setRot(f.leftArm.elbow, -0.35, 0, 0);
            setRot(f.rightArm.elbow, -0.35, 0, 0);
          } else {
            // Bend down cleanly to scoop/gather ground ball!
            applyFielderReadyPose(f, 0.88, 0);
            setRot(f.spine, 0.75, 0, 0);
            setRot(f.leftArm.shoulder, -0.92, -0.18, 0.1);
            setRot(f.rightArm.shoulder, -0.92, 0.18, -0.1);
          }
        } else {
          applyFielderReadyPose(f, 0.42, Math.sin(elapsed * 2.4 + f._phase));
        }
      });
    }

    // 6. Umpire smoothly tracks the ball down the pitch!
    this.umpires.forEach((u) => {
      applyUmpireIdlePose(u, Math.sin(elapsed * 1.6), true);
      if (ballPos) lookHeadAtWorld(u, ballPos[0], ballPos[1], ballPos[2], 1.1, 0.35, 0.22);
    });
  }

  /**
   * Post-delivery natural reactions (runs during phase === 'done'):
   *  - Umpire gives FOUR / SIX / OUT / NOT OUT signal (matching video clip!)
   *  - On LBW appeal: bowler spreads arms turning to umpire, keeper raises gloves turning to umpire,
   *    then bowler + keeper + slip walk together in a subtle discussion huddle gesturing!
   *  - On WICKET/CAUGHT: bowler celebrates with raised fist/arms, fielders rush in!
   *  - On FOUR/SIX: bowler turns watching boundary; batsman holds follow-through then resets calmly!
   *  - On DOT/RUN: chaser gathers & throws arm back toward stumps!
   */
  updatePostBall(dt, elapsed = 0) {
    if (!this.lastDelivery) return;
    this.postBallTime += dt;
    const t = this.postBallTime;
    const d = this.lastDelivery;
    const outcome = d.outcome || 'DOT';

    // Determine authentic umpire signal once after brief realistic pause
    if (this.umpireSignal === 'none' && t > 0.25) {
      if (outcome === 'FOUR') this.triggerUmpireSignal('FOUR', t);
      else if (outcome === 'SIX') this.triggerUmpireSignal('SIX', t);
      else if (outcome === 'WICKET' || outcome === 'CAUGHT') this.triggerUmpireSignal('OUT', t);
      else if (outcome === 'LBW APPEAL' || d.padImpact) {
        this.isAppeal = true;
        this.appealStartTime = t;
        this.triggerUmpireSignal('NOT_OUT', t + 1.05);
      }
    }

    // 1. Umpire signaling!
    const u0 = this.umpires[0];
    if (this.umpireSignal !== 'none' && t >= this.signalStartTime) {
      applyUmpireSignal(u0, this.umpireSignal, t - this.signalStartTime, Math.sin(elapsed * 2.0));
    } else {
      applyUmpireIdlePose(u0, Math.sin(elapsed * 1.8), true);
    }
    // Square leg umpire watches crease calmly
    applyUmpireIdlePose(this.umpires[1], Math.sin(elapsed * 1.7 + 1.2), true);
    lookHeadAtWorld(this.umpires[1], 0, 1.1, STUMPS_Z, 0.85, 0.2, 0.12);

    // 2. Appeal + Huddle sequence (just like A. Zampa + keeper + fielder at 01:28–01:48!)
    if (this.isAppeal || d.padImpact || outcome === 'LBW APPEAL') {
      const aT = t - this.appealStartTime;
      if (aT < 1.85) {
        // Big appeal: Bowler spreads BOTH arms wide turning toward umpire!
        const amp = smooth(range01(aT, 0, 0.25));
        this.bowler.root.lookAt(0, 0, 12.6);
        this.bowler.pelvis.position.y = 0.90 + Math.abs(Math.sin(aT * 8.0)) * 0.04 * (1 - range01(aT, 0.8, 1.85));
        setRot(this.bowler.spine, -0.06 * amp, 0, 0);
        setRot(this.bowler.chest, -0.08 * amp, 0, 0);
        setRot(this.bowler.leftArm.shoulder, -0.25 * amp, 0, lerp(0.18, 1.95, amp));
        setRot(this.bowler.rightArm.shoulder, -0.25 * amp, 0, lerp(-0.18, -1.95, amp));
        setRot(this.bowler.leftArm.elbow, -0.28, 0, 0);
        setRot(this.bowler.rightArm.elbow, -0.28, 0, 0);
        lookHeadAtWorld(this.bowler, 0, 1.5, 12.6, 0.5, 0.25, 0.35);

        // Keeper rises & throws gloved arms straight up toward umpire!
        this.keeper.root.lookAt(0, 0, 12.6);
        this.keeper.pelvis.position.y = lerp(this.keeper.pelvis.position.y, 0.92, 0.2);
        setRot(this.keeper.leftLeg.hip, -0.06, 0, 0.08);
        setRot(this.keeper.rightLeg.hip, -0.06, 0, -0.08);
        setRot(this.keeper.leftLeg.knee, 0.12, 0, 0);
        setRot(this.keeper.rightLeg.knee, 0.12, 0, 0);
        setRot(this.keeper.spine, -0.06, 0, 0);
        setRot(this.keeper.leftArm.shoulder, -0.15, 0, lerp(0.25, 2.55, amp));
        setRot(this.keeper.rightArm.shoulder, -0.15, 0, lerp(-0.25, -2.55, amp));
        setRot(this.keeper.leftArm.elbow, -0.25, 0, 0);
        setRot(this.keeper.rightArm.elbow, -0.25, 0, 0);
      } else {
        // Discussion huddle: bowler, keeper & slip gather mid-pitch gesturing with hands!
        const hk = smooth(range01(aT, 1.85, 3.6));
        const huddleCenter = new THREE.Vector3(-1.4, 0, -6.2);
        const bowlGoal = new THREE.Vector3(-0.3, 0, -4.9);
        const keepGoal = new THREE.Vector3(-2.3, 0, -6.6);
        const slipGoal = new THREE.Vector3(-2.0, 0, -7.8);

        const moveMember = (m, goal, phaseOff) => {
          const dist = Math.hypot(goal.x - m.root.position.x, goal.z - m.root.position.z);
          if (dist > 0.35 && hk < 0.95) {
            m.root.position.x += (goal.x - m.root.position.x) * 0.04;
            m.root.position.z += (goal.z - m.root.position.z) * 0.04;
            m.root.lookAt(goal.x, 0, goal.z);
            applyRunPose(m, elapsed * 6.0 + phaseOff, 0.38);
          } else {
            m.root.lookAt(huddleCenter.x, 0, huddleCenter.z);
            applyUmpireIdlePose(m, Math.sin(elapsed * 2.0 + phaseOff), false);
            // Natural animated hand gestures discussing the appeal!
            const g = Math.sin(elapsed * 3.8 + phaseOff);
            setRot(m.rightArm.shoulder, -0.78 + g * 0.25, 0.15, -0.28 + Math.abs(g) * 0.18);
            setRot(m.rightArm.elbow, -1.05 - g * 0.25, 0, 0);
            m.head.rotation.y = Math.sin(elapsed * 1.9 + phaseOff) * 0.22;
          }
        };

        moveMember(this.bowler, bowlGoal, 0.0);
        moveMember(this.keeper, keepGoal, 1.4);
        if (this.fielders[0]) moveMember(this.fielders[0], slipGoal, 2.7);
      }
      return;
    }

    // 3. Wicket / Caught celebration!
    if (outcome === 'WICKET' || outcome === 'CAUGHT') {
      const ck = smooth(range01(t, 0, 0.4));
      this.bowler.pelvis.position.y = 0.92 + Math.abs(Math.sin(t * 7.5)) * 0.06 * Math.exp(-t * 0.6);
      setRot(this.bowler.leftArm.shoulder, -0.2, 0, lerp(0.2, 2.75, ck));
      setRot(this.bowler.rightArm.shoulder, -0.2, 0, lerp(-0.2, -2.75, ck));
      setRot(this.bowler.leftArm.elbow, -0.3, 0, 0);
      setRot(this.bowler.rightArm.elbow, -0.3, 0, 0);
      setRot(this.bowler.spine, -0.08, 0, 0);
      return;
    }

    // 4. Normal post-ball settle (batsman recovers from follow-through, keeper stands up, chaser throws back)
    const settle = smooth(range01(t, 0.2, 1.4));
    if (this.batsman) {
      this.batsman.pelvis.position.y = lerp(this.batsman.pelvis.position.y, 0.89, 0.06 * settle);
      if (t > 0.9) {
        this._applyBatsmanStance(this.batsman, 0.08, Math.max(0, Math.sin(elapsed * 3.2)) * 0.35, Math.sin(elapsed * 2.2));
      }
    }

    // Bowler turns calmly to watch ball / jogs back toward umpire
    if (t > 0.5) {
      applyUmpireIdlePose(this.bowler, Math.sin(elapsed * 2.1), false);
      if (outcome === 'FOUR' || outcome === 'SIX') {
        // Hands on hips slightly disappointed
        setRot(this.bowler.leftArm.shoulder, 0.15, 0, 0.62);
        setRot(this.bowler.rightArm.shoulder, 0.15, 0, -0.62);
        setRot(this.bowler.leftArm.elbow, -1.25, 0, 0);
        setRot(this.bowler.rightArm.elbow, -1.25, 0, 0);
      }
    }

    // Keeper rises slightly after collecting
    if (t > 0.35) {
      this._applyKeeperCrouchPose(this.keeper, lerp(0.82, 0.38, settle), 0.15 * settle, Math.sin(elapsed * 2.5));
    }

    // Chasing fielder stands up and executes overarm return throw toward keeper!
    if (this.chaserIdx >= 0 && this.fielders[this.chaserIdx]) {
      const ch = this.fielders[this.chaserIdx];
      ch.root.lookAt(0, 0, STUMPS_Z);
      if (t < 0.75) {
        const th = smooth(range01(t, 0.15, 0.65));
        applyFielderReadyPose(ch, lerp(0.75, 0.2, th), 0);
        setRot(ch.rightArm.shoulder, lerp(1.4, Math.PI * 1.35, th), 0, -0.25);
        setRot(ch.rightArm.elbow, lerp(-0.5, -0.25, th), 0, 0);
      } else {
        applyFielderReadyPose(ch, 0.18, Math.sin(elapsed * 2.3));
      }
    }
  }
}
