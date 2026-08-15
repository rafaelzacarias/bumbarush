# Reusable Trailer Prompt

Use this prompt to generate another Bumbá Rush trailer in the same style:

```text
Create a vertical social trailer for Bumbá Rush using real gameplay from the running app.

DELIVERY
- 1080×1920, 9:16.
- H.264 video with AAC stereo game audio.
- Constant 60 fps, verified with FFprobe.
- Maximum 30 seconds; prefer an exact 30.000-second extended cut or a 20–22 second short cut.
- No black gaps, decode errors, fake gameplay, stock footage, or external music.

CAPTURE
- Record in headed, GPU-backed Chromium.
- Use the app's __BM__.start(songId, { autoplay: true, seek, difficulty }) API.
- Capture the real WebGL arena, HUD canvas, live current/next karaoke lines, and Web Audio master bus into one composite canvas.
- Include both Garantido and Caprichoso.
- Show escalating progression: normal chart → crowd response → visible karaoke → classic/current songs → hard mode → high combo and chant.
- Use different songs and meaningful lyric-heavy seek points rather than padding one clip.

EDITING RHYTHM
- Open on active gameplay, not a blank logo card.
- Put the Bumbá Rush title over moving gameplay during the first 1.5–1.8 seconds.
- Use hard musical cuts and very short white impact flashes between stages.
- Keep each stage around 4–5 seconds.
- End with a two-second CTA over the strongest gameplay moment.

TYPOGRAPHY
- Use the bundled Permanent Marker font.
- Uppercase, large, compact, left-aligned progression cards in the upper third.
- Use short lines, usually 2–4 words per line.
- Preserve enough clear gameplay under every card.
- Do not use generic sans-serif marketing typography.

COLOR CONTRACT
- Caprichoso gameplay typography: yellow-green #d8f25a.
- Garantido gameplay typography: red #ff5968.
- Shared progression and CTA accents: gold #ffce4d.
- Use a transparent near-black top scrim for readability.
- Keep live karaoke in its actual in-game active-word colors.

VOICE / COPY
- Portuguese, direct, percussive, culturally grounded in Parintins.
- Say “boi contrário,” never “outro boi.”
- Good progression vocabulary:
  01 / ENTRE NO RITMO — A PISTA CHAMA.
  02 / GANHE A ARQUIBANCADA — A GALERA RESPONDE.
  03 / CANTE JUNTO — LETRA NA TELA.
  04 / DE ONTEM E DE HOJE — TOADAS CLÁSSICAS E ATUAIS.
  05 / SUBA O NÍVEL — DIFÍCIL MUDA TUDO.
  06 / NÃO PISQUE — 100+ COMBO.
- CTA: QUAL BOI VAI TE ESCOLHER? / BUMBÁ RUSH / JOGUE AGORA.

QUALITY CHECKS
- Inspect a storyboard with frames from every stage.
- Confirm lyrics are visible in every gameplay scene.
- Confirm Caprichoso cards are yellow-green and Garantido cards are red.
- FFprobe must report r_frame_rate=60/1 and avg_frame_rate=60/1.
- Decode the final MP4 end to end with FFmpeg and require zero errors.
- Scan for unintended black sections.
- Do not overwrite an existing cut unless explicitly requested; use a new filename.
```
