/** World-space constants shared by the renderer, the input mapper and the FX. */

export const LANE_W = 1.62;
export const JUDGE_Z = 0;
export const FAR_Z = -82;      // spawn plane
export const NEAR_Z = 6;       // notes are culled past this
export const HIGHWAY_LEN = 96; // geometry length (covers FAR_Z..NEAR_Z + margin)
export const HORIZON_LIFT = 9.5;
export const BEND_RANGE = 80.0;

/** Units travelled per second at scroll multiplier 1. */
export const BASE_SCROLL = 27;

export function laneX(lane, lanes) {
  return (lane - (lanes - 1) / 2) * LANE_W;
}

export function highwayWidth(lanes) {
  return lanes * LANE_W + 1.1;
}

/**
 * CPU mirror of the GLSL bend — used to place HUD popups and FX exactly where
 * the shader put the geometry. If these two ever disagree, particles fly off
 * the track, so they are written next to each other on purpose.
 */
export function bendCPU(x, y, z, curveAmp, curveTwist, songTime) {
  const d = Math.min(1, Math.max(0, -z / BEND_RANGE));
  const k = d * d;
  return {
    x: x + Math.sin(d * 2.6 + curveTwist) * curveAmp * k,
    y: y + k * HORIZON_LIFT + Math.sin(d * 7.0 - songTime * 1.2) * 0.45 * k,
    z,
  };
}
