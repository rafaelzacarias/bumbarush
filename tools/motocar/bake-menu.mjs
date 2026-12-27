/**
 * The menus' artwork, rendered from Motocar Parintins' own models and materials:
 * both bois, the motocar with its rider, and each galera's side of the arena.
 *
 *   node tools/motocar/bake-menu.mjs [bois hero stands motocar logo card icons]
 */
import { withMotocar } from './host.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { MODELS_DIR, writeImage } from './pack.mjs';

const only = process.argv.slice(2);

await withMotocar(async (page) => {
  await page.evaluate(async () => {
    const THREE = await import('/@id/three');
    await import('/src/gfx/fog.ts');
    await import('/src/gfx/toon.ts');
    const { G } = await import('/src/gfx/globals.ts');
    await Promise.all([import('/@id/@fontsource/bungee'), import('/@id/@fontsource-variable/baloo-2')]);
    await Promise.all([document.fonts.load('40px Bungee'), document.fonts.load("800 40px 'Baloo 2 Variable'")]);

    const SS = 3;
    const renderer = new THREE.WebGLRenderer({ alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { tScene: { value: null }, tDepth: { value: null }, uStep: { value: new THREE.Vector2() }, uClear: { value: 1 }, uGain: { value: 1 }, uInk: { value: 1 }, uSky: { value: new THREE.Vector3() } },
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D tScene; uniform highp sampler2D tDepth; uniform vec2 uStep; uniform float uClear, uGain, uInk; uniform vec3 uSky; varying vec2 vUv;
        float near(vec2 uv){ return 1. - texture2D(tDepth, uv).r; }
        vec3 aces(vec3 c){ // same curve as Motocar's tone mapping
          const mat3 A = mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777), B = mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
          c = A * (c / .6); c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081); return clamp(B * c, 0., 1.);
        }
        void main(){
          vec2 q = vec2(uStep.x, -uStep.y);
          float c = near(vUv);
          vec4 n = vec4(near(vUv + uStep), near(vUv - uStep), near(vUv + q), near(vUv - q));
          float k = 1. / max(c, 1e-6), solid = step(1e-6, c), around = step(1e-6, max(max(n.x, n.y), max(n.z, n.w)));
          float line = max(smoothstep(.012, .05, (max(n.x + n.y, n.z + n.w) - 2. * c) * k), smoothstep(.12, .3, (2. * c - min(n.x + n.y, n.z + n.w)) * k));
          line = solid > .5 ? line : around;
          vec3 col = aces(texture2D(tScene, vUv).rgb * uGain + uSky * (1. - solid) * (1.5 - vUv.y));
          col = mix(vec3(dot(col, vec3(.2126, .7152, .0722))), col, 1.12);
          col = mix(clamp(col, 0., 1.), vec3(.0025, .003, .007), line * uInk);
          gl_FragColor = vec4(pow(col, vec3(1. / 2.2)), uClear > .5 ? max(solid, around) : 1.);
        }`,
    }));
    const flat = new THREE.Camera();
    window.kit = { THREE, G, renderer };
    window.shoot = async (scene, camera, w, h, o = {}) => {
      const W = w * SS, H = h * SS;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(W, H, false);
      const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(W, H, THREE.FloatType) });
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, camera);
      const u = quad.material.uniforms;
      u.tScene.value = rt.texture; u.tDepth.value = rt.depthTexture;
      const px = (o.line ?? 2.4) * SS * 0.5;
      u.uStep.value.set(px / W, px / H);
      u.uClear.value = o.opaque ? 0 : 1; u.uGain.value = o.gain ?? 1; u.uInk.value = o.ink ?? 1; u.uSky.value.set(...(o.sky ?? [0, 0, 0]));
      renderer.setRenderTarget(null);
      renderer.render(quad, flat);
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const c = cv.getContext('2d');
      c.imageSmoothingQuality = 'high';
      c.drawImage(renderer.domElement, 0, 0, w, h);
      rt.dispose();
      return cv.toDataURL('image/webp', o.quality ?? 0.88);
    };
    window.lights = (scene, { sun = 3.4, sky = 2.2, at = [-60, 80, 75], size = 4, tint = 0xffe2b8, fill = 0xd6e6f5, ground = 0x9a8468 } = {}) => {
      const s = new THREE.DirectionalLight(tint, sun);
      s.position.set(...at);
      s.castShadow = true;
      s.shadow.mapSize.set(4096, 4096);
      s.shadow.bias = -0.0004;
      s.shadow.normalBias = 0.02;
      Object.assign(s.shadow.camera, { left: -size, right: size, top: size, bottom: -size, near: 1, far: 320 });
      scene.add(s, s.target, new THREE.HemisphereLight(fill, ground, sky));
    };
  });

  const jobs = {
    /** Each boi twice: head and shoulders, and dancing from horns to trainers. */
    async bois() {
      for (const team of ['garantido', 'caprichoso']) for (const view of ['bust', 'dance']) {
        writeImage(`menu-${view}-${team[0]}.webp`, await page.evaluate(async ({ team, view }) => {
          const { THREE } = window.kit;
          const { boiBody, boiGeometry, boiHead, HEAD_ON_BODY } = await import('/src/gfx/boi.ts');
          const red = team === 'garantido', k = red ? 1 : -1, bust = view === 'bust';
          const m = new THREE.MeshStandardMaterial({ vertexColors: true });
          const scene = new THREE.Scene();
          const mesh = (parts) => { const o = new THREE.Mesh(boiGeometry(parts), m); o.castShadow = o.receiveShadow = true; return o; };
          const body = mesh(boiBody(team, 0.03)), head = mesh(boiHead(team, 0.02));
          head.position.set(...HEAD_ON_BODY.at);
          head.rotation.set(HEAD_ON_BODY.tilt + 0.05, -k * (bust ? 0.1 : 0.24), k * 0.06);
          head.scale.setScalar(HEAD_ON_BODY.scale * 1.06);
          const boi = new THREE.Group();
          boi.add(body, head);
          boi.rotation.y = k * (bust ? 0.3 : 0.52);
          scene.add(boi);
          // The black ox is lit harder and bluer, or his face would be a hole in the page.
          window.lights(scene, red ? { size: 2 } : { size: 2, sun: 5.2, sky: 5.4, fill: 0x9cc4ff, ground: 0x4a66b0 });
          const cam = new THREE.PerspectiveCamera(20, 1, 3, 40);
          const y = bust ? 1.44 : 1.02;
          cam.position.set(0, y + (bust ? 0.12 : 0.25), bust ? 4.3 : 7.0);
          cam.lookAt(k * (bust ? 0.09 : 0.03), y, 0);
          return window.shoot(scene, cam, bust ? 640 : 760, bust ? 640 : 760, { line: bust ? 4.4 : 3.6, gain: red ? 0.92 : 1 });
        }, { team, view }));
      }
    },
    /** The night of the festival: each boi rides into the arena on his own side's motocar. */
    async hero() {
      for (const team of ['garantido', 'caprichoso']) {
        writeImage(`menu-hero-${team[0]}.webp`, await page.evaluate(async (team) => {
          const { THREE, G } = window.kit;
          const { boiBody, boiGeometry, boiHead, HEAD_ON_BODY } = await import('/src/gfx/boi.ts');
          const { createMotocar } = await import('/src/vehicle/model/index.ts');
          const { defaultLook } = await import('/src/vehicle/look.ts');
          const red = team === 'garantido', k = red ? 1 : -1;
          const car = createMotocar({ engine: 2, tires: 1, brakes: 1, suspension: 1, tank: 1, bed: 0, straps: 0, canopy: 0, guarana: 0, sound: 0, lights: 1, horn: 'boi', paint: red ? 'vermelho' : 'azul', accessories: ['penas', 'leque', 'sementes', 'palha'], team }, { ...defaultLook(team) });
          await new Promise((r) => setTimeout(r, 400));
          G.uWind.value = 0.4;
          const pose = { steer: k * 0.3, wheels: [0.3, 0.5, 1.1].map((spin) => ({ spin, travel: 0, contact: true })), speed: 6, throttle: 0.4, brake: 0, reverse: false, boost: false, headlight: false, lean: 0, airborne: false, damage: 0, dirt: 0, horn: false, rpm: 0.4 };
          for (let i = 0; i < 40; i++) car.update(pose, 1 / 30, 0);
          const m = new THREE.MeshStandardMaterial({ vertexColors: true });
          const mesh = (parts) => { const o = new THREE.Mesh(boiGeometry(parts), m); o.castShadow = o.receiveShadow = true; return o; };
          const body = mesh(boiBody(team, 0.03)), head = mesh(boiHead(team, 0.024));
          head.position.set(...HEAD_ON_BODY.at);
          head.rotation.set(HEAD_ON_BODY.tilt + 0.1, k * 0.12, k * 0.06);
          head.scale.setScalar(HEAD_ON_BODY.scale * 1.08);
          const boi = new THREE.Group();
          boi.add(body, head);
          boi.scale.setScalar(1.12);
          boi.position.set(0, 0.02, -0.02);
          car.bed.add(boi);
          const scene = new THREE.Scene();
          scene.add(car.root);
          window.lights(scene, red ? { size: 3.6, at: [60, 80, 60] } : { size: 3.6, at: [-60, 80, 60], sun: 4.4, sky: 4, fill: 0xa8c8ff, ground: 0x5a6fae });
          const cam = new THREE.PerspectiveCamera(24, 1, 2, 40);
          cam.position.set(k * 3.95, 1.9, 7.05);
          cam.lookAt(k * 0.1, 1.42, -0.35);
          return window.shoot(scene, cam, 1000, 1000, { line: 3.4 });
        }, team));
      }
    },
    /** Each galera's side of Motocar's Bumbódromo on the big night, for the halves of the title and the other menus. */
    async stands() {
      const shots = await page.evaluate(async () => {
        const { THREE, G } = window.kit;
        const { Layout } = await import('/src/world/layout.ts');
        const { createArena } = await import('/src/world/arena/index.ts');
        const { createPeople } = await import('/src/actors/people/index.ts');
        const layout = new Layout();
        const arena = createArena(layout, 'high');
        await new Promise((r) => setTimeout(r, 600));
        const people = createPeople('high');
        const fans = people.addCrowd(arena.crowd, { seated: false });
        const scene = new THREE.Scene();
        scene.add(arena.group, people.group);
        const camera = new THREE.PerspectiveCamera(46, 1.2, 1, 900);
        const { x, y, z } = arena.finish;
        const ctx = { time: 3, dt: 1 / 30, camera, player: new THREE.Vector3(x, y, z), playerVel: new THREE.Vector3(), hour: 20, night: 1, rain: 0, wind: 0.35, festival: 1, quality: 'high' };
        for (const [k, v] of [['uNight', 1], ['uFestival', 1], ['uWind', 0.35]]) G[k].value = v;
        window.lights(scene, { sun: 1.3, sky: 1.5, tint: 0xfff0dc, fill: 0xb8c4ff, ground: 0x7a5a70, at: [x, y + 140, z - 90], size: 90 });
        arena.setShow(0.75);
        const out = {};
        for (const [name, k] of [['g', -1], ['c', 1]]) {
          camera.position.set(x - k * 20, y + 5.2, z - 13);
          camera.lookAt(x + k * 34, y + 12.5, z + 5);
          camera.updateMatrixWorld();
          for (let i = 0; i < 45; i++) {
            ctx.time += ctx.dt;
            G.uTime.value = ctx.time;
            fans.density = 1; fans.excitement = 1; fans.visible = true;
            arena.update(ctx);
            people.update(ctx);
          }
          out[name] = await window.shoot(scene, camera, 1200, 1000, { line: 1.5, opaque: true, gain: 1.05, quality: 0.78, sky: [0.012, 0.022, 0.085] });
        }
        return out;
      });
      for (const [k, url] of Object.entries(shots)) writeImage(`menu-stand-${k}.webp`, url);
    },
    /** Side view for the road that fills up while the game loads. */
    async motocar() {
      writeImage('menu-motocar.webp', await page.evaluate(async () => {
        const { THREE, G } = window.kit;
        const { createMotocar } = await import('/src/vehicle/model/index.ts');
        const { defaultLook } = await import('/src/vehicle/look.ts');
        const car = createMotocar({ engine: 2, tires: 1, brakes: 1, suspension: 1, tank: 1, bed: 2, straps: 0, canopy: 0, guarana: 0, sound: 0, lights: 1, horn: 'boi', paint: 'amarelo', accessories: ['penas', 'leque', 'palha'], team: 'garantido' }, { ...defaultLook('garantido') });
        await new Promise((r) => setTimeout(r, 400));
        G.uWind.value = 0.4;
        const pose = { steer: 0, wheels: [0.3, 0.5, 1.1].map((spin) => ({ spin, travel: 0, contact: true })), speed: 6, throttle: 0.4, brake: 0, reverse: false, boost: false, headlight: false, lean: 0, airborne: false, damage: 0, dirt: 0, horn: false, rpm: 0.4 };
        for (let i = 0; i < 40; i++) car.update(pose, 1 / 30, 0);
        const scene = new THREE.Scene();
        scene.add(car.root);
        window.lights(scene, { size: 3.4, at: [-70, 80, 40] });
        const cam = new THREE.PerspectiveCamera(20, 1, 2, 40);
        cam.position.set(-8.6, 1.5, 0);
        cam.lookAt(0, 0.98, -0.32);
        return window.shoot(scene, cam, 600, 420, { line: 2.6 });
      }));
    },
    /**
     * App icons: one face, two bois. `head` is the width of the face from ear to ear and `y` where its
     * middle sits, both in icon widths. Launchers may crop a maskable icon to a circle 80% wide, so its face
     * is smaller. iOS rounds the corners itself and paints transparency black.
     */
    async icons() {
      const faces = await page.evaluate(async () => {
        const { THREE } = window.kit;
        const { boiGeometry, boiHead, boiNeck } = await import('/src/gfx/boi.ts');
        const out = {};
        for (const team of ['garantido', 'caprichoso']) {
          const red = team === 'garantido', scene = new THREE.Scene(), m = new THREE.MeshStandardMaterial({ vertexColors: true });
          for (const parts of [boiHead(team, 0.02), boiNeck(team, 1.6, 0.04)]) { const o = new THREE.Mesh(boiGeometry(parts), m); o.castShadow = o.receiveShadow = true; scene.add(o); }
          window.lights(scene, red ? { size: 2 } : { size: 2, sun: 5.2, sky: 5.4, fill: 0x9cc4ff, ground: 0x4a66b0 });
          const cam = new THREE.PerspectiveCamera(16, 1, 4, 40);
          cam.position.set(0, 0.2, 7.4);
          cam.lookAt(0, 0.12, 0);
          out[team] = await window.shoot(scene, cam, 1024, 1024, { line: 7, gain: red ? 0.92 : 1.1, quality: 0.95 });
        }
        return out;
      });
      for (const [name, size, head, y, corner] of [['favicon-32', 32, 1.2, 0.54, 0.2], ['icon-192', 192, 1.08, 0.53, 0.22], ['icon-512', 512, 1.08, 0.53, 0.22], ['icon-maskable-512', 512, 0.84, 0.54, 0], ['apple-touch-icon', 180, 1.08, 0.53, 0]]) {
        const url = await page.evaluate(async ({ faces, size, head, y, corner }) => {
          const cv = document.createElement('canvas');
          cv.width = cv.height = size;
          const c = cv.getContext('2d');
          c.imageSmoothingQuality = 'high';
          c.beginPath(); c.roundRect(0, 0, size, size, corner * size); c.clip();
          for (const [team, side, colour] of [['garantido', 0, '#d7141a'], ['caprichoso', 1, '#1463d8']]) {
            const img = new Image();
            img.src = faces[team];
            await img.decode();
            c.save();
            c.beginPath(); c.rect(side * size / 2, 0, size / 2, size); c.clip();
            c.fillStyle = colour; c.fillRect(0, 0, size, size);
            c.drawImage(img, (0.5 - head / 2) * size, (y - head / 2) * size, head * size, head * size);
            c.restore();
          }
          return cv.toDataURL('image/png');
        }, { faces, size, head, y, corner });
        fs.writeFileSync(path.join(MODELS_DIR, '..', `${name}.png`), Buffer.from(url.split(',')[1], 'base64'));
        console.log(`${name}.png`);
      }
    },
    /** The logo is Motocar's: painted-boat letters that swell towards both ends, plumes and ribbon. */
    async logo() {
      writeImage('logo.webp', await page.evaluate(async () => {
        const { plumes, INK } = await import('/src/ui/art.ts');
        const { HEART, starPath } = await import('/src/ui/icons.ts');
        const text = 'BUMBÁ RUSH', size = [214, 192, 176, 166, 162, 60, 166, 176, 192, 214], base = [372, 363, 356, 352, 351, 351, 352, 356, 363, 372];
        const ruler = document.createElement('canvas').getContext('2d');
        const widths = [...text].map((ch, i) => { ruler.font = `${size[i]}px Bungee`; return ruler.measureText(ch).width * (ch === ' ' ? 1.7 : 0.93); });
        const total = widths.reduce((p, q) => p + q, 0);
        let x = 700 - total / 2;
        const letters = [...text].map((ch, i) => { const t = `<text x="${x.toFixed(1)}" y="${base[i]}" font-size="${size[i]}">${ch}</text>`; x += widths[i]; return t; }).join('');
        let ext = '';
        for (let i = 9; i > 0; i--) ext += `<use href="#t" x="${(i * 1.5).toFixed(1)}" y="${(i * 2.3).toFixed(1)}"/>`;
        const curl = (sx, tx) => `<g transform="translate(${tx} 0) scale(${sx} 1)" fill="none" stroke-linecap="round">${[[INK, 15], ['#ffc21c', 7]].map(([k, w]) => `<path d="M0 452c-40-16-92-8-104 22-8 20 12 36 28 26 14-9 6-27-8-23M-28 462c-26 6-44 18-54 40M-52 446c-14-16-36-18-50-8" stroke="${k}" stroke-width="${w}"/>`).join('')}</g>`;
        const holder = document.createElement('div');
        holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="560" viewBox="26 0 1348 539"><defs>
          <linearGradient id="a" x1="0" y1="200" x2="0" y2="380" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff8cf"/><stop offset=".36" stop-color="#ffdb45"/><stop offset=".56" stop-color="#ffc21c"/><stop offset=".565" stop-color="#ff9a12"/><stop offset="1" stop-color="#ee5a0a"/></linearGradient>
          <linearGradient id="b" x1="0" x2="1400" gradientUnits="userSpaceOnUse"><stop offset=".5" stop-color="#8f0d14"/><stop offset=".5" stop-color="#0a2f78"/></linearGradient>
          <linearGradient id="c" x1="0" x2="1400" gradientUnits="userSpaceOnUse"><stop offset=".5" stop-color="#e01f26"/><stop offset=".5" stop-color="#1463d8"/></linearGradient>
          <g id="t" style="font-family:Bungee">${letters}</g></defs>
          ${plumes(700, 372, 19, 352, 36, 164)}
          <g stroke="${INK}" stroke-width="34" stroke-linejoin="round" fill="${INK}"><use href="#t"/><use href="#t" x="14" y="21"/></g>
          <g stroke="url(#b)" stroke-width="15" stroke-linejoin="round" fill="url(#b)">${ext}</g>
          <use href="#t" stroke="#fff3dc" stroke-width="15" stroke-linejoin="round" fill="#fff3dc"/><use href="#t" fill="url(#a)"/>
          ${curl(1, 368)}${curl(-1, 1032)}
          <g stroke-linejoin="round"><path d="M368 418 318 440l26 22-30 26 74 6zM1032 418l50 22-26 22 30 26-74 6z" fill="url(#b)" stroke="${INK}" stroke-width="9"/>
          <path d="M360 404C530 432 870 432 1040 404v88c-170 28-510 28-680 0z" fill="${INK}" stroke="${INK}" stroke-width="20"/><path d="M360 404C530 432 870 432 1040 404v88c-170 28-510 28-680 0z" fill="url(#c)" stroke="#ffc21c" stroke-width="7"/></g>
          <path id="p" d="M376 479C540 505 860 505 1024 479" fill="none"/>
          <g style="font-family:Bungee" font-size="71" text-anchor="middle" letter-spacing="11"><text fill="${INK}" stroke="${INK}" stroke-width="9" transform="translate(3 5)"><textPath href="#p" startOffset="50.5%">PARINTINS</textPath></text><text fill="#fff3dc"><textPath href="#p" startOffset="50.5%">PARINTINS</textPath></text></g>
          <g transform="translate(316 424) rotate(-10) scale(2.5)"><path d="${HEART}" fill="#e01f26" stroke="${INK}" stroke-width="7" stroke-linejoin="round" paint-order="stroke"/><path d="${HEART}" fill="none" stroke="#fff3dc" stroke-width="2.2"/></g>
          <g transform="translate(1006 420) rotate(10) scale(2.5)"><path d="${starPath(16, 17, 15, 6.9)}" fill="#1463d8" stroke="${INK}" stroke-width="7" stroke-linejoin="round" paint-order="stroke"/><path d="${starPath(16, 17, 15, 6.9)}" fill="none" stroke="#fff3dc" stroke-width="2.2"/></g></svg>`;
        document.body.prepend(holder);
        window.logo = holder.firstChild;
        // An <img> cannot see the page's fonts, so the face travels inside the drawing.
        const face = [...document.styleSheets].flatMap((l) => [...l.cssRules]).find((r) => r.style?.fontFamily?.includes('Bungee') && !/vietnamese|latin-ext/.test(r.cssText));
        const bytes = new Uint8Array(await (await fetch(face.style.src.match(/url\("?([^")]+)/)[1])).arrayBuffer());
        const css = document.createElementNS('http://www.w3.org/2000/svg', 'style');
        css.textContent = `@font-face{font-family:Bungee;src:url(data:font/woff2;base64,${btoa(Array.from(bytes, (v) => String.fromCharCode(v)).join(''))})}`;
        window.logo.prepend(css);
        const img = new Image();
        img.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(window.logo))}`;
        await img.decode();
        await new Promise((r) => setTimeout(r, 300));
        const cv = document.createElement('canvas');
        cv.width = 1100; cv.height = 440;
        cv.getContext('2d').drawImage(img, 0, 0, 1100, 440);
        return cv.toDataURL('image/webp', 0.9);
      }));
    },
    /** The picture chats show beside a shared link (og:image): both bois, face to face, and the logo. */
    async card() {
      const files = ['menu-stand-g', 'menu-stand-c', 'menu-hero-g', 'menu-hero-c', 'logo'];
      const urls = files.map((name) => `data:image/webp;base64,${fs.readFileSync(path.join(MODELS_DIR, `${name}.webp`)).toString('base64')}`);
      const url = await page.evaluate(async (urls) => {
        const [standG, standC, heroG, heroC, logo] = await Promise.all(urls.map(async (src) => { const img = new Image(); img.src = src; await img.decode(); return img; }));
        const cv = document.createElement('canvas');
        cv.width = 1200; cv.height = 630;
        const c = cv.getContext('2d');
        c.imageSmoothingQuality = 'high';
        for (const [stand, hero, x, veil] of [[standG, heroG, 0, '#4a060a70'], [standC, heroC, 600, '#0b2c7470']]) {
          c.save();
          c.beginPath(); c.rect(x, 0, 600, 630); c.clip();
          c.drawImage(stand, x - 90, 0, 780, 650);
          c.fillStyle = veil; c.fillRect(x, 0, 600, 630);
          c.drawImage(hero, x + 40, 140, 520, 520);
          c.restore();
        }
        c.drawImage(logo, 325, 8, 550, 220);
        return cv.toDataURL('image/jpeg', 0.86);
      }, urls);
      fs.writeFileSync(path.join(MODELS_DIR, '..', 'share.jpg'), Buffer.from(url.split(',')[1], 'base64'));
      console.log('share.jpg');
    },
  };
  for (const [name, job] of Object.entries(jobs)) if (!only.length || only.includes(name)) await job();
});
