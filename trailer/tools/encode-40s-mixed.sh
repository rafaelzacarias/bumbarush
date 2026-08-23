#!/bin/zsh
set -euo pipefail
TOOLS_DIR=${0:A:h}
TRAILER_DIR=${TOOLS_DIR:h}
WORK_DIR=${TRAILER_WORK_DIR:-$TOOLS_DIR/work}
OUTPUT=${TRAILER_OUTPUT:-$TRAILER_DIR/bumba-rush-trailer-40s-classico-marujada-batucada.mp4}
cd "$WORK_DIR"

ffmpeg -hide_banner -y \
  -i raw/mix-01-cap-classic.webm \
  -i raw/mix-02-gar-bateria.webm \
  -i raw/mix-03-gar-classic.webm \
  -i raw/mix-04-cap-bateria.webm \
  -i raw/mix-05-cap-classic-hard.webm \
  -i raw/mix-06-gar-bateria-hard.webm \
  -i raw/mix-07-cap-classic-hard.webm \
  -i raw/mix-08-gar-bateria-finale.webm \
  -filter_complex "
    movie=overlays/intro.png,format=rgba[intro];
    movie=overlays/scene1.png,format=rgba[s1];
    movie=overlays/scene2.png,format=rgba[s2];
    movie=overlays/scene3.png,format=rgba[s3];
    movie=overlays/scene4Cap.png,format=rgba[s4];
    movie=overlays/scene5.png,format=rgba[s5];
    movie=overlays/scene7.png,format=rgba[s7];
    movie=overlays/scene8.png,format=rgba[s8];
    movie=overlays/scene6.png,format=rgba[s6];
    movie=overlays/modeClassic.png,format=rgba,split=4[mc0][mc1][mc2][mc3];
    movie=overlays/modeBatucada.png,format=rgba,split=3[bt0][bt1][bt2];
    movie=overlays/modeMarujada.png,format=rgba[mj0];
    movie=overlays/outro.png,format=rgba[outro];
    [0:v]trim=duration=5,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v0];
    [v0][intro]overlay=0:0:enable='between(t,0,1.7)'[v0a];
    [v0a][s1]overlay=0:0:enable='gte(t,1.7)'[v0b];
    [v0b][mc0]overlay=0:0:enable='gte(t,1.7)',fade=t=in:st=0:d=0.16:color=black,fade=t=out:st=4.88:d=0.12:color=white,format=yuv420p[v0o];
    [1:v]trim=duration=5,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v1];
    [v1][s2]overlay=0:0[v1a];
    [v1a][bt0]overlay=0:0,fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=4.88:d=0.12:color=white,format=yuv420p[v1o];
    [2:v]trim=duration=5,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v2];
    [v2][s3]overlay=0:0[v2a];
    [v2a][mc1]overlay=0:0,fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=4.88:d=0.12:color=white,format=yuv420p[v2o];
    [3:v]trim=duration=5,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v3];
    [v3][s4]overlay=0:0[v3a];
    [v3a][mj0]overlay=0:0,fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=4.88:d=0.12:color=white,format=yuv420p[v3o];
    [4:v]trim=duration=5,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v4];
    [v4][s5]overlay=0:0[v4a];
    [v4a][mc2]overlay=0:0,fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=4.88:d=0.12:color=white,format=yuv420p[v4o];
    [5:v]trim=duration=5,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v5];
    [v5][s7]overlay=0:0[v5a];
    [v5a][bt1]overlay=0:0,fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=4.88:d=0.12:color=white,format=yuv420p[v5o];
    [6:v]trim=duration=5,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v6];
    [v6][s8]overlay=0:0[v6a];
    [v6a][mc3]overlay=0:0,fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=4.88:d=0.12:color=white,format=yuv420p[v6o];
    [7:v]trim=duration=5,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v7];
    [v7][s6]overlay=0:0:enable='lt(t,3.1)'[v7a];
    [v7a][bt2]overlay=0:0:enable='lt(t,3.1)'[v7b];
    [v7b][outro]overlay=0:0:enable='gte(t,3.1)',fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=4.72:d=0.28:color=black,format=yuv420p[v7o];
    [0:a]atrim=duration=5,asetpts=PTS-STARTPTS,aresample=48000,afade=t=out:st=4.90:d=0.10[a0];
    [1:a]atrim=duration=5,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=4.90:d=0.10[a1];
    [2:a]atrim=duration=5,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=4.90:d=0.10[a2];
    [3:a]atrim=duration=5,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=4.90:d=0.10[a3];
    [4:a]atrim=duration=5,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=4.90:d=0.10[a4];
    [5:a]atrim=duration=5,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=4.90:d=0.10[a5];
    [6:a]atrim=duration=5,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=4.90:d=0.10[a6];
    [7:a]atrim=duration=5,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=4.65:d=0.35[a7];
    [v0o][a0][v1o][a1][v2o][a2][v3o][a3][v4o][a4][v5o][a5][v6o][a6][v7o][a7]concat=n=8:v=1:a=1[v][a]
  " \
  -map "[v]" -map "[a]" \
  -c:v libx264 -preset slow -crf 20 -profile:v high -level 4.2 \
  -pix_fmt yuv420p -r 60 -fps_mode cfr \
  -c:a aac -b:a 192k -ar 48000 \
  -t 40 \
  -movflags +faststart \
  "$OUTPUT"
