/**
 * Articulated 3D Cricket Player Rig Builder
 * -----------------------------------------
 * Builds anatomically proportioned, fully rigged hierarchical Three.js characters
 * with independent joint pivots so every player moves naturally like a real cricketer:
 *   root -> pelvis -> (spine -> chest -> (neck -> head, L/R shoulder -> upperArm -> elbow -> forearm -> wrist/hand))
 *                   -> (L/R hip -> thigh -> knee -> shin -> ankle/foot)
 *
 * Kits match the IND vs AUS visual palette from the reference clip:
 *   - Batting team (IND): Royal Blue jersey + Saffron/Orange shoulders, dark navy helmet w/ grille, white pads & gloves
 *   - Bowling/Fielding team (AUS): Deep Forest Green jersey + Canary Gold shoulders/stripes, dark green cap/pads
 *   - Umpires: Burgundy/Maroon shirt, dark charcoal trousers, wide-brim cream sun hat
 */

import * as THREE from 'three';

export const KITS = {
  BAT_IND: {
    jersey: 0x1d4ed8,      // Royal Blue
    jerseyAccent: 0xf97316, // Saffron Orange trim
    trouser: 0x1e40af,
    helmet: 0x0f2557,
    cap: 0x0f2557,
    pad: 0xf1f5f9,
    padTrim: 0x1d4ed8,
    glove: 0xf8fafc,
    gloveAccent: 0x1d4ed8,
    shoe: 0xf8fafc,
    shoeAccent: 0xf97316,
    ring: 0x3b82f6,
    skin: 0xb87b56,
    hair: 0x1f1916,
  },
  FIELD_AUS: {
    jersey: 0x114b3c,      // Classic Deep Australian Green
    jerseyAccent: 0xfacc15, // Canary Gold shoulders/trim
    trouser: 0x0f3b31,
    helmet: 0x0f3b31,
    cap: 0x0f3b31,
    pad: 0x114b3c,
    padTrim: 0xfacc15,
    glove: 0xfef08a,
    gloveAccent: 0x114b3c,
    shoe: 0xf8fafc,
    shoeAccent: 0xfacc15,
    ring: 0xfacc15,
    skin: 0xdcb192,
    hair: 0x3a2618,
  },
  UMP: {
    jersey: 0x881337,      // Classic Burgundy / Maroon Umpire shirt
    jerseyAccent: 0xf1f5f9,
    trouser: 0x1e293b,
    hat: 0xd6cfc2,         // Wide-brim cream sun hat
    hatBand: 0x334155,
    shoe: 0xf8fafc,
    shoeAccent: 0x94a3b8,
    ring: 0xe2e8f0,
    skin: 0xcfa181,
    hair: 0x3f3a36,
  },
};

const SKIN_TONES = [0xb87b56, 0xc78f6a, 0xd8ad8c, 0x9f6543, 0xe0bba0, 0x8f5637];
const HAIR_TONES = [0x1b1614, 0x2a1f18, 0x422d1f, 0x573b26, 0x151515, 0x38281c];

function mat(color, roughness = 0.68, metalness = 0.04) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function makeJerseyBackTexture(jerseyHex, accentHex, numberText) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = `#${jerseyHex.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = `#${accentHex.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 0, 16, 128);
  ctx.fillRect(112, 0, 16, 128);
  ctx.fillRect(0, 0, 128, 18);
  if (numberText) {
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(numberText), 64, 72);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addShadow(mesh) {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createWillowBat() {
  const bat = new THREE.Group();

  // Grip handle (extends along +Y from grip origin)
  const grip = addShadow(new THREE.Mesh(
    new THREE.CylinderGeometry(0.017, 0.019, 0.28, 10),
    mat(0x0f172a, 0.85),
  ));
  grip.position.y = 0.14;
  bat.add(grip);

  // Subtle green/blue top grip ring
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.019, 0.019, 0.04, 10),
    mat(0x2563eb, 0.7),
  );
  band.position.y = 0.22;
  bat.add(band);

  // Shoulders taper
  const shoulder = addShadow(new THREE.Mesh(
    new THREE.BoxGeometry(0.088, 0.08, 0.036),
    mat(0xe3be81, 0.45),
  ));
  shoulder.position.y = -0.02;
  bat.add(shoulder);

  // Sculpted English willow blade (extends along -Y from handle base)
  const blade = addShadow(new THREE.Mesh(
    new THREE.BoxGeometry(0.108, 0.56, 0.042),
    mat(0xebca8f, 0.42),
  ));
  blade.position.y = -0.32;
  bat.add(blade);

  // Slight spine ridge on back face for realism
  const spine = addShadow(new THREE.Mesh(
    new THREE.BoxGeometry(0.034, 0.46, 0.018),
    mat(0xd7ae6c, 0.48),
  ));
  spine.position.set(0, -0.32, -0.025);
  bat.add(spine);

  // Toe guard
  const toe = addShadow(new THREE.Mesh(
    new THREE.BoxGeometry(0.106, 0.028, 0.044),
    mat(0x1f2937, 0.75),
  ));
  toe.position.y = -0.605;
  bat.add(toe);

  // Front sticker accents (crisp modern cricket bat look)
  const sticker = new THREE.Mesh(
    new THREE.BoxGeometry(0.072, 0.16, 0.004),
    mat(0x1d4ed8, 0.4),
  );
  sticker.position.set(0, -0.24, 0.023);
  bat.add(sticker);

  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.072, 0.035, 0.005),
    mat(0xf97316, 0.4),
  );
  stripe.position.set(0, -0.18, 0.024);
  bat.add(stripe);

  return bat;
}

function createCricketBall() {
  const ball = new THREE.Group();
  const sphere = addShadow(new THREE.Mesh(
    new THREE.SphereGeometry(0.042, 12, 10),
    mat(0xc81e1e, 0.32, 0.1),
  ));
  ball.add(sphere);
  const seam = new THREE.Mesh(
    new THREE.TorusGeometry(0.0425, 0.005, 6, 18),
    new THREE.MeshBasicMaterial({ color: 0xf8fafc }),
  );
  ball.add(seam);
  return ball;
}

function createContactShadow(radius, ringHex) {
  const g = new THREE.Group();
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 24),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.30, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.016;
  g.add(shadow);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(radius - 0.042, radius, 28),
    new THREE.MeshBasicMaterial({
      color: ringHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;
  g.add(ring);
  return g;
}

/**
 * Create a single articulated limb (upper + elbow/knee pivot + lower + hand/foot).
 */
function buildArm(side, { jerseyMat, skinMat, gloveMat, isKeeper, isBatter }) {
  const sign = side === 'L' ? 1 : -1; // +X is character's left when facing +Z
  const shoulder = new THREE.Group();
  shoulder.position.set(sign * 0.215, 0.43, 0);

  // Shoulder cap / short sleeve
  const sleeve = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.14, 6, 10), jerseyMat));
  sleeve.position.y = -0.07;
  sleeve.rotation.z = sign * 0.08;
  shoulder.add(sleeve);

  // Upper arm
  const upper = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.20, 6, 10), skinMat));
  upper.position.y = -0.17;
  shoulder.add(upper);

  // Elbow pivot
  const elbow = new THREE.Group();
  elbow.position.set(0, -0.30, 0);
  shoulder.add(elbow);

  // Forearm (slightly tapered)
  const forearm = addShadow(new THREE.Mesh(
    new THREE.CapsuleGeometry(0.039, 0.21, 6, 10),
    isBatter ? mat(0xf8fafc, 0.5) : skinMat, // White sweatband / full-sleeve look on batter
  ));
  forearm.position.y = -0.13;
  elbow.add(forearm);

  // Wrist + Hand / Glove
  const wrist = new THREE.Group();
  wrist.position.set(0, -0.26, 0);
  elbow.add(wrist);

  if (isKeeper) {
    // Big padded wicketkeeping gloves!
    const mitt = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.135, 0.07), gloveMat));
    mitt.position.y = -0.055;
    wrist.add(mitt);
    const cuff = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.046, 0.09, 10), mat(0x114b3c, 0.6)));
    cuff.position.y = 0.03;
    wrist.add(cuff);
  } else if (isBatter) {
    // Sculpted batting glove
    const glove = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.105, 0.068), gloveMat));
    glove.position.y = -0.045;
    wrist.add(glove);
  } else {
    const hand = addShadow(new THREE.Mesh(new THREE.SphereGeometry(0.043, 8, 8), skinMat));
    hand.scale.set(0.9, 1.15, 0.72);
    hand.position.y = -0.035;
    wrist.add(hand);
  }

  return { shoulder, elbow, wrist };
}

function buildLeg(side, { trouserMat, padMat, padTrimMat, shoeMat, shoeAccentMat, hasPads }) {
  const sign = side === 'L' ? 1 : -1;
  const hip = new THREE.Group();
  hip.position.set(sign * 0.108, -0.04, 0);

  // Thigh
  const thigh = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.074, 0.28, 6, 10), trouserMat));
  thigh.position.y = -0.20;
  hip.add(thigh);

  // Knee pivot
  const knee = new THREE.Group();
  knee.position.set(0, -0.42, 0);
  hip.add(knee);

  // Calf / lower trouser
  const shin = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.060, 0.29, 6, 10), trouserMat));
  shin.position.y = -0.20;
  knee.add(shin);

  if (hasPads) {
    // Realistic front cricket batting/keeping pad with knee roll & vertical bolsters!
    const padBody = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.43, 0.072), padMat));
    padBody.position.set(0, -0.175, 0.062);
    knee.add(padBody);

    const kneeRoll = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.148, 10), padMat));
    kneeRoll.rotation.z = Math.PI / 2;
    kneeRoll.position.set(0, 0.015, 0.065);
    knee.add(kneeRoll);

    const topWing = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.138, 0.11, 0.056), padMat));
    topWing.position.set(0, 0.095, 0.056);
    knee.add(topWing);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.148, 0.025, 0.075), padTrimMat);
    trim.position.set(0, -0.045, 0.064);
    knee.add(trim);
  }

  // Ankle + Cricket Shoe (facing +Z)
  const ankle = new THREE.Group();
  ankle.position.set(0, -0.41, 0);
  knee.add(ankle);

  const foot = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.068, 0.22), shoeMat));
  foot.position.set(0, -0.028, 0.055);
  ankle.add(foot);

  const sole = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.018, 0.228), shoeAccentMat);
  sole.position.set(0, -0.058, 0.055);
  ankle.add(sole);

  return { hip, knee, ankle };
}

/**
 * Create a complete articulated cricket player facing local +Z, feet resting at y = 0.
 *
 * Standing heights:
 *  - pelvis sits at y = 0.92 m (hip height)
 *  - top of head ~ 1.78 m (scaled slightly per player height)
 */
export function createCricketPlayer({
  role = 'fielder', // 'batsman' | 'nonstriker' | 'bowler' | 'keeper' | 'fielder' | 'umpire'
  kitKey = 'FIELD_AUS',
  jerseyNumber = null,
  height = 1.80,
  skinIdx = 0,
  hairIdx = 0,
  hand = 'R',
  longSleeve = false,
} = {}) {
  const kit = KITS[kitKey] || KITS.FIELD_AUS;
  const isBatter = role === 'batsman' || role === 'nonstriker';
  const isKeeper = role === 'keeper';
  const isUmpire = role === 'umpire';

  const skinColor = isUmpire ? kit.skin : SKIN_TONES[skinIdx % SKIN_TONES.length];
  const hairColor = isUmpire ? kit.hair : HAIR_TONES[hairIdx % HAIR_TONES.length];

  const jerseyMat = mat(kit.jersey, 0.66);
  const accentMat = mat(kit.jerseyAccent, 0.6);
  const trouserMat = mat(kit.trouser, 0.72);
  const skinMat = mat(skinColor, 0.62);
  const hairMat = mat(hairColor, 0.85);
  const padMat = mat(kit.pad || 0xf1f5f9, 0.55);
  const padTrimMat = mat(kit.padTrim || kit.jersey, 0.5);
  const gloveMat = mat(kit.glove || 0xf8fafc, 0.5);
  const shoeMat = mat(kit.shoe || 0xf8fafc, 0.55);
  const shoeAccentMat = mat(kit.shoeAccent || kit.jerseyAccent, 0.5);

  const root = new THREE.Group();
  root.add(createContactShadow(isKeeper ? 0.52 : 0.42, kit.ring));

  // Scale inner skeleton proportionally to target height
  const rigScale = height / 1.80;
  const skeleton = new THREE.Group();
  skeleton.scale.setScalar(rigScale);
  root.add(skeleton);

  // Pelvis pivot (natural center of gravity!)
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.92, 0);
  skeleton.add(pelvis);

  const hipsMesh = addShadow(new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.16, 0.21),
    trouserMat,
  ));
  hipsMesh.position.y = 0.02;
  pelvis.add(hipsMesh);

  // Subtle belt / waistband
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.328, 0.032, 0.218), accentMat);
  belt.position.y = 0.09;
  pelvis.add(belt);

  // Spine -> Chest
  const spine = new THREE.Group();
  spine.position.set(0, 0.10, 0);
  pelvis.add(spine);

  const abdomen = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.20, 0.195), jerseyMat));
  abdomen.position.y = 0.09;
  spine.add(abdomen);

  const chest = new THREE.Group();
  chest.position.set(0, 0.18, 0);
  spine.add(chest);

  const backTex = makeJerseyBackTexture(kit.jersey, kit.jerseyAccent, isUmpire ? null : jerseyNumber);
  const torsoMats = [
    jerseyMat, // +X
    jerseyMat, // -X
    jerseyMat, // +Y
    jerseyMat, // -Y
    jerseyMat, // +Z front
    new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.65 }), // -Z back w/ number!
  ];
  const torso = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.355, 0.34, 0.215), torsoMats));
  torso.position.y = 0.17;
  chest.add(torso);

  // Shoulder trim panels for sharp team readability
  if (!isUmpire) {
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.095, 0.045, 12), accentMat);
    collar.position.set(0, 0.35, 0.01);
    chest.add(collar);

    const chestStripe = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.055, 0.22), accentMat);
    chestStripe.position.set(0, 0.28, 0);
    chest.add(chestStripe);
  } else {
    // Umpire crisp shirt collar + pockets
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.092, 0.05, 12), mat(0xffffff, 0.6));
    collar.position.set(0, 0.35, 0.005);
    chest.add(collar);
  }

  // Neck & Head (independent look-at / ball tracking!)
  const neck = new THREE.Group();
  neck.position.set(0, 0.35, 0);
  chest.add(neck);

  const neckMesh = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.064, 0.10, 10), skinMat));
  neckMesh.position.y = 0.04;
  neck.add(neckMesh);

  const head = new THREE.Group();
  head.position.set(0, 0.11, 0);
  neck.add(head);

  const skull = addShadow(new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), skinMat));
  skull.scale.set(0.92, 1.06, 0.98);
  skull.position.y = 0.08;
  head.add(skull);

  // Simple crisp nose & brow for clear head facing direction
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.042, 0.036), skinMat);
  nose.position.set(0, 0.072, 0.108);
  head.add(nose);

  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), eyeMat);
  eyeL.position.set(0.034, 0.095, 0.096);
  const eyeR = eyeL.clone();
  eyeR.position.x = -0.034;
  head.add(eyeL, eyeR);

  // Hair cap
  const hair = addShadow(new THREE.Mesh(
    new THREE.SphereGeometry(0.118, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat,
  ));
  hair.scale.set(0.94, 1.02, 1.0);
  hair.position.set(0, 0.086, -0.006);
  head.add(hair);

  // Headgear per role
  if (isBatter) {
    // Full cricket helmet with peak + face grille!
    const helmetMat = mat(kit.helmet, 0.35, 0.15);
    const dome = addShadow(new THREE.Mesh(
      new THREE.SphereGeometry(0.132, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
      helmetMat,
    ));
    dome.position.set(0, 0.095, -0.008);
    head.add(dome);

    const earGuard = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.255, 0.09, 0.12), helmetMat));
    earGuard.position.set(0, 0.045, -0.01);
    head.add(earGuard);

    const peak = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.018, 0.10), helmetMat));
    peak.position.set(0, 0.11, 0.115);
    peak.rotation.x = 0.2;
    head.add(peak);

    // Metallic protective grille
    const grilleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.75, roughness: 0.3 });
    for (let gy = 0; gy < 3; gy++) {
      const bar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.005, 0.005, 0.16, 6),
        grilleMat,
      );
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, 0.018 + gy * 0.028, 0.132);
      head.add(bar);
    }
    const chinBar = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.014, 0.016), grilleMat);
    chinBar.position.set(0, 0.002, 0.122);
    head.add(chinBar);
  } else if (isUmpire) {
    // Classic wide-brim cream umpire sun hat!
    const hatMat = mat(kit.hat, 0.85);
    const brim = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.23, 0.016, 22), hatMat));
    brim.position.set(0, 0.145, 0);
    head.add(brim);

    const crown = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.118, 0.11, 16), hatMat));
    crown.position.set(0, 0.195, 0);
    head.add(crown);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.119, 0.119, 0.024, 16), mat(kit.hatBand, 0.7));
    band.position.set(0, 0.162, 0);
    head.add(band);

    // Crisp umpire moustache for character!
    const stache = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.016, 0.02), hairMat);
    stache.position.set(0, 0.042, 0.105);
    head.add(stache);
  } else if (role === 'keeper' || role === 'fielder') {
    // Cricket cap / baseball cap
    const capMat = mat(kit.cap, 0.7);
    const capDome = addShadow(new THREE.Mesh(
      new THREE.SphereGeometry(0.122, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.54),
      capMat,
    ));
    capDome.position.set(0, 0.095, -0.005);
    head.add(capDome);

    const visor = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.014, 0.095), capMat));
    visor.position.set(0, 0.105, 0.115);
    visor.rotation.x = 0.14;
    head.add(visor);
  }

  // Arms (full sleeves for umpire / optional long sleeve player)
  const armSkin = (isUmpire || longSleeve) ? jerseyMat : skinMat;
  const leftArm = buildArm('L', { jerseyMat, skinMat: armSkin, gloveMat, isKeeper, isBatter });
  const rightArm = buildArm('R', { jerseyMat, skinMat: armSkin, gloveMat, isKeeper, isBatter });
  chest.add(leftArm.shoulder, rightArm.shoulder);

  // Legs
  const hasPads = isBatter || isKeeper;
  const leftLeg = buildLeg('L', { trouserMat, padMat, padTrimMat, shoeMat, shoeAccentMat, hasPads });
  const rightLeg = buildLeg('R', { trouserMat, padMat, padTrimMat, shoeMat, shoeAccentMat, hasPads });
  pelvis.add(leftLeg.hip, rightLeg.hip);

  // Attached props
  let bat = null;
  if (isBatter) {
    bat = createWillowBat();
    // Mount bat on lead/bottom hand wrist so swing is locked cleanly to arm!
    const batHand = hand === 'L' ? leftArm.wrist : rightArm.wrist;
    bat.position.set(0, -0.04, 0.02);
    batHand.add(bat);
  }

  let handBall = null;
  if (role === 'bowler') {
    handBall = createCricketBall();
    const ballHand = hand === 'L' ? leftArm.wrist : rightArm.wrist;
    ballHand.position.set(0, -0.26, 0);
    handBall.position.set(0, -0.055, 0.02);
    ballHand.add(handBall);
  }

  return {
    root,
    skeleton,
    pelvis,
    spine,
    chest,
    neck,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    bat,
    handBall,
    role,
    hand,
    height,
    homePos: new THREE.Vector3(),
    _phase: 0,
    _vel: new THREE.Vector3(),
  };
}
