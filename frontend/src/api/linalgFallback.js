/**
 * Pure-JavaScript exact Linear Algebra fallback (mirrors backend/linalg_utils.py).
 *
 * The Python FastAPI backend (NumPy & SciPy) is ALWAYS tried first.
 * Only when the backend is unreachable (e.g. offline laptop or sleeping cloud dyno),
 * this module provides mathematically identical SVD / Rank-Nullity / lstsq / LBW results
 * so the UI, Rank-Nullity banner, Math Panel, RMSE chart, and LBW Review NEVER break!
 */

const STUMPS_Z = -10.06;
const STUMPS_HALF_WIDTH = 0.1143;
const STUMPS_HEIGHT = 0.711;
const BALL_RADIUS = 0.0356;
const RANK_TOL = 1e-6;

function round(x, d = 6) {
  const f = 10 ** d;
  const v = Math.round(x * f) / f;
  return Object.is(v, -0) ? 0 : v;
}

export function cameraBasis(azimuthDeg, elevationDeg) {
  const az = (Number(azimuthDeg) * Math.PI) / 180;
  const el = (Number(elevationDeg) * Math.PI) / 180;
  const px = Math.cos(el) * Math.sin(az);
  const py = Math.sin(el);
  const pz = Math.cos(el) * Math.cos(az);
  const fLen = Math.hypot(px, py, pz) || 1;
  const forward = [-px / fLen, -py / fLen, -pz / fLen];

  let wup = [0, 1, 0];
  if (Math.abs(forward[0] * wup[0] + forward[1] * wup[1] + forward[2] * wup[2]) > 0.999) {
    wup = [0, 0, -1];
  }
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const norm = (v) => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const right = norm(cross(forward, wup));
  const up = norm(cross(right, forward));
  return { right, up, forward };
}

function stackCameras(cameras) {
  const matrices = [];
  const forwards = [];
  const stacked = [];
  for (const cam of cameras) {
    const { right, up, forward } = cameraBasis(cam.azimuth, cam.elevation);
    matrices.push([right, up]);
    forwards.push(forward);
    stacked.push(right, up);
  }
  return { stacked, matrices, forwards };
}

/** Exact symmetric 3x3 Jacobi eigendecomposition of M = A^T A (sorted descending). */
function eigenSym3x3(mat) {
  const A = [
    [mat[0][0], mat[0][1], mat[0][2]],
    [mat[1][0], mat[1][1], mat[1][2]],
    [mat[2][0], mat[2][1], mat[2][2]],
  ];
  const V = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let iter = 0; iter < 50; iter++) {
    let p = 0, q = 1;
    let maxOff = Math.abs(A[0][1]);
    if (Math.abs(A[0][2]) > maxOff) { maxOff = Math.abs(A[0][2]); p = 0; q = 2; }
    if (Math.abs(A[1][2]) > maxOff) { maxOff = Math.abs(A[1][2]); p = 1; q = 2; }
    if (maxOff < 1e-13) break;

    const app = A[p][p], aqq = A[q][q], apq = A[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi), s = Math.sin(phi);

    for (let i = 0; i < 3; i++) {
      if (i !== p && i !== q) {
        const aip = A[i][p], aiq = A[i][q];
        A[i][p] = A[p][i] = c * aip - s * aiq;
        A[i][q] = A[q][i] = s * aip + c * aiq;
      }
    }
    A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    A[p][q] = A[q][p] = 0;

    for (let i = 0; i < 3; i++) {
      const vip = V[i][p], viq = V[i][q];
      V[i][p] = c * vip - s * viq;
      V[i][q] = s * vip + c * viq;
    }
  }
  const pairs = [0, 1, 2].map((i) => ({
    val: Math.max(0, A[i][i]),
    vec: [V[0][i], V[1][i], V[2][i]],
  }));
  pairs.sort((a, b) => b.val - a.val);
  return pairs;
}

/** Full SVD of (m x 3) matrix A via A^T A eigen decomposition. */
function svdTall(A) {
  const m = A.length;
  const AtA = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < m; i++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        AtA[r][c] += A[i][r] * A[i][c];
      }
    }
  }
  const pairs = eigenSym3x3(AtA);
  const sigmas = pairs.map((p) => Math.sqrt(p.val));
  const Vcols = pairs.map((p) => p.vec);
  const rank = sigmas.filter((s) => s > RANK_TOL).length;

  // Orthonormal left singular vectors u_j = (A v_j) / sigma_j for j < rank
  const Ucols = [];
  for (let j = 0; j < rank; j++) {
    const s = sigmas[j];
    const v = Vcols[j];
    const u = new Array(m);
    for (let i = 0; i < m; i++) {
      u[i] = (A[i][0] * v[0] + A[i][1] * v[1] + A[i][2] * v[2]) / s;
    }
    Ucols.push(u);
  }
  return { sigmas, Vcols, Ucols, rank };
}

function colsToMatrix(cols, numRows) {
  if (!cols.length) return Array.from({ length: numRows }, () => []);
  return Array.from({ length: numRows }, (_, r) => cols.map((col) => round(col[r])));
}

/** Solve minimum-norm least squares A * p = b using truncated SVD. */
function lstsqSolve3(svd, b) {
  const p = [0, 0, 0];
  for (let j = 0; j < svd.rank; j++) {
    const u = svd.Ucols[j];
    const v = svd.Vcols[j];
    const s = svd.sigmas[j];
    let dot = 0;
    for (let i = 0; i < b.length; i++) dot += u[i] * b[i];
    const coeff = dot / s;
    p[0] += coeff * v[0];
    p[1] += coeff * v[1];
    p[2] += coeff * v[2];
  }
  return p;
}

/** Deterministic seeded RNG (Mulberry32 + Box-Muller Gaussian). */
function makeRng(seed = 42) {
  let a = (seed >>> 0) || 42;
  const rand = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    const u1 = Math.max(1e-12, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
}

/** Solve small linear system M * x = y (Gaussian elimination with partial pivoting). */
function solveSmallSystem(M, y) {
  const n = y.length;
  const A = M.map((row, i) => [...row, y[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    }
    [A[col], A[piv]] = [A[piv], A[col]];
    const diag = A[col][col] || 1e-12;
    for (let j = col; j <= n; j++) A[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = A[r][col];
      for (let j = col; j <= n; j++) A[r][j] -= f * A[col][j];
    }
  }
  return A.map((row) => row[n]);
}

function fitPolyLstsq(X, y) {
  const k = X[0].length;
  const XtX = Array.from({ length: k }, () => new Array(k).fill(0));
  const Xty = new Array(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let r = 0; r < k; r++) {
      Xty[r] += X[i][r] * y[i];
      for (let c = 0; c < k; c++) XtX[r][c] += X[i][r] * X[i][c];
    }
  }
  // Tiny Tikhonov stabilizer for near-collinear short segments
  for (let r = 0; r < k; r++) XtX[r][r] += 1e-10;
  return solveSmallSystem(XtX, Xty);
}

// ---------- PUBLIC FALLBACK API ----------

export function analyzeCamerasLocal(cameras) {
  const { stacked, matrices, forwards } = stackCameras(cameras);
  const svd = svdTall(stacked);
  const rank = svd.rank;
  const nullity = 3 - rank;

  const nsCols = rank < 3 ? svd.Vcols.slice(rank) : [];
  const cond = rank === 3 && svd.sigmas[2] > 1e-12 ? svd.sigmas[0] / svd.sigmas[2] : null;

  // Detect parallel / opposite camera pairs
  const parallelPairs = [];
  let minAngle = 180;
  for (let i = 0; i < forwards.length; i++) {
    for (let j = i + 1; j < forwards.length; j++) {
      const dot = Math.min(1, Math.abs(
        forwards[i][0] * forwards[j][0] +
        forwards[i][1] * forwards[j][1] +
        forwards[i][2] * forwards[j][2],
      ));
      const ang = (Math.acos(dot) * 180) / Math.PI;
      if (ang < minAngle) minAngle = ang;
      if (ang <= 5.0) parallelPairs.push({ camA: i, camB: j, angleDeg: round(ang, 2) });
    }
  }

  let geometryQuality = 'good';
  let warningMessage = null;
  const hasParallelWarning = cameras.length >= 2 && (nullity >= 1 || parallelPairs.length > 0);
  if (hasParallelWarning) {
    geometryQuality = 'degenerate';
    warningMessage = 'Parallel / opposite camera directions — Nullity stays 1! Move a camera to break collinearity.';
  } else if (cameras.length >= 2 && cond !== null && cond > 8.0) {
    geometryQuality = 'weak';
    warningMessage = `Weak camera angle (${minAngle.toFixed(1)}°, cond=${cond.toFixed(1)}) — depth accuracy reduced.`;
  }

  const perCamera = cameras.map((cam, idx) => {
    const mat = matrices[idx];
    const cs = svdTall(mat);
    return {
      index: idx,
      name: cam.name || `Cam ${idx + 1}`,
      azimuth: Number(cam.azimuth),
      elevation: Number(cam.elevation),
      matrix: mat.map((r) => r.map((v) => round(v))),
      right: mat[0].map((v) => round(v)),
      up: mat[1].map((v) => round(v)),
      forward: forwards[idx].map((v) => round(v)),
      rank: cs.rank,
      nullity: 3 - cs.rank,
      nullSpaceBasis: colsToMatrix(cs.rank < 3 ? cs.Vcols.slice(cs.rank) : [], 3),
      rangeBasis: colsToMatrix(cs.Ucols, 2),
    };
  });

  return {
    cameras: perCamera,
    stackedMatrix: stacked.map((r) => r.map((v) => round(v))),
    stackedShape: [stacked.length, 3],
    domainDimension: 3,
    rank,
    nullity,
    rankNullityCheck: {
      rank,
      nullity,
      sum: rank + nullity,
      domainDimension: 3,
      holds: rank + nullity === 3,
      equation: `Rank ${rank} + Nullity ${nullity} = 3`,
    },
    nullSpaceBasis: colsToMatrix(nsCols, 3),
    rangeBasis: colsToMatrix(svd.Ucols, stacked.length),
    singularValues: svd.sigmas.map((s) => round(s)),
    conditionNumber: cond !== null ? round(cond, 4) : null,
    minPairAngleDeg: cameras.length >= 2 ? round(minAngle, 2) : null,
    geometryQuality,
    warningMessage,
    parallelPairs,
    hasParallelWarning,
    recoverable3D: rank === 3,
    source: 'local',
  };
}

export function reconstructLocal(cameras, observations, truePoints = null, noiseStd = 0, seed = 42) {
  const { stacked } = stackCameras(cameras);
  const svd = svdTall(stacked);
  const nCams = cameras.length;
  const nFrames = observations[0]?.length || 0;
  const randn = makeRng(seed);

  const noisyObs = observations.map((camObs) =>
    camObs.map(([u, v]) => [
      noiseStd > 0 ? u + randn() * noiseStd : u,
      noiseStd > 0 ? v + randn() * noiseStd : v,
    ]),
  );

  const estimated = [];
  const residuals = [];
  for (let f = 0; f < nFrames; f++) {
    const b = [];
    for (let c = 0; c < nCams; c++) b.push(noisyObs[c][f][0], noisyObs[c][f][1]);
    const p = lstsqSolve3(svd, b);
    estimated.push(p.map((v) => round(v)));
    let resSq = 0;
    for (let i = 0; i < stacked.length; i++) {
      const diff = stacked[i][0] * p[0] + stacked[i][1] * p[1] + stacked[i][2] * p[2] - b[i];
      resSq += diff * diff;
    }
    residuals.push(round(Math.sqrt(resSq)));
  }

  let rmse = null, meanError = null, maxError = null;
  const perFrameError = [];
  if (truePoints && truePoints.length === nFrames) {
    let sumSq = 0, sum = 0, mx = 0;
    for (let f = 0; f < nFrames; f++) {
      const err = Math.hypot(
        estimated[f][0] - truePoints[f][0],
        estimated[f][1] - truePoints[f][1],
        estimated[f][2] - truePoints[f][2],
      );
      perFrameError.push(round(err));
      sumSq += err * err;
      sum += err;
      if (err > mx) mx = err;
    }
    rmse = round(Math.sqrt(sumSq / nFrames));
    meanError = round(sum / nFrames);
    maxError = round(mx);
  }

  return {
    estimatedPoints: estimated,
    noisyObservations: noisyObs,
    residuals,
    meanResidual: residuals.length ? round(residuals.reduce((a, b) => a + b, 0) / residuals.length) : 0,
    rank: svd.rank,
    nullity: 3 - svd.rank,
    rankNullityCheck: `Rank ${svd.rank} + Nullity ${3 - svd.rank} = 3`,
    nullSpaceBasis: colsToMatrix(svd.rank < 3 ? svd.Vcols.slice(svd.rank) : [], 3),
    noiseStd,
    perFrameError,
    rmse,
    meanError,
    maxError,
    source: 'local',
  };
}

export function errorCurveLocal(cameras, truePoints, noiseStd = 0.03, trials = 8, seed = 42) {
  const curve = [];
  for (let k = 1; k <= cameras.length; k++) {
    const subset = cameras.slice(0, k);
    const { stacked, matrices } = stackCameras(subset);
    const svd = svdTall(stacked);
    const rmses = [];
    const nTrials = noiseStd === 0 ? 1 : Math.max(1, trials);
    for (let tr = 0; tr < nTrials; tr++) {
      const obs = matrices.map((mat) =>
        truePoints.map((p) => [
          mat[0][0] * p[0] + mat[0][1] * p[1] + mat[0][2] * p[2],
          mat[1][0] * p[0] + mat[1][1] * p[1] + mat[1][2] * p[2],
        ]),
      );
      const rec = reconstructLocal(subset, obs, truePoints, noiseStd, seed + tr * 17 + k * 99);
      rmses.push(rec.rmse ?? 0);
    }
    const mean = rmses.reduce((a, b) => a + b, 0) / rmses.length;
    curve.push({
      numCameras: k,
      rank: svd.rank,
      nullity: 3 - svd.rank,
      meanRmse: round(mean, 5),
      minRmse: round(Math.min(...rmses), 5),
      maxRmse: round(Math.max(...rmses), 5),
    });
  }
  return { curve, noiseStd, trials, source: 'local' };
}

export function predictLbwLocal(points, times, bounceIndex = null, stumpsZ = STUMPS_Z, impactPoint = null) {
  const g = 9.81;
  let bIdx = bounceIndex;
  if (bIdx === null || bIdx === undefined) {
    let minY = Infinity;
    bIdx = 0;
    for (let i = 0; i < points.length; i++) {
      if (points[i][1] < minY) { minY = points[i][1]; bIdx = i; }
    }
  }
  bIdx = Math.max(0, Math.min(bIdx, Math.max(0, points.length - 4)));
  const postPts = points.slice(bIdx);
  const postT = times.slice(bIdx);
  const t0 = postT[0];
  const dts = postT.map((t) => t - t0);

  const [z0, vz] = fitPolyLstsq(dts.map((d) => [1, d]), postPts.map((p) => p[2]));
  const [x0, vx, ax] = fitPolyLstsq(dts.map((d) => [1, d, 0.5 * d * d]), postPts.map((p) => p[0]));
  const [y0, vy] = fitPolyLstsq(dts.map((d) => [1, d]), postPts.map((p, i) => p[1] + 0.5 * g * dts[i] * dts[i]));

  const dtStumps = Math.abs(vz) > 1e-5 ? (stumpsZ - z0) / vz : 0.1;
  const dtStart = dts[dts.length - 1];
  const nSteps = 26;
  const projectedPath = [];
  for (let i = 0; i < nSteps; i++) {
    const f = i / (nSteps - 1);
    const dt = dtStumps < dtStart ? f * Math.max(dtStumps, 0.05) : dtStart + f * (dtStumps + 0.03 - dtStart);
    projectedPath.push([
      round(x0 + vx * dt + 0.5 * ax * dt * dt, 4),
      round(Math.max(0, y0 + vy * dt - 0.5 * g * dt * dt), 4),
      round(z0 + vz * dt, 4),
    ]);
  }

  const impactX = x0 + vx * dtStumps + 0.5 * ax * dtStumps * dtStumps;
  const impactY = y0 + vy * dtStumps - 0.5 * g * dtStumps * dtStumps;
  const pitchX = points[bIdx][0];
  const pitchZ = points[bIdx][2];
  const pitchDist = Math.abs(pitchZ - stumpsZ);

  let pitching = 'In Line';
  if (pitchDist > 18.0) pitching = 'Full Toss';
  else if (pitchX > STUMPS_HALF_WIDTH + BALL_RADIUS) pitching = 'Outside Leg';
  else if (pitchX < -(STUMPS_HALF_WIDTH + BALL_RADIUS)) pitching = 'Outside Off';

  const imp = impactPoint && impactPoint.length === 3 ? impactPoint : points[points.length - 1];
  const impX = imp[0];
  let impactZone = 'IN LINE';
  if (Math.abs(impX) <= STUMPS_HALF_WIDTH) impactZone = 'IN LINE';
  else if (Math.abs(impX) <= STUMPS_HALF_WIDTH + BALL_RADIUS) impactZone = "UMPIRE'S CALL";
  else if (impX < 0) impactZone = 'OUTSIDE OFF';
  else impactZone = 'OUTSIDE LEG';

  const inWStrict = Math.abs(impactX) <= STUMPS_HALF_WIDTH;
  const inHStrict = impactY >= 0 && impactY <= STUMPS_HEIGHT;
  const inWTouch = Math.abs(impactX) <= STUMPS_HALF_WIDTH + BALL_RADIUS;
  const inHTouch = impactY >= 0 && impactY <= STUMPS_HEIGHT + BALL_RADIUS;
  const wickets = (inWStrict && inHStrict) ? 'HITTING' : (inWTouch && inHTouch) ? "UMPIRE'S CALL" : 'MISSING';

  const pitchCm = pitchX * 100;
  let decision = 'NOT OUT';
  let reason = 'Did not satisfy LBW criteria';
  if (pitching === 'Outside Leg') {
    decision = 'NOT OUT';
    reason = `Pitched outside leg stump (${pitchCm >= 0 ? '+' : ''}${pitchCm.toFixed(1)} cm) — ICC Law 36`;
  } else if (impactZone === 'OUTSIDE OFF' && wickets !== 'MISSING') {
    decision = 'NOT OUT';
    reason = `Impact outside off stump (${(impX * 100).toFixed(1)} cm)`;
  } else if (wickets === 'MISSING') {
    decision = 'NOT OUT';
    reason = 'Projected ball misses the stumps';
  } else if (impactZone === "UMPIRE'S CALL" || wickets === "UMPIRE'S CALL") {
    decision = "UMPIRE'S CALL";
    reason = 'Ball edge clips within ±3.56 cm ball radius';
  } else if (impactZone === 'IN LINE' && wickets === 'HITTING') {
    decision = 'OUT';
    reason = `Pitched ${pitching.toLowerCase()}, impact in line, hitting stumps`;
  }

  let detail = '';
  if (impactY > STUMPS_HEIGHT + BALL_RADIUS) detail = `Over stumps by ${((impactY - STUMPS_HEIGHT) * 100).toFixed(0)} cm`;
  else if (impactX < -(STUMPS_HALF_WIDTH + BALL_RADIUS)) detail = `Missing off by ${((Math.abs(impactX) - STUMPS_HALF_WIDTH) * 100).toFixed(0)} cm`;
  else if (impactX > STUMPS_HALF_WIDTH + BALL_RADIUS) detail = `Missing leg by ${((Math.abs(impactX) - STUMPS_HALF_WIDTH) * 100).toFixed(0)} cm`;
  else {
    const stumpName = Math.abs(impactX) < 0.04 ? 'Middle' : impactX < 0 ? 'Off' : 'Leg';
    detail = `${stumpName} stump, ${Math.max(0, impactY * 100).toFixed(0)} cm high`;
  }

  return {
    stumpsZ,
    bounceIndex: bIdx,
    bouncePoint: points[bIdx].map((v) => round(v, 4)),
    padImpactPoint: imp.map((v) => round(v, 4)),
    impactPoint: [round(impactX, 4), round(Math.max(0, impactY), 4), round(stumpsZ, 4)],
    projectedPath,
    pitching,
    pitchOffsetCm: round(pitchCm, 1),
    impact: impactZone,
    wickets,
    decision,
    reason,
    detail,
    timeToStumps: round(dtStumps, 4),
    source: 'local',
  };
}
