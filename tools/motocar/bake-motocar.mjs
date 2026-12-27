/**
 * Bakes two of Motocar's vehicles, riders included, into one low-poly model (public/models/motocar-pair.bin) and one small
 * texture with their paint, prints and faces (motocar-paint.webp). Garantido's drives on the left of the road and
 * Caprichoso's on the right, always towards the player, so whatever cannot be seen from there is left out; what remains
 * is simplified until both fit the budget.
 *
 *   node tools/motocar/bake-motocar.mjs [texture.png]
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MOTOCAR_DIR, withMotocar } from './host.mjs';
import { writeImage, writeModel } from './pack.mjs';

const BUDGET = 4800;   // triangles each

const { cars, rig, texture, preview } = await withMotocar((page) => page.evaluate(async () => {
  const THREE = await import('/@id/three');
  await import('/src/gfx/toon.ts');
  await import('/@id/@fontsource/bungee');
  await import('/@id/@fontsource-variable/baloo-2');
  await Promise.all(["40px 'Bungee'", "800 40px 'Baloo 2 Variable'"].map((f) => document.fonts.load(f)));
  const { createMotocar } = await import('/src/vehicle/model/index.ts');
  const { colorsOf, defaultLook } = await import('/src/vehicle/look.ts');
  const { B, REST, RAKE } = await import('/src/vehicle/model/rig.ts');
  const { MOTOCAR: M } = await import('/src/vehicle/spec.ts');
  const { D } = await import('/src/vehicle/model/kit.ts');
  const { BODY_PARTS, WHEEL_PARTS } = await import('/src/vehicle/model/parts.ts');
  const { faceGlsl } = await import('/src/gfx/face.ts');

  const LOAD = { engine: 1, tires: 1, brakes: 1, suspension: 1, tank: 1, straps: 0, guarana: 0, lights: 1, horn: 'bibi' };
  const CARS = [
    {
      load: { ...LOAD, bed: 1, canopy: 0, sound: 2, paint: 'vermelho', accessories: ['leque', 'testeira'], team: 'garantido' },
      look: { ...defaultLook('garantido'), sex: 'f', skin: 'p4', hair: 'rabo', hat: 'faixa', bottom: 'short' }, name: 'BUMBÁ', x: 1,
    },
    {
      load: { ...LOAD, bed: 1, canopy: 2, sound: 1, paint: 'azul', accessories: ['leque', 'testeira'], team: 'caprichoso' },
      look: { ...defaultLook('caprichoso'), skin: 'p6', hair: 'curto', hat: 'bone' }, name: 'BUMBÁ', x: -1,
    },
  ];
  const POSE = {
    steer: 0, wheels: [{ spin: 0, travel: 0, contact: true }, { spin: 0, travel: 0, contact: true }, { spin: 0, travel: 0, contact: true }],
    speed: 0, throttle: 0, brake: 0, reverse: false, boost: false, headlight: false, lean: 0, airborne: false, damage: 0, dirt: 0, horn: false, rpm: 0,
  };
  const BODY = 0, FRONT = 1, WHEEL_F = 2, WHEEL_R = 3, RIDER = 4, FINE = 5;
  const GROUP = { [B.steer]: FRONT, [B.fork]: FRONT, [B.guard]: FRONT, [B.boot]: FRONT, [B.mirrorL]: FRONT, [B.mirrorR]: FRONT, [B.wheelF]: WHEEL_F, [B.wheelL]: WHEEL_R, [B.wheelR]: WHEEL_R };
  const PLAIN = 0, TEX = 1, LAMP = 2;
  /** Too thin or too hidden to be anything but noise at this size, and what has to grow to stay visible. */
  const DROP = ['cables', 'trinkets', 'springs', 'guarana', 'horn', 'showLights'], GROW = { flags: 0.011, canopy: 0.004, handlebar: 0.004 };
  /** The part each vertex of a layer comes from, in the order the vehicle merges them. */
  const partsOf = (m, layer) => {
    const all = [...BODY_PARTS, ...WHEEL_PARTS];
    return [...all.filter((p) => !p.noShadow), ...all.filter((p) => p.noShadow)].flatMap((p) => new Array(m.built.get(p.id).chunks[layer].n).fill(p.id));
  };

  /* ------------------------------------------------------------- texture */

  // A row for each: paint, prints, face.
  const W = 1024, H = 640, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c2 = cv.getContext('2d');
  c2.imageSmoothingQuality = 'high';
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.NoToneMapping;
  const FACE = [-60, -80, 120, 160];   // the part of the portrait that is kept, y up

  function drawFace(skin, her, x, y) {
    renderer.setSize(512, 512);
    const m = new THREE.ShaderMaterial({
      uniforms: { uSkin: { value: new THREE.Color(skin) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `varying vec2 vUv; uniform vec3 uSkin; ${faceGlsl}
        void main(){
          vec2 q = vec2(${FACE[0]}., ${FACE[1]}.) + vUv * vec2(${FACE[2]}., ${FACE[3]}.); float light;
          vec3 c = mix(uSkin, uSkin * vec3(1.1, .62, .6), ${her ? '1.' : '0.'} * fill(length(vec2(abs(q.x) - 34., q.y + 19.)) - 8., .4));
          c = drawFace(q, .4, c, FACE_INK, vec4(${her ? '1.' : '0.'}, 0., 0., 0.), vec4(1., .3, 0., 1.1), vec2(.9, .3), light);
          gl_FragColor = linearToOutputTexel(vec4(c, 1.));
        }`,
    });
    const s = new THREE.Scene(), q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
    q.frustumCulled = false; s.add(q);
    renderer.render(s, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
    c2.drawImage(renderer.domElement, x, y, 128, 128);
  }

  /* ------------------------------------------------------------- triangles */

  const display = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const cars = [];
  for (const [n, spec] of CARS.entries()) {
    const m = createMotocar(spec.load, spec.look, spec.name);
    await new Promise((r) => setTimeout(r, 300));
    for (let i = 0; i < 40; i++) m.update(POSE, 1 / 30, 0);
    m.root.updateMatrixWorld(true);
    c2.drawImage(m.paint.canvas, n * 512, 0, 512, 256);
    c2.drawImage(m.atlas.canvas, n * 512, 256, 512, 256);
    const skin = colorsOf(spec.look, spec.load.team).skin;
    drawFace(skin, spec.look.sex === 'f', n * 512, 512);

    const out = { pos: [], nor: [], col: [], uv: [], part: [] };
    const v = new THREE.Vector3(), w = new THREE.Vector3();
    for (const name of ['solid', 'paint', 'roof', 'rider']) {
      const mesh = m.root.children.find((o) => o.isMesh && o.name === name);
      if (!mesh?.visible) continue;
      const g = mesh.geometry, A = (k) => g.getAttribute(k), pos = A('position'), nor = A('normal'), uv = A('uv'), col = A('color'), mat = A('aMat'), fx = A('aFx'), si = A('skinIndex');
      const idx = g.index.array, from = name === 'rider' ? [] : partsOf(m, name);
      if (name !== 'rider' && from.length !== pos.count) throw new Error(`parts of ${name}: ${from.length} for ${pos.count}`);
      for (const i of idx) {
        if (DROP.includes(from[i])) continue;
        mesh.applyBoneTransform(i, v.fromBufferAttribute(pos, i));
        mesh.applyBoneTransform(i, w.fromBufferAttribute(pos, i).addScaledVector(new THREE.Vector3().fromBufferAttribute(nor, i), 0.01));
        w.sub(v).normalize();
        v.addScaledVector(w, GROW[from[i]] ?? 0);
        out.pos.push(v.x, v.y, v.z);
        out.nor.push(w.x, w.y, w.z);
        const kind = fx.getX(i), glow = fx.getY(i), face = name === 'rider' && kind === D.face && nor.getZ(i) > 0;
        const tex = name === 'paint' || kind === D.atlas || face;
        const metal = name !== 'paint' && mat.getY(i) > 0.5 ? 0.92 : 1;
        out.col.push(...(face ? [1, 1, 1] : [col.getX(i), col.getY(i), col.getZ(i)].map((k) => display(k * metal))), mat.getW(i));
        const [tx, ty] = face
          ? [(n * 512 + Math.min(127, Math.max(1, (uv.getX(i) - FACE[0]) / FACE[2] * 128))) / W, 1 - (512 + Math.min(127, Math.max(1, (1 - (uv.getY(i) - FACE[1]) / FACE[3]) * 128))) / H]
          : name === 'paint' ? [(uv.getX(i) + n) / 2, 1 - (1 - uv.getY(i)) * 256 / H] : [(uv.getX(i) + n) / 2, 1 - (256 + (1 - uv.getY(i)) * 256) / H];
        out.uv.push(tex ? tx : 0, tex ? ty : 0);
        const group = name === 'rider' ? RIDER : name === 'roof' ? BODY : GROUP[si.getX(i)] ?? BODY;
        out.part.push(from[i] === 'flags' || from[i] === 'leque' ? FINE : group, fx.getZ(i) > 0 ? fx.getW(i) / 255 : 0, tex ? TEX : glow === 1 || glow === 4 || glow === 5 || glow === 11 ? LAMP : PLAIN);
      }
    }

    /* Whatever no camera of the game gets to see goes: every triangle is drawn in its own colour, from all around the places it is seen from. */
    const tris = out.pos.length / 9, seen = new Float32Array(tris);
    const S = 900;
    renderer.setSize(S, S);
    const rt = new THREE.WebGLRenderTarget(S, S), px = new Uint8Array(S * S * 4);
    const g = new THREE.BufferGeometry(), at = new Float32Array(out.pos), base = new Float32Array(out.pos);
    const id = new Float32Array(tris * 9);
    for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) id.set([((t + 1) & 255) / 255, ((t + 1) >> 8 & 255) / 255, ((t + 1) >> 16) / 255], t * 9 + k * 3);
    g.setAttribute('position', new THREE.BufferAttribute(at, 3));
    g.setAttribute('id', new THREE.BufferAttribute(id, 3));
    const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: 'attribute vec3 id; varying vec3 vId; void main(){ vId = id; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: 'varying vec3 vId; void main(){ gl_FragColor = vec4(vId, 1.); }',
    }));
    mesh.frustumCulled = false;
    const scene = new THREE.Scene().add(mesh), cam = new THREE.OrthographicCamera(-1.75, 1.75, 1.75, -1.75, 0.1, 30);
    renderer.setClearColor(0, 1);
    let turn = 0;
    for (const az of [-8, 6, 18, 30, 42, 54, 66]) for (const el of [3, 14, 26, 40]) {
      // Wheels are caught at a different angle each time.
      turn += 0.37;
      for (let i = 0; i < tris * 3; i++) {
        const group = out.part[i * 3];
        if (group !== WHEEL_F && group !== WHEEL_R) continue;
        const cy = group === WHEEL_F ? M.frontR : M.rearR, cz = group === WHEEL_F ? M.frontZ : M.rearZ, y = base[i * 3 + 1] - cy, z = base[i * 3 + 2] - cz, s = Math.sin(turn), c = Math.cos(turn);
        at[i * 3 + 1] = cy + y * c - z * s; at[i * 3 + 2] = cz + y * s + z * c;
      }
      g.attributes.position.needsUpdate = true;
      const a = (az * Math.PI / 180) * spec.x, e = el * Math.PI / 180;
      cam.position.set(Math.sin(a) * Math.cos(e) * 10, 1.1 + Math.sin(e) * 10, -0.1 + Math.cos(a) * Math.cos(e) * 10);
      cam.lookAt(0, 1.1, -0.1);
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam);
      renderer.readRenderTargetPixels(rt, 0, 0, S, S, px);
      const hits = new Map();
      for (let i = 0; i < px.length; i += 4) { const t = px[i] + px[i + 1] * 256 + px[i + 2] * 65536; if (t) hits.set(t - 1, (hits.get(t - 1) ?? 0) + 1); }
      for (const [t, k] of hits) seen[t] = Math.max(seen[t], k);
    }
    renderer.setRenderTarget(null);
    const keep = { pos: [], nor: [], col: [], uv: [], part: [] };
    for (let t = 0; t < tris; t++) {
      if (seen[t] < 5) continue;
      for (const [k, size] of [['pos', 9], ['nor', 9], ['col', 12], ['uv', 6], ['part', 9]]) for (let i = 0; i < size; i++) keep[k].push(out[k][t * size + i]);
    }
    cars.push({ ...keep, tris });
    m.dispose();
  }
  const steer = new THREE.Vector3().setFromMatrixPosition(REST[B.steer]);
  return {
    cars, texture: cv.toDataURL('image/webp', 0.86), preview: cv.toDataURL(),
    rig: { front: [M.frontR, M.frontZ], rear: [M.rearR, M.rearZ], steer: [steer.y, steer.z], rake: RAKE },
  };
}));

/* ------------------------------------------------------------- simplify */

const { MeshoptSimplifier: S } = await import(pathToFileURL(path.join(MOTOCAR_DIR, 'node_modules/meshoptimizer/meshopt_simplifier.js')).href);
await S.ready;

/** Vertices that agree in everything become one. */
function weld(car) {
  const seen = new Map(), v = [], idx = [];
  for (let i = 0; i < car.pos.length / 3; i++) {
    const row = [...car.pos.slice(i * 3, i * 3 + 3), ...car.nor.slice(i * 3, i * 3 + 3), ...car.col.slice(i * 4, i * 4 + 4), ...car.uv.slice(i * 2, i * 2 + 2), ...car.part.slice(i * 3, i * 3 + 3)];
    const key = row.map((x, k) => Math.round(x * (k < 3 ? 5000 : k < 6 ? 60 : k < 10 ? 128 : k < 12 ? 2048 : 100))).join();
    let at = seen.get(key);
    if (at === undefined) { seen.set(key, at = v.length); v.push(row); }
    idx.push(at);
  }
  return { v, idx };
}

function simplify({ v, idx }, budget) {
  const pos = Float32Array.from(v.flatMap((r) => r.slice(0, 3)));
  // Normals and colours hold on loosely, the paint tightly.
  const attr = Float32Array.from(v.flatMap((r) => [...r.slice(3, 9), r[10], r[11]]));
  // Wheels, rider and the rest move on their own: no edge may join two of them.
  const groups = [0, 1, 2, 3, 4, 5].map((g) => { const out = []; for (let i = 0; i < idx.length; i += 3) if (v[idx[i]][12] === g) out.push(idx[i], idx[i + 1], idx[i + 2]); return Uint32Array.from(out); });
  const WORTH = [1.15, 1, 0.8, 1, 0.55, 0.5];   // the rider is worth more triangles than the bed
  const run = (error) => groups.map((g, k) => S.simplifyWithAttributes(g, pos, 3, attr, 8, [0.012, 0.012, 0.012, 0.08, 0.08, 0.08, 0.5, 0.5], null, 0, error * WORTH[k], ['ErrorAbsolute', 'Prune', 'Permissive'])[0]);
  let lo = 0, hi = 0.12, best = null;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2, got = run(mid), n = got.reduce((s, g) => s + g.length / 3, 0);
    if (n > budget) lo = mid; else { hi = mid; best = got; }
  }
  console.log(`  error ${(hi * 1000).toFixed(1)} mm:`, best.map((g, k) => `${groups[k].length / 3} > ${g.length / 3}`).join(', '));
  return best.flatMap((g) => [...g]);
}

/** Colour of the original paint under a triangle, by vote: flat patches instead of smears between corners. */
function repaint({ v, idx }, slim) {
  const cell = 0.08, grid = new Map(), key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [v[idx[t]], v[idx[t + 1]], v[idx[t + 2]]];
    const area = Math.hypot(...[0, 1, 2].map((k) => { const i = (k + 1) % 3, j = (k + 2) % 3; return (b[i] - a[i]) * (c[j] - a[j]) - (b[j] - a[j]) * (c[i] - a[i]); }));
    // Long triangles leave a trail of points, or their middles would be missed.
    const n = Math.min(24, Math.ceil(Math.max(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2])) / 0.03));
    for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) {
      const p = [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * (i + 0.33) / (n + 1) + (c[k] - a[k]) * (j + 0.33) / (n + 1));
      const at = key(...p), row = { p, r: a, w: area / ((n + 1) * (n + 2) / 2) };
      if (grid.has(at)) grid.get(at).push(row); else grid.set(at, [row]);
    }
  }
  const out = [];
  for (let t = 0; t < slim.length; t += 3) {
    const [a, b, c] = [v[slim[t]], v[slim[t + 1]], v[slim[t + 2]]], votes = new Map();
    for (const [s, u] of [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2], [0.45, 0.45], [0.1, 0.45], [0.45, 0.1]]) {
      const p = [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * s + (c[k] - a[k]) * u);
      let best = null, least = Infinity;
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let l = -1; l < 2; l++) for (const q of grid.get(key(p[0] + i * cell, p[1] + j * cell, p[2] + l * cell)) ?? []) {
        if (q.r[12] !== a[12] || q.r[14] !== a[14]) continue;
        const facing = q.r[3] * a[3] + q.r[4] * a[4] + q.r[5] * a[5];
        const d = Math.hypot(q.p[0] - p[0], q.p[1] - p[1], q.p[2] - p[2]) + (facing < 0 ? 0.05 : 0);
        if (d < least) { least = d; best = q.r; }
      }
      const k = (best ?? a).slice(6, 9).map((x) => Math.round(x * 12)).join();
      const vote = votes.get(k) ?? { n: 0, c: (best ?? a).slice(6, 9) };
      vote.n++; votes.set(k, vote);
    }
    out.push([...votes.values()].sort((x, y) => y.n - x.n)[0].c);
  }
  return out;
}

const out = { position: [], normal: [], color: [], uv: [], aPart: [] }, index = [];
const SCALE = 2.5 / 32767, MID = [0, 1.2, -0.2];
cars.forEach((car, side) => {
  const mesh = weld(car);
  console.log(`${side ? 'caprichoso' : 'garantido'}: ${car.tris} triangles, ${mesh.idx.length / 3} in sight, ${mesh.v.length} vertices`);
  const idx = simplify(mesh, BUDGET), to = new Map(), paint = repaint(mesh, idx);
  idx.forEach((i, n) => {
    const flat = paint[Math.floor(n / 3)], id = `${i} ${flat.map((x) => Math.round(x * 255))}`;
    if (!to.has(id)) {
      to.set(id, out.position.length / 3);
      const r = [...mesh.v[i].slice(0, 6), ...flat, ...mesh.v[i].slice(9)], u8 = (x) => Math.max(0, Math.min(255, Math.round(x * 255)));
      out.position.push(...[0, 1, 2].map((k) => Math.round((r[k] - MID[k]) / SCALE)));
      out.normal.push(...[3, 4, 5].map((k) => Math.round(r[k] * 127)));
      out.color.push(...r.slice(6, 10).map(u8));
      out.uv.push(...r.slice(10, 12).map((x) => Math.round(Math.max(0, Math.min(1, x)) * 65535)));
      out.aPart.push(side, r[12], u8(r[13]), r[14]);
    }
    index.push(to.get(id));
  });

  // Its shadow, one flat patch thrown away from the light.
  const from = out.position.length / 3;
  const patch = [[-0.62, -1.80], [0.78, -1.80], [0.95, -1.60], [0.95, -0.25], [0.72, -0.08], [0.46, 0.05], [0.40, 1.10], [0.24, 1.32], [0.02, 1.34], [-0.10, 1.12], [-0.12, 0.10], [-0.62, -0.05], [-0.74, -0.24], [-0.74, -1.66]];
  for (const [x, z] of patch) {
    out.position.push(...[x, 0.004, z].map((k, i) => Math.round((k - MID[i]) / SCALE)));
    out.normal.push(0, 127, 0); out.color.push(...(side ? [11, 40, 104] : [92, 12, 20]), 255); out.uv.push(0, 0); out.aPart.push(side, 6, 0, 3);
  }
  for (const [a, b, c] of [[0, 13, 1], [13, 12, 1], [1, 12, 2], [2, 12, 3], [12, 11, 3], [3, 11, 4], [11, 10, 4], [4, 10, 5], [5, 10, 6], [10, 9, 6], [6, 9, 7], [7, 9, 8]]) index.push(from + a, from + b, from + c);
});
writeModel('motocar-pair', {
  position: { type: 'i16', size: 3, data: out.position }, normal: { type: 'i8', size: 3, normalized: true, data: out.normal },
  color: { type: 'u8', size: 4, normalized: true, data: out.color }, uv: { type: 'u16', size: 2, normalized: true, data: out.uv },
  aPart: { type: 'u8', size: 4, data: out.aPart },
}, index, { scale: SCALE, middle: MID, rig });
writeImage('motocar-paint.webp', texture);
if (process.argv[2]) fs.writeFileSync(process.argv[2], Buffer.from(preview.slice(preview.indexOf(',') + 1), 'base64'));
