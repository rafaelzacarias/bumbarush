#!/bin/zsh
set -euo pipefail
TOOLS_DIR=${0:A:h}
TRAILER_DIR=${TOOLS_DIR:h}
WORK_DIR=${TRAILER_WORK_DIR:-$TOOLS_DIR/work}
cd "$WORK_DIR"

ffmpeg -hide_banner -y \
  -i raw/01-cap-normal.webm \
  -i raw/02-gar-normal.webm \
  -i raw/03-cap-hard.webm \
  -i raw/04-gar-finale.webm \
  -filter_complex "
    movie=overlays/intro.png,format=rgba[intro];
    movie=overlays/scene1.png,format=rgba[s1];
    movie=overlays/scene2.png,format=rgba[s2];
    movie=overlays/scene3ShortCap.png,format=rgba[s3];
    movie=overlays/scene4.png,format=rgba[s4];
    movie=overlays/outro.png,format=rgba[outro];
    [0:v]trim=duration=5.25,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v0];
    [v0][intro]overlay=0:0:enable='between(t,0,1.8)'[v0a];
    [v0a][s1]overlay=0:0:enable='gte(t,1.8)',fade=t=in:st=0:d=0.18:color=black,fade=t=out:st=5.13:d=0.12:color=white,format=yuv420p[v0o];
    [1:v]trim=duration=5.25,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v1];
    [v1][s2]overlay=0:0,fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=5.13:d=0.12:color=white,format=yuv420p[v1o];
    [2:v]trim=duration=5.15,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v2];
    [v2][s3]overlay=0:0,fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=5.03:d=0.12:color=white,format=yuv420p[v2o];
    [3:v]trim=duration=5.25,setpts=PTS-STARTPTS,fps=60,scale=1080:1920,format=rgba[v3];
    [v3][s4]overlay=0:0:enable='lt(t,3.25)'[v3a];
    [v3a][outro]overlay=0:0:enable='gte(t,3.25)',fade=t=in:st=0:d=0.12:color=white,fade=t=out:st=5.0:d=0.25:color=black,format=yuv420p[v3o];
    [0:a]atrim=duration=5.25,asetpts=PTS-STARTPTS,aresample=48000,afade=t=out:st=5.15:d=0.10[a0];
    [1:a]atrim=duration=5.25,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=5.15:d=0.10[a1];
    [2:a]atrim=duration=5.15,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=5.05:d=0.10[a2];
    [3:a]atrim=duration=5.25,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.08,afade=t=out:st=4.9:d=0.35[a3];
    [v0o][a0][v1o][a1][v2o][a2][v3o][a3]concat=n=4:v=1:a=1[v][a]
  " \
  -map "[v]" -map "[a]" \
  -c:v libx264 -preset slow -crf 17 -profile:v high -level 4.2 \
  -pix_fmt yuv420p -r 60 -fps_mode cfr \
  -c:a aac -b:a 192k -ar 48000 \
  -movflags +faststart \
  "$TRAILER_DIR/bumba-rush-trailer.mp4"
