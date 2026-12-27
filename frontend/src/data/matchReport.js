/**
 * Real-Life Cricket Pitch Report & Live Weather Report (Open-Meteo, no API key needed).
 * Fetches real current temperature, humidity, wind speed, wind direction, cloud cover,
 * and precipitation chance for iconic IND vs AUS venues, then derives authentic
 * cricket playing conditions (swing, pitch grip, bounce, par score, toss advice).
 */

export const VENUES = [
  {
    id: 'melbourne',
    name: 'MCG, Melbourne',
    lat: -37.82,
    lon: 144.9834,
    surface: 'Drop-in pace & bounce track',
    grassCover: 'Even 4 mm green tinge',
    bounceRating: 'True & steep',
    turnRating: 'Low early, assists wrist-spin Day 3+',
    parScore: 285,
    tossAdvice: 'Bowl first under cloud cover; batters dominate once sun hardens the strip.',
    pitchGrip: 0.36,
    fallbackWeather: { tempC: 21, humidity: 58, windKmh: 16, windDirDeg: 220, cloudPct: 45, rainPct: 15, condition: 'Partly Cloudy' },
  },
  {
    id: 'mumbai',
    name: 'Wankhede, Mumbai',
    lat: 18.9389,
    lon: 72.8258,
    surface: 'Red-soil batting beauty',
    grassCover: 'Light rolled grass',
    bounceRating: 'Consistent, comes onto bat nicely',
    turnRating: 'Good grip for spinners under lights',
    parScore: 315,
    tossAdvice: 'Chase under lights — evening sea breeze aids swing early, dew helps batting late.',
    pitchGrip: 0.62,
    fallbackWeather: { tempC: 29, humidity: 72, windKmh: 14, windDirDeg: 270, cloudPct: 25, rainPct: 10, condition: 'Humid & Clear' },
  },
  {
    id: 'ahmedabad',
    name: 'Narendra Modi Stadium, Ahmedabad',
    lat: 23.0917,
    lon: 72.5975,
    surface: 'Black/red soil balanced pitch',
    grassCover: 'Sparse dry cover',
    bounceRating: 'Even medium bounce',
    turnRating: 'Notable turn with rough patches',
    parScore: 295,
    tossAdvice: 'Bat first and put runs on the board before surface slows down.',
    pitchGrip: 0.72,
    fallbackWeather: { tempC: 31, humidity: 42, windKmh: 11, windDirDeg: 310, cloudPct: 15, rainPct: 5, condition: 'Sunny & Dry' },
  },
];

function weatherCodeToLabel(code) {
  if (code === 0) return 'Clear Sky';
  if (code <= 3) return 'Partly Cloudy';
  if (code <= 48) return 'Hazy / Mist';
  if (code <= 67) return 'Light Rain';
  if (code <= 77) return 'Showers';
  if (code <= 82) return 'Heavy Rain';
  return 'Stormy';
}

/** Map humidity & cloud cover to realistic cricket aerodynamic swing factor (-0.4 to +0.8). */
export function computeSwingFromWeather(weather) {
  const hum = weather.humidity ?? 55;
  const cloud = weather.cloudPct ?? 30;
  return Number(Math.min(0.85, Math.max(0.0, ((hum - 35) / 65) * 0.5 + (cloud / 100) * 0.35)).toFixed(2));
}

/** Convert wind speed (km/h) & direction (deg) to pitch crosswind m/s. */
export function computeCrosswindMs(weather) {
  const speedMs = (weather.windKmh || 0) / 3.6;
  const rad = ((weather.windDirDeg || 0) * Math.PI) / 180;
  return Number((speedMs * Math.sin(rad) * 0.45).toFixed(1));
}

export async function fetchLiveWeather(venueId = 'melbourne') {
  const venue = VENUES.find((v) => v.id === venueId) || VENUES[0];
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${venue.lat}&longitude=${venue.lon}` +
      `&current=temperature_2m,relative_humidity_2m,cloud_cover,wind_speed_10m,wind_direction_10m,weather_code` +
      `&hourly=precipitation_probability&forecast_hours=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const c = data.current || {};
    const rainPct = data.hourly?.precipitation_probability?.[0] ?? 0;
    const weather = {
      tempC: Math.round(c.temperature_2m ?? venue.fallbackWeather.tempC),
      humidity: Math.round(c.relative_humidity_2m ?? venue.fallbackWeather.humidity),
      windKmh: Math.round(c.wind_speed_10m ?? venue.fallbackWeather.windKmh),
      windDirDeg: Math.round(c.wind_direction_10m ?? venue.fallbackWeather.windDirDeg),
      cloudPct: Math.round(c.cloud_cover ?? venue.fallbackWeather.cloudPct),
      rainPct: Math.round(rainPct),
      condition: weatherCodeToLabel(c.weather_code ?? 1),
      isLive: true,
    };
    return buildReport(venue, weather);
  } catch {
    return buildReport(venue, { ...venue.fallbackWeather, isLive: false });
  }
}

function buildReport(venue, weather) {
  const swingFactor = computeSwingFromWeather(weather);
  const windX = computeCrosswindMs(weather);
  const swingLabel = swingFactor >= 0.55 ? 'Strong swing expected' : swingFactor >= 0.30 ? 'Moderate swing early' : 'Minimal swing';
  const spokenText =
    `Welcome to ${venue.name}. Weather report: ${weather.condition}, ${weather.tempC} degrees Celsius, ` +
    `humidity ${weather.humidity} percent, wind at ${weather.windKmh} kilometers per hour, rain chance ${weather.rainPct} percent. ` +
    `Pitch report: ${venue.surface}, with ${venue.grassCover}. ${swingLabel}. Par score is around ${venue.parScore}. ${venue.tossAdvice}`;

  return {
    venue,
    weather,
    swingFactor,
    swingLabel,
    windX,
    spokenText,
  };
}
