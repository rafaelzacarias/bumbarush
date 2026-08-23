import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pw from 'playwright-core';

const { chromium } = pw;
const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, '../..');
const workDir = path.resolve(process.env.TRAILER_WORK_DIR || path.join(toolsDir, 'work'));
const outputDir = path.join(workDir, 'overlays');
const font = fs.readFileSync(path.join(repoRoot, 'public/fonts/permanent-marker.woff2')).toString('base64');
fs.mkdirSync(outputDir, { recursive: true });

function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  const bundled = chromium.executablePath();
  if (bundled && fs.existsSync(bundled)) return bundled;

  const cache = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (fs.existsSync(cache)) {
    const versions = fs.readdirSync(cache)
      .filter((name) => name.startsWith('chromium-'))
      .sort().reverse();
    for (const version of versions) {
      for (const platform of ['chrome-mac-arm64', 'chrome-mac']) {
        const candidate = path.join(cache, version, platform, 'Chromium.app', 'Contents', 'MacOS', 'Chromium');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  throw new Error('Chromium not found. Set CHROMIUM_PATH or run: npx playwright install chromium');
}

const overlays = {
  intro: {
    className: 'full intro cap-title',
    html: '<div class="kicker">DOIS BOIS. UM BUMBÓDROMO.</div><div class="brand">BUMBÁ<br>RUSH</div><div class="rule"></div><div class="sub">RITMO, TORCIDA E PRESSÃO</div>',
  },
  scene1: {
    className: 'scene lime',
    html: '<div class="step">01 / ENTRE NO RITMO</div><div class="line">A PISTA<br>CHAMA.</div>',
  },
  scene2: {
    className: 'scene gold',
    html: '<div class="step">02 / GANHE A ARQUIBANCADA</div><div class="line">A GALERA<br>RESPONDE.</div>',
  },
  scene3: {
    className: 'scene red',
    html: '<div class="step">03 / CANTE JUNTO</div><div class="line">LETRA<br>NA TELA.</div>',
  },
  scene3ShortCap: {
    className: 'scene lime',
    html: '<div class="step">03 / SUBA O NÍVEL</div><div class="line">DIFÍCIL<br>MUDA TUDO.</div>',
  },
  scene4: {
    className: 'scene red',
    html: '<div class="step">04 / DE ONTEM E DE HOJE</div><div class="line compact">TOADAS<br>CLÁSSICAS<br>E ATUAIS.</div>',
  },
  scene4Cap: {
    className: 'scene lime',
    html: '<div class="step">04 / DE ONTEM E DE HOJE</div><div class="line compact">TOADAS<br>CLÁSSICAS<br>E ATUAIS.</div>',
  },
  scene5: {
    className: 'scene lime',
    html: '<div class="step">05 / SUBA O NÍVEL</div><div class="line">DIFÍCIL<br>MUDA TUDO.</div>',
  },
  scene6: {
    className: 'scene gold',
    html: '<div class="step">06 / NÃO PISQUE</div><div class="line">100+<br>COMBO.</div>',
  },
  scene7: {
    className: 'scene red',
    html: '<div class="step">06 / SOLTE O CURINGA</div><div class="line">VIRE<br>O JOGO.</div>',
  },
  scene8: {
    className: 'scene lime',
    html: '<div class="step">07 / ESCOLHA SUA TOADA</div><div class="line compact">20 TOADAS.<br>DOIS BOIS.</div>',
  },
  modeClassic: {
    className: 'mode classic-mode',
    html: '<div class="mode-mark"><span>MODO</span><b>CLÁSSICO</b><i>4 FAIXAS</i></div>',
  },
  modeBatucada: {
    className: 'mode batucada-mode',
    html: '<div class="mode-mark"><span>MODO</span><b>BATUCADA</b><i>COURO × ARO</i></div>',
  },
  modeMarujada: {
    className: 'mode marujada-mode',
    html: '<div class="mode-mark"><span>MODO</span><b>MARUJADA</b><i>COURO × ARO</i></div>',
  },
  outro: {
    className: 'full outro',
    html: '<div class="question">QUAL BOI<br>VAI TE ESCOLHER?</div><div class="brand small">BUMBÁ RUSH</div><div class="cta">JOGUE AGORA</div>',
  },
};

const css = `
@font-face { font-family: Marker; src: url(data:font/woff2;base64,${font}) format('woff2'); }
* { box-sizing: border-box; }
html, body { margin: 0; width: 1080px; height: 1920px; overflow: hidden; background: transparent; }
body { font-family: Marker, sans-serif; color: #fff; text-transform: uppercase; }
.frame { position: relative; width: 1080px; height: 1920px; letter-spacing: 0; }
.full { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 0 70px; background: rgba(3,2,7,.56); }
.intro { justify-content: center; }
.kicker { font-size: 34px; color: #ffce4d; text-shadow: 0 4px 18px #000; margin-bottom: 40px; }
.brand { font-size: 178px; line-height: .78; color: #fff; text-shadow: 0 8px 0 #09050b, 0 0 42px rgba(255,45,62,.85), 0 0 90px rgba(46,168,255,.55); }
.brand.small { font-size: 74px; line-height: 1; margin-top: 64px; }
.rule { width: 150px; height: 8px; margin: 54px 0 28px; background: #ffce4d; box-shadow: 0 0 24px rgba(255,206,77,.75); }
.sub { font-size: 34px; text-shadow: 0 4px 18px #000; }
.cap-title .kicker, .cap-title .brand, .cap-title .sub { color: #d8f25a; }
.scene { padding: 112px 74px 0; text-align: left; }
.scene::before { content: ''; position: absolute; inset: 0 0 auto; height: 560px; background: linear-gradient(to bottom, rgba(2,1,5,.78), transparent); }
.scene > * { position: relative; }
.step { display: inline-block; font-size: 27px; padding-bottom: 11px; border-bottom: 6px solid currentColor; text-shadow: 0 3px 14px #000; }
.line { margin-top: 25px; font-size: 84px; line-height: .88; text-shadow: 0 5px 0 #09050b, 0 0 26px rgba(0,0,0,.95); }
.line.compact { font-size: 68px; }
.red .step, .red .line { color: #ff5968; }
.lime .step, .lime .line { color: #d8f25a; }
.gold .step, .gold .line { color: #ffce4d; }
.mode-mark { position: absolute; left: 74px; top: 520px; text-align: left; text-shadow: 0 3px 14px #000; }
.mode-mark::before { content: ''; display: block; width: 76px; height: 4px; margin-bottom: 13px; background: currentColor; box-shadow: 0 0 16px currentColor; }
.mode-mark span, .mode-mark i { display: block; font-style: normal; font-size: 22px; line-height: 1; color: #fff; }
.mode-mark b { display: block; margin: 5px 0 7px; font-size: 48px; line-height: .9; font-weight: 400; }
.classic-mode .mode-mark { color: #ffce4d; }
.batucada-mode .mode-mark { color: #ff5968; }
.marujada-mode .mode-mark { color: #8ef1ff; }
.outro { justify-content: center; background: rgba(3,2,7,.64); }
.question { font-size: 91px; line-height: .9; text-shadow: 0 6px 0 #08050b, 0 0 34px rgba(255,206,77,.45); }
.cta { margin-top: 72px; padding: 24px 50px; background: #ffce4d; color: #10060a; font-size: 44px; border: 5px solid #fff; box-shadow: 0 0 38px rgba(255,206,77,.72); }
`;

const browser = await chromium.launch({ headless: true, executablePath: findChromium() });
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  for (const [name, overlay] of Object.entries(overlays)) {
    await page.setContent(`<style>${css}</style><div class="frame ${overlay.className}">${overlay.html}</div>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(outputDir, `${name}.png`), omitBackground: true });
    console.log(`${name}.png`);
  }
} finally {
  await browser.close();
}
