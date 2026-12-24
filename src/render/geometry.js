import * as THREE from 'three';

/**
 * ============================================================================
 *  BAKED GEOMETRY — expand unit planes into indexed multi-instance buffers
 * ============================================================================
 *
 *  WebGL2 / ANGLE software and mobile drivers pay a substantial per-instance
 *  divisor tax on large InstancedBufferGeometry draws when many varyings cross
 *  to the fragment stage. Expanding N copies of a base plane into a single
 *  indexed BufferGeometry keeps the exact same draw-call count, triangle count,
 *  and vertex/fragment shader code while letting the GPU process all quads in
 *  one flat indexed stream.
 *
 *  `geo.instanceCount` is retained on the returned BufferGeometry so QA and
 *  diagnostic snapshots can read the logical instance count.
 */

const BOUNDING_SPHERE = new THREE.Sphere(new THREE.Vector3(), 1e6);

/**
 * Expand `count` copies of a `PlaneGeometry(width, height, segW, segL)` into a
 * single indexed `THREE.BufferGeometry`.
 *
 * @param {object} opts
 * @param {number} [opts.width=1]
 * @param {number} [opts.height=1]
 * @param {number} [opts.segW=1]
 * @param {number} [opts.segL=1]
 * @param {boolean} [opts.rotateX=false] rotate plane flat onto the XZ road plane
 * @param {number} [opts.translateY=0]
 * @param {number} [opts.translateZ=0]
 * @param {number} opts.count number of logical instances
 * @param {Record<string, {array: Float32Array, size: number, dynamic?: boolean}>} [opts.attributes]
 * @returns {{geo: THREE.BufferGeometry, vPerInst: number, iPerInst: number}}
 */
export function buildBakedPlaneGeo({
  width = 1,
  height = 1,
  segW = 1,
  segL = 1,
  rotateX = false,
  translateY = 0,
  translateZ = 0,
  count,
  attributes = {},
}) {
  const base = new THREE.PlaneGeometry(width, height, segW, segL);
  if (rotateX) base.rotateX(-Math.PI / 2);
  if (translateY || translateZ) base.translate(0, translateY, translateZ);

  const basePos = base.attributes.position.array;
  const baseUv = base.attributes.uv.array;
  const baseIdx = base.index.array;
  const vPerInst = basePos.length / 3;
  const iPerInst = baseIdx.length;
  const vTotal = count * vPerInst;

  const pos = new Float32Array(vTotal * 3);
  const uv = new Float32Array(vTotal * 2);
  const idx = vTotal > 65535
    ? new Uint32Array(count * iPerInst)
    : new Uint16Array(count * iPerInst);

  for (let i = 0; i < count; i++) {
    pos.set(basePos, i * vPerInst * 3);
    uv.set(baseUv, i * vPerInst * 2);
    const v0 = i * vPerInst;
    const iOff = i * iPerInst;
    for (let k = 0; k < iPerInst; k++) idx[iOff + k] = v0 + baseIdx[k];
  }
  base.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  for (const [name, { array, size, dynamic }] of Object.entries(attributes)) {
    // Not Float32BufferAttribute: that one copies, so later writes to `array` would never upload.
    const attr = new THREE.BufferAttribute(array, size);
    if (dynamic) attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, attr);
  }
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.instanceCount = count;
  geo.boundingSphere = BOUNDING_SPHERE;
  return { geo, vPerInst, iPerInst };
}
