/**
 * API client for the Python FastAPI linear algebra backend (NumPy & SciPy).
 *
 * Always prefers the live FastAPI backend first. If the backend is unreachable
 * (e.g. not started yet, or offline during a live demo), seamlessly falls back
 * to the mathematically identical pure-JS solver (`linalgFallback.js`) so the
 * Rank-Nullity banner, Math Panel, RMSE chart, and LBW Review ALWAYS work!
 */

import {
  analyzeCamerasLocal,
  reconstructLocal,
  errorCurveLocal,
  predictLbwLocal,
} from './linalgFallback.js';

const CANDIDATE_BASES = [
  import.meta.env?.VITE_API_URL || null,
  '/api',
  'http://127.0.0.1:8000',
].filter(Boolean);

let activeBase = CANDIDATE_BASES[0];

async function request(path, options = {}) {
  const basesToTry = [activeBase, ...CANDIDATE_BASES.filter((b) => b !== activeBase)];
  let lastError = null;

  for (const base of basesToTry) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1600);
      const res = await fetch(`${base}${path}`, {
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        ...options,
      });
      clearTimeout(timer);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text}`);
      }
      activeBase = base;
      const data = await res.json();
      if (data && typeof data === 'object' && !data.source) data.source = 'backend';
      return data;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Backend unreachable');
}

export const api = {
  checkHealth() {
    return request('/health');
  },

  async analyzeCameras(cameras) {
    try {
      return await request('/analyze', {
        method: 'POST',
        body: JSON.stringify({ cameras }),
      });
    } catch {
      return analyzeCamerasLocal(cameras);
    }
  },

  async reconstruct(cameras, observations, truePoints = null, noiseStd = 0, seed = 42) {
    try {
      return await request('/reconstruct', {
        method: 'POST',
        body: JSON.stringify({ cameras, observations, truePoints, noiseStd, seed }),
      });
    } catch {
      return reconstructLocal(cameras, observations, truePoints, noiseStd, seed);
    }
  },

  async errorCurve(cameras, truePoints, noiseStd = 0.04, trials = 10, seed = 42) {
    try {
      return await request('/error-curve', {
        method: 'POST',
        body: JSON.stringify({ cameras, truePoints, noiseStd, trials, seed }),
      });
    } catch {
      return errorCurveLocal(cameras, truePoints, noiseStd, trials, seed);
    }
  },

  async predictLbw(points, times, bounceIndex = null, stumpsZ = -10.06, impactPoint = null) {
    try {
      return await request('/lbw', {
        method: 'POST',
        body: JSON.stringify({ points, times, bounceIndex, stumpsZ, impactPoint }),
      });
    } catch {
      return predictLbwLocal(points, times, bounceIndex, stumpsZ, impactPoint);
    }
  },
};
