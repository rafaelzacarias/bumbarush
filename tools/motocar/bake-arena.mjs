/**
 * Bakes Motocar's festival stage and its arena signs for the Bumbódromo:
 *
 *   arena-stage.webp  cut-outs of the feather sun, the set, the boiúna, the two beasts and the light towers,
 *                     drawn from the player's viewpoint with Motocar's own builders and shaders plus ink
 *   arena-art.webp    sponsor boards, team boards, banners and floor lettering
 *
 *   node tools/motocar/bake-arena.mjs [folder for a preview of every cut-out]
 *
 * Motocar keeps Garantido in the west, on the right of whoever faces the stage. The two liveries trade places
 * before anything is built, so red comes out on the left with all lettering intact.
 *
 * Where each picture ended up inside the atlases is written to src/render/arena-atlas.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withMotocar } from './host.mjs';
import { writeImage } from './pack.mjs';

const preview = process.argv[2];
const PX = 17.2;          // atlas pixels per metre at the stage
const SS = 3;             // supersampling
const STAGE_W = 2048, STAGE_H = 1024;
const ART = 1024;

/** Cut-outs: window in metres on the plane z, seen from `eye`; x runs to the right of the screen. */
const CUTS = [
  { name: 'sun', show: ['sun'], x: [-17.6, 17.6], y: [1.2, 35.4], z: 57, scale: 0.86 },
  { name: 'set', show: ['set'], x: [-42.5, 42.5], y: [-0.4, 17.2], z: 45, scale: 1 },
  { name: 'boiuna', show: ['boiuna'], x: [-11.5, 22], y: [0.4, 33.4], z: 42, scale: 1 },
  { name: 'jaguar', show: ['jaguar'], x: [-28.6, -6.6], y: [2.2, 22], z: 45, scale: 1 },
  { name: 'macaw', show: ['macaw'], x: [4, 31.2], y: [1, 25.6], z: 45, scale: 1 },
  { name: 'towerL', show: ['towerL'], x: [-51.4, -40.4], y: [2.5, 41.6], z: 52, scale: 0.72, eye: -20, pen: 0.45 },
  { name: 'towerR', show: ['towerR'], x: [40.4, 51.4], y: [2.5, 41.6], z: 52, scale: 0.72, eye: 20, pen: 0.45 },
];

/** Signs: straight out of Motocar's atlas, or put together from its logo and lettering. */
const PRINTS = [
  ...['garantido', 'caprichoso'].map((name) => ({ name, kind: 'copy', w: 504, h: 95 })),
  ...['lanche', 'tacaca', 'acai', 'guarana', 'kikao', 'cafe', 'artesanato', 'agua'].map((name) => ({ name, kind: 'copy', w: 334, h: 83 })),
  ...['bannerG', 'bannerC'].map((name) => ({ name, kind: 'copy', w: 88, h: 352 })),
  { name: 'floorG', kind: 'paint', w: 504, h: 72 }, { name: 'floorC', kind: 'paint', w: 504, h: 72 },
  { name: 'motocar', kind: 'board', w: 672, h: 88 },
  { name: 'billboard', kind: 'logo', w: 440, h: 252 },
];

/** Shelf packing, tallest first, with a gap that keeps mip levels apart. */
function pack(items, W, H, gap = 6) {
  let x = gap, y = gap, shelf = 0;
  for (const it of [...items].sort((a, b) => b.h - a.h)) {
    if (x + it.w + gap > W) { x = gap; y += shelf + gap; shelf = 0; }
    it.px = x; it.py = y;
    x += it.w + gap;
    shelf = Math.max(shelf, it.h);
  }
  const used = y + shelf + gap;
  if (used > H) throw new Error(`atlas overflow: ${used} of ${H}`);
  return used;
}

const result = await withMotocar(async (page) => {
  await page.evaluate(async () => {
    await import('/@id/@fontsource/bungee');
    await import('/@id/@fontsource-variable/baloo-2');
    await Promise.all([document.fonts.load('20px Bungee'), document.fonts.load('20px "Baloo 2 Variable"')]);
  });

  // Motocar's painted logo, letters and all.
  await page.evaluate(async () => {
    const { logo } = await import('/src/ui/art.ts');
    const div = document.createElement('div');
    div.id = 'logo';
    div.style.cssText = 'position:absolute;left:0;top:0;width:900px;height:520px;overflow:hidden';
    div.innerHTML = String(logo().html ?? logo());
    div.querySelector('svg').style.cssText = 'width:900px;height:486px;overflow:visible;margin-top:26px';
    document.body.style.background = 'transparent';
    document.body.append(div);
  });
  await page.setViewportSize({ width: 1024, height: 768 });
  const shot = async () => (await page.locator('#logo').screenshot({ omitBackground: true })).toString('base64');
  const logo = { whole: await shot() };
  for (const [part, key] of [['trike', 'g[transform^="translate(352"]'], ['name', 'use, g:has(> use)']]) {
    await page.evaluate((key) => {
      const svg = document.querySelector('#logo svg');
      const keep = new Set([...svg.querySelectorAll(`:scope > :is(${key})`)]);
      for (const e of svg.children) e.style.display = e.tagName === 'defs' || keep.has(e) ? '' : 'none';
    }, key);
    logo[part] = await shot();
  }
  await page.evaluate(() => document.getElementById('logo').remove());

  const cuts = CUTS.map((c) => ({ ...c, w: Math.round((c.x[1] - c.x[0]) * PX * c.scale), h: Math.round((c.y[1] - c.y[0]) * PX * c.scale) }));
  const used = pack(cuts, STAGE_W, STAGE_H);
  console.log(`stage atlas: ${used} of ${STAGE_H} rows`);

  const stage = await page.evaluate(async ({ cuts, SS, W, H }) => {
    const THREE = await import('/@id/three');
    await import('/src/gfx/fog.ts');
    await import('/src/gfx/toon.ts');
    const { G } = await import('/src/gfx/globals.ts');
    const { Batcher } = await import('/src/gfx/batcher.ts');
    const { Rng } = await import('/src/core/rng.ts');
    const { Sculpt } = await import('/src/world/arena/kit.ts');
    const { LightRig } = await import('/src/world/arena/lit.ts');
    const { Solids, TOWER } = await import('/src/world/arena/plan.ts');
    const { LIVERY, buildBowl } = await import('/src/world/arena/bowl.ts');
    const { buildStage, DECK } = await import('/src/world/arena/stage.ts');
    const { jaguar, macaw } = await import('/src/world/arena/beasts.ts');
    const { signMaterial, videoMaterial } = await import('/src/world/arena/mats.ts');
    const { stripMaterial } = await import('/src/world/arena/fx.ts');

    // The painted canvas is let go once it is on the graphics card, so keep a copy.
    const { artAtlas } = await import('/src/world/arena/art.ts');
    window.artwork = document.createElement('canvas');
    window.artwork.width = window.artwork.height = artAtlas().image.width;
    window.artwork.getContext('2d').drawImage(artAtlas().image, 0, 0);

    [LIVERY[-1], LIVERY[1]] = [LIVERY[1], LIVERY[-1]];
    const NIGHT = 1;
    const parts = () => ({ b: new Batcher(0), art: new Sculpt(), leaf: new Sculpt(), led: new Sculpt(), sign: new Sculpt(), screen: new Sculpt(), solids: new Solids(), beams: [], rng: new Rng(495) });
    const rig = new LightRig();
    rig.light(0, 14, 27, -9, 70, 0xff3a2a, 0.5).light(1, -14, 27, -9, 70, 0x3474ff, 0.6).light(2, 0, 40, -4, 92, 0xfff0d8, 0.62)
      .light(3, 0, 16, 12, 56, 0xffe2c4, 0.95);
    rig.u.uGlow.value = 0.28;
    rig.u.uLOn.value = 0;
    rig.u.uShow.value = 0.6;
    rig.u.uBeat.value = 1.05;
    G.uNight.value = NIGHT;
    // The walls show their emblems about a fifth of the way into the programme.
    G.uTime.value = 1.25;

    const scene = new THREE.Scene();
    const layers = {};
    const layer = (name, ...objects) => { layers[name] = new THREE.Group().add(...objects); scene.add(layers[name]); };
    const meshes = (p) => [rig.adopt(p.b.build({ cast: false })), p.art.mesh(rig.sculpt(), false), p.sign.mesh(signMaterial(rig), false), p.led.mesh(stripMaterial(rig), false), p.screen.mesh(videoMaterial(rig), false)];

    const p = parts();
    // The leaves over the exit would grow out of the boi's back.
    const { feather } = Sculpt.prototype;
    Sculpt.prototype.feather = function (...a) { return this.m.elements[13] === 9.5 && Math.abs(this.m.elements[12]) < 6.6 ? this : feather.apply(this, a); };
    const built = buildStage(p, rig);
    Sculpt.prototype.feather = feather;
    const [sun, boiuna] = built.floats;
    const cat = jaguar(rig, 17.6, DECK + 1.6, 45.5, Math.PI + 0.24);
    const bird = macaw(rig, -17.6, DECK + 1.6, 45.8, Math.PI - 0.2);
    const set = meshes(p);
    // Channels 0 (heart) and 0.5 (star, rounds up to 1) run in step.
    const fx = set[4].geometry.getAttribute('aFx');
    for (let i = 0; i < fx.count; i++) fx.setX(i, fx.getX(i) > 0.5 ? 0 : 0.51);
    layer('sun', sun.root);
    layer('set', ...set, built.set.mesh(rig.sculpt(), false));
    layer('boiuna', boiuna.root);
    layer('jaguar', cat.root);
    layer('macaw', bird.root);
    for (const f of [sun, boiuna, cat, bird]) f.update(0.35, 1.05, 0.1);
    // The crown is blue on one side and red on the other.
    boiuna.root.children[1].children[0].scale.x = -1;

    // The bowl comes as merged meshes: keep the triangles of the two towers by the stage.
    const bowl = parts();
    buildBowl(bowl);
    const group = new THREE.Group().add(...meshes(bowl));
    group.updateMatrixWorld(true);
    for (const [name, sx] of [['towerL', 1], ['towerR', -1]]) {
      const kept = [];
      group.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry.clone();
        const P = g.getAttribute('position'), I = g.getIndex(), idx = [];
        const v = new THREE.Vector3();
        const near = (i) => { v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); return Math.hypot(v.x - sx * TOWER.x, v.z - TOWER.z) < (v.y < 30 ? 3.5 : 7.2); };
        for (let i = 0; i < I.count; i += 3) if (near(I.getX(i)) && near(I.getX(i + 1)) && near(I.getX(i + 2))) idx.push(I.getX(i), I.getX(i + 1), I.getX(i + 2));
        if (!idx.length) return;
        g.setIndex(idx);
        g.clearGroups();
        const m = new THREE.Mesh(g, o.material);
        m.matrixAutoUpdate = false;
        m.matrix.copy(o.matrixWorld);
        kept.push(m);
      });
      layer(name, ...kept);
    }

    // Barbs and screen dots are finer than a texel here and would only leave moire behind.
    scene.traverse((o) => {
      const f = o.isMesh && o.material.name === 'sculpt' && o.geometry.getAttribute('aFx');
      if (!f) return;
      const uv = o.geometry.getAttribute('uv'), col = o.geometry.getAttribute('color');
      for (let i = 0; i < f.count; i++) {
        if (f.getZ(i) !== 2) continue;
        f.setZ(i, 0);
        // A pale shaft bleaches the whole feather at this size.
        const j = uv.getX(i) ? i : uv.getX(i - 1) === -1 ? i - 1 : i + 1;
        col.setXYZ(i, col.getX(j), col.getY(j), col.getZ(j));
      }
    });
    const wall = set[4].material, compile = wall.onBeforeCompile;
    wall.onBeforeCompile = function (s, r) { compile.call(this, s, r); s.fragmentShader = s.fragmentShader.replace(/float fine = [^;]+;/, 'float fine = 0.;'); };
    scene.traverse((o) => { o.castShadow = o.receiveShadow = false; o.frustumCulled = false; });

    const hemi = new THREE.HemisphereLight(0xb9c8ff, 0x8a6a90, 1.35);
    const key = new THREE.DirectionalLight(0xfff0d8, 2.4);
    key.position.set(50, 62, -60);
    scene.add(hemi, key, key.target);

    const renderer = new THREE.WebGLRenderer({ alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.LinearToneMapping;   // painted colours stay as they were mixed

    const camera = new THREE.PerspectiveCamera(30, 1, 1, 400);
    const finish = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { tC: { value: null }, tD: { value: null }, uPx: { value: new THREE.Vector2() }, uPen: { value: 1 } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: /* glsl */ `
        uniform highp sampler2D tC, tD;
        uniform vec2 uPx; uniform float uPen;
        float metres(vec2 uv) { float d = texture2D(tD, uv).r; return d >= 1. ? 1e4 : 400. / (400. - d * 399.); }
        float near(vec2 uv) { return 1. / metres(uv); }
        // Same test as Motocar's ink, at one line width.
        float ink(vec2 uv, vec2 s, float lo, float hi) {
          vec2 q = vec2(s.x, -s.y);
          float c = near(uv);
          vec4 n = vec4(near(uv + s), near(uv - s), near(uv + q), near(uv - q));
          return max(smoothstep(lo, hi, (max(n.x + n.y, n.z + n.w) - 2. * c) / c), smoothstep(lo, hi, (2. * c - min(n.x + n.y, n.z + n.w)) / c));
        }
        void main() {
          vec2 uv = gl_FragCoord.xy * uPx;
          float m = metres(uv);
          if (m > 9e3) { gl_FragColor = vec4(0.); return; }
          vec4 c = texture2D(tC, uv);
          gl_FragColor = vec4(min(c.rgb, vec3(24.)), 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          float line = max(ink(uv, uPx * 2.2 * uPen, .006, .016) * .9, ink(uv, uPx * 5. * uPen, .05, .09));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, min(vec3(.043, .051, .086), gl_FragColor.rgb * .6), line);
        }`,
    });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), finish);
    screen.frustumCulled = false;
    const flat = new THREE.Scene().add(screen);

    const atlas = document.createElement('canvas');
    atlas.width = W; atlas.height = H;
    const g = atlas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    const shots = {};
    for (const c of cuts) {
      for (const [k, o] of Object.entries(layers)) o.visible = c.show.includes(k);
      const w = c.w * SS, h = c.h * SS;
      const eye = [c.eye ?? 0, 6, -60];
      camera.position.set(-eye[0], eye[1], eye[2]);
      camera.rotation.set(0, Math.PI, 0);
      camera.updateMatrixWorld(true);
      const k = 1 / (c.z - eye[2]);
      camera.projectionMatrix.makePerspective((c.x[0] - eye[0]) * k, (c.x[1] - eye[0]) * k, (c.y[1] - eye[1]) * k, (c.y[0] - eye[1]) * k, 1, 400);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      renderer.setSize(w, h, false);
      const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(w, h, THREE.FloatType) });
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      finish.uniforms.tC.value = rt.texture;
      finish.uniforms.tD.value = rt.depthTexture;
      finish.uniforms.uPx.value.set(1 / w, 1 / h);
      finish.uniforms.uPen.value = c.pen ?? 1;
      renderer.render(flat, camera);
      const cut = document.createElement('canvas');
      cut.width = c.w; cut.height = c.h;
      const q = cut.getContext('2d');
      q.imageSmoothingQuality = 'high';
      q.drawImage(renderer.domElement, 0, 0, c.w, c.h);
      g.drawImage(cut, c.px, c.py);
      shots[c.name] = cut.toDataURL('image/png');
      rt.dispose();
    }
    return { shots, webp: atlas.toDataURL('image/webp', 0.86), error: renderer.getContext().getError() };
  }, { cuts, SS, W: STAGE_W, H: STAGE_H });

  const prints = PRINTS.map((p) => ({ ...p }));
  console.log(`art atlas: ${pack(prints, ART, ART, 4)} of ${ART} rows`);
  const art = await page.evaluate(async ({ prints, logo, ART }) => {
    const { artUv, emblem } = await import('/src/world/arena/art.ts');
    const source = window.artwork;
    const img = {};
    for (const [part, data] of Object.entries(logo)) {
      img[part] = new Image();
      img[part].src = `data:image/png;base64,${data}`;
      await img[part].decode();
    }
    const c = document.createElement('canvas');
    c.width = c.height = ART;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#0b0d16';
    g.fillRect(0, 0, ART, ART);
    const letters = (text, x, y, w, size, fill, align = 'center') => {
      g.font = `${size}px Bungee`;
      g.textAlign = align;
      g.textBaseline = 'alphabetic';
      const m = g.measureText(text), k = Math.min(1, w / m.width);
      g.save();
      g.translate(x, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
      g.scale(k, 1);
      g.lineJoin = 'round';
      if (fill !== '#fff') { g.strokeStyle = '#0b0d16'; g.lineWidth = size * 0.16; g.strokeText(text, 0, 0); }
      g.fillStyle = fill;
      g.fillText(text, 0, 0);
      g.restore();
    };
    const rays = (x, y, w, h, base, ray) => {
      g.fillStyle = base; g.fillRect(x, y, w, h);
      g.fillStyle = ray;
      for (let i = 0; i < 20; i++) {
        const a = i * Math.PI / 10;
        g.beginPath(); g.moveTo(x + w / 2, y + h / 2);
        g.lineTo(x + w / 2 + Math.cos(a) * w, y + h / 2 + Math.sin(a) * w);
        g.lineTo(x + w / 2 + Math.cos(a + 0.157) * w, y + h / 2 + Math.sin(a + 0.157) * w);
        g.fill();
      }
    };
    for (const { name, kind, px: x, py: y, w, h } of prints) {
      g.save();
      g.beginPath(); g.rect(x, y, w, h); g.clip();
      if (kind === 'copy') {
        const [u0, v0, u1, v1] = artUv(name), S = source.width;
        g.drawImage(source, u0 * S, (1 - v1) * S, (u1 - u0) * S, (v1 - v0) * S, x, y, w, h);
      } else if (kind === 'paint') {
        // White on black: a stencil for the floor.
        const team = name === 'floorG' ? 'garantido' : 'caprichoso';
        g.fillStyle = '#000'; g.fillRect(x, y, w, h);
        letters(team.toUpperCase(), x + w * 0.42, y + h / 2, w * 0.8, h * 0.98, '#fff');
        g.fillStyle = '#fff';
        emblem(g, team, x + w * 0.915, y + h / 2, h * 0.82);
        g.fill();
      } else if (kind === 'board') {
        rays(x, y, w, h, '#17382a', '#1f4d39');
        g.strokeStyle = '#ffc21c'; g.lineWidth = h * 0.07; g.strokeRect(x + h * 0.09, y + h * 0.09, w - h * 0.18, h - h * 0.18);
        g.drawImage(img.trike, 278, 60, 302, 168, x + h * 0.2, y + h * 0.17, h * 1.22, h * 0.68);
        g.drawImage(img.name, 28, 196, 866, 202, x + h * 1.47, y + h * 0.13, h * 3.17, h * 0.74);
        letters('PARINTINS', x + h * 1.42 + h * 3.3 + (w - h * 4.92) / 2, y + h / 2, w - h * 5.05, h * 0.5, '#fff3dc');
      } else {
        rays(x, y, w, h, '#17382a', '#1f4d39');
        g.strokeStyle = '#ffc21c'; g.lineWidth = 7; g.strokeRect(x + 7, y + 7, w - 14, h - 14);
        g.drawImage(img.whole, 20, 30, 880, 480, x + 14, y + (h - (w - 28) * 480 / 880) / 2, w - 28, (w - 28) * 480 / 880);
      }
      g.restore();
    }
    return { webp: c.toDataURL('image/webp', 0.9), png: c.toDataURL('image/png') };
  }, { prints, logo, ART });
  return { cuts, stage, logo, prints, art };
}, { width: 1024, height: 768 });

const round = (v) => Math.round(v * 1e5) / 1e5;
const uv = (r, W, H) => [r.px / W, 1 - (r.py + r.h) / H, (r.px + r.w) / W, 1 - r.py / H].map(round);
fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/render/arena-atlas.json'), `${JSON.stringify({
  stage: Object.fromEntries(result.cuts.map((c) => [c.name, { uv: uv(c, STAGE_W, STAGE_H), x: c.x, y: c.y }])),
  art: Object.fromEntries(result.prints.map((r) => [r.name, { uv: uv(r, ART, ART), aspect: round(r.w / r.h) }])),
}, null, 1)}\n`);

if (preview) {
  const save = (name, data) => fs.writeFileSync(path.join(preview, name), Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'));
  for (const [name, url] of Object.entries(result.stage.shots)) save(`cut-${name}.png`, url);
  save('art.png', result.art.png);
}
writeImage('arena-stage.webp', result.stage.webp);
writeImage('arena-art.webp', result.art.webp);