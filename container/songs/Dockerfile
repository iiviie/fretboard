# syntax=docker/dockerfile:1
# Songs without a Mac: one start of this image claims one job from the queue, does it, publishes the
# result and ends (docs/deploy.md, "Songs without a Mac"; server/cloud/box.ts has the exit codes).
#
#   docker build --platform linux/amd64 -f container/songs/Dockerfile -t fretboard-songs .
#   docker run --rm -e FRETBOARD_API=https://… -e FRETBOARD_RUNNER_TOKEN=… fretboard-songs
#
# Everything a job needs is baked in and pinned: nothing is installed or fetched at run time except
# the job itself, its recording and its tabs. No PyTorch in the result: the separator is Rust
# (htdemucs-rs), and PyTorch only converts its weights during the build.
# The layers go from what changes least to what changes most: a code change ships the last few MB.

# What splits a recording. mega: Mega 53 alone, one pass (the default). kimmega: Kim's model for the
# vocals, then Mega 53, for about 1.8 times the price: --build-arg SEPARATOR=kimmega. Both are
# measured side by side in docs/song-price.md; the image holds only the weights its choice needs.
ARG SEPARATOR=mega
ARG DEBIAN=debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
ARG NODE=node:26-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
ARG RUST=rust:1.99-slim-trixie@sha256:f6c4a35d21dbb3c89d7a8d056c193e94fc09037f2b58dd858b09c39a47dd02d7
ARG UV=ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f

FROM ${UV} AS uv
FROM ${NODE} AS node

# ---- the separator, at a fixed commit ----
FROM ${RUST} AS separator
ADD https://github.com/crosmos-labs/htdemucs-rs.git#71f70c2cfbbbc2cf28fce68220738c48d4df7798 /src
WORKDIR /src
RUN cargo build --release --locked --bin htdemucs-rs && mkdir /out && cp target/release/htdemucs-rs /out/ && rm -rf target

# ---- a few lines of C that close the runner's memory to the programs it starts ----
FROM ${RUST} AS private
COPY container/songs/private.c /src/
RUN mkdir /out && gcc -O2 -Wall -Werror -shared -fPIC -o /out/private.node /src/private.c

# ---- the separator's weights, both MIT ----
# From where the separator's README says, converted with its own tools in the environments it pins,
# and checked before and after (the files' names go into the results, so they matter). One step each, so the checkpoints and PyTorch stay in no layer.
FROM ${DEBIAN} AS convert
COPY --from=uv /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
ADD https://github.com/crosmos-labs/htdemucs-rs.git#71f70c2cfbbbc2cf28fce68220738c48d4df7798 /src
ENV UV_NO_CACHE=1 UV_PYTHON_INSTALL_DIR=/tmp/python
COPY <<'SH' /convert.sh
set -eu
get() { curl -sSfL --retry 5 --retry-all-errors -o "/tmp/$1" "$2"; echo "$3  /tmp/$1" | sha256sum -c; }
env_of() { # <name> <the repo's requirements, without what only its reference runs use>
  uv venv -q --python 3.11.17 "/tmp/$1"
  grep -vE '^(demucs|torchaudio)==' "$2" > "/tmp/$1.txt"
  uv pip install -q --python "/tmp/$1/bin/python" --index-strategy unsafe-best-match -r "/tmp/$1.txt"
}
mega53() { # <name> <arguments of the converter>
  MSST=https://github.com/ZFTurbo/Music-Source-Separation-Training/releases/download/v1.0.21
  get mega53.ckpt $MSST/mvsep_mega_model_bs_roformer_53_stems_v1.ckpt c62820893bbf86d4e734f966bd142d9157cfc8bb8e79e9d8f9ea553f3ff3519f
  get mega.yaml $MSST/mvsep_mega_model_bs_roformer_53_stems.yaml 7e198062a251587088adb91215a4f44ab59e67bd62fcc805cf54d6e7dfc51103
  env_of megapy .github/bench/bsr_requirements.txt
  /tmp/megapy/bin/python tools/bsroformer.py convert /tmp/mega53.ckpt /tmp/mega.yaml --name "$@"
}
keep() { # <file>...: only these, in /weights
  mkdir /weights
  for f in "$@"; do cp "weights/$f" /weights/; done
  rm -rf /tmp/* weights
  cd /weights && ls -l && sha256sum *
}
SH
WORKDIR /src

# Mega 53's five heads the app has a stem for: vocals, drums, bass, guitar and keys, in one pass.
FROM convert AS weights-mega
RUN <<'SH'
. /convert.sh
mega53 mega5 --stems vocal,drums,bass,guitar,keys
keep mega5.json mega5.safetensors
sha256sum -c <<'SUMS'
4f8671430a7b6c9e5ff1b15cbe0aea19a1aff0188281bc62386333b706623817  mega5.json
ae7bf218e7344f58a929011449ccde4366d901ed1ea1ae8483d3befaf807f44d  mega5.safetensors
SUMS
SH

# Kim's Mel-Band RoFormer for the vocals, and Mega 53's other four heads.
FROM convert AS weights-kimmega
ADD https://github.com/KimberleyJensen/Mel-Band-Roformer-Vocal-Model.git#25f44ffb55ee3c301281bba21b2d6d311cb69ae2 /kim
RUN <<'SH'
. /convert.sh
get MelBandRoformer.ckpt https://huggingface.co/KimberleyJSN/melbandroformer/resolve/main/MelBandRoformer.ckpt 87201f4d31afb5bc79993230fc49446918425574db48c01c405e44f365c7559e
env_of kimpy .github/bench/mr_requirements.txt
/tmp/kimpy/bin/python tools/melroformer.py convert /kim /tmp/MelBandRoformer.ckpt
mega53 mega
keep melroformer.json melroformer.safetensors mega.json mega.safetensors
sha256sum -c <<'SUMS'
09ea199dcb950b1de48949eebdc5e39c2d32a55399ee9e206a54af687825d823  mega.json
8d20c1dff9fc87be9b413855af4b105b4580922791851abec9feea9f9589e7af  mega.safetensors
8a8fc7bc452f35c753f6879e0724d87b3782dbf621398a4d1c3c7e13eff9ce80  melroformer.json
9415b610c38c5194212e0602b1b830c170188d51f337b546ae9c435a88dff03f  melroformer.safetensors
SUMS
SH
FROM weights-${SEPARATOR} AS weights

# ---- what hears a song's chords, the rhythm of its tab and its words (scripts/ear, scripts/words_hear.py), its networks MIT and Apache-2.0 ----
# The chord, beat and note networks from their makers' repositories at fixed commits, every file checked by its hash and written
# as ONNX, where it isn't that already (models.py compares its answers with the network's own); the speech recogniser as it is published. 33 and 484 MB.
FROM convert AS ear
COPY scripts/ear/models.py scripts/ear/requirements-models.txt /ear/
RUN <<'SH'
set -eu
uv venv -q --python 3.11.17 /tmp/py
# (PyTorch for a processor alone: the one on PyPI brings two gigabytes for graphics cards.)
grep -vE '^torch(audio)?==' /ear/requirements-models.txt > /tmp/rest.txt
uv pip install -q --python /tmp/py/bin/python --index-url https://download.pytorch.org/whl/cpu torch==2.9.1 torchaudio==2.9.1
uv pip install -q --python /tmp/py/bin/python -r /tmp/rest.txt
/tmp/py/bin/python /ear/models.py /opt/ear/chords
rm -rf /opt/ear/chords/fetched
mkdir -p /opt/ear/words && cd /opt/ear/words
from=https://huggingface.co/Systran/faster-whisper-small/resolve/536b0662742c02347bc0e980a01041f333bce120
for f in config.json model.bin tokenizer.json vocabulary.txt; do curl -sSfL --retry 5 --retry-all-errors -o $f $from/$f; done
sha256sum -c <<'SUMS'
b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828  config.json
3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671  model.bin
fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab  tokenizer.json
34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913  vocabulary.txt
SUMS
rm -rf /tmp/*
ls -lR /opt/ear
SH

# ---- ffmpeg: only what a song needs ----
# It opens files strangers upload, so it is built with the audio formats an upload may have (server/
# songs/upload.ts) and the ones this app writes, and nothing else: no network, no video, no devices.
FROM ${DEBIAN} AS ffmpeg
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gcc libc6-dev make nasm pkg-config xz-utils libopus-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /src
ADD --checksum=sha256:1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433 https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz /src/ffmpeg.tar.xz
RUN tar xf ffmpeg.tar.xz --strip-components=1 && rm ffmpeg.tar.xz \
 && ./configure --prefix=/usr/local --disable-autodetect --disable-everything --disable-network --disable-doc --disable-ffplay --disable-debug \
      --enable-libopus \
      --enable-protocol=file,pipe,fd \
      --enable-demuxer=mov,mp3,aac,flac,wav,w64,ogg,matroska,aiff,caf,mpegts \
      --enable-decoder='aac,aac_latm,mp3,mp3float,flac,alac,vorbis,opus,pcm_*,adpcm_ms,adpcm_ima_wav,adpcm_ima_qt' \
      --enable-parser=aac,aac_latm,mpegaudio,flac,vorbis,opus \
      --enable-encoder=aac,flac,libopus,pcm_s16le,pcm_s24le,pcm_f32le \
      --enable-muxer=ipod,mp4,mov,webm,matroska,flac,wav,adts,pcm_s16le,pcm_f32le,null \
      --enable-filter=aresample,aformat,anull,amerge,pan,volume,atrim \
      --enable-bsf=aac_adtstoasc,null \
 && make -j"$(nproc)" >/dev/null && make install-progs DESTDIR=/out >/dev/null && make distclean >/dev/null \
 && strip /out/usr/local/bin/* && ls -l /out/usr/local/bin

# ---- Python: what lines chords and tabs up (scripts/*.py), and yt-dlp, each in its own place ----
FROM ${DEBIAN} AS python
COPY --from=uv /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
ENV UV_NO_CACHE=1 UV_PYTHON_INSTALL_DIR=/opt/python UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY scripts/requirements-audio.txt scripts/requirements-ear.txt container/songs/requirements-ytdlp.txt /req/
RUN <<'SH'
set -eu
for v in audio ytdlp; do
  uv venv -q --python 3.11.17 /opt/$v
  uv pip install -q --python /opt/$v/bin/python --no-deps --only-binary :all: -r /req/requirements-$v.txt
done
# What hears chords and words, into the aligner's Python: its versions of what both use stay.
uv pip install -q --python /opt/audio/bin/python --no-deps --only-binary :all: -r /req/requirements-ear.txt
# Test suites and what only a desktop Python uses.
find /opt/audio /opt/ytdlp -type d \( -name tests -o -name test \) -path '*/site-packages/*' -prune -exec rm -rf {} +
cd /opt/python/*/lib && rm -rf python3.11/test python3.11/idlelib python3.11/tkinter python3.11/ensurepip python3.11/turtledemo tcl* tk* itcl* thread* libtcl* libtk*
find /opt/python -name '*.a' -delete
# File times in whole seconds, as an image keeps them: numba's cache (below) is thrown away when a
# source file's time isn't exactly the one it was compiled at.
/opt/audio/bin/python - <<'PY'
import os
for d, _, files in os.walk('/opt/audio'):
    for f in files:
        p = os.path.join(d, f)
        if not os.path.islink(p):
            os.utime(p, (int(os.stat(p).st_mtime),) * 2)
PY
du -sh /opt/*
SH

# ---- this app's own code: three plain files, no node_modules ----
FROM node AS app
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npx esbuild scripts/runner.ts scripts/song.ts server/songs/worker.ts --bundle --platform=node --format=esm --target=node26 \
      --entry-names='[name]' --out-extension:.js=.mjs --outdir=/out --log-level=warning && ls -l /out

# ---- the image ----
FROM ${DEBIAN}
ARG SEPARATOR
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libstdc++6 libatomic1 libopus0 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --create-home --home-dir /work song
COPY --from=weights /weights /opt/weights
COPY --from=ear /opt/ear /opt/ear
COPY --from=python /opt /opt
COPY --from=ffmpeg /out/usr/local/bin/ /usr/local/bin/
COPY --from=separator /out/ /usr/local/bin/
COPY --from=node /usr/local/bin/node /usr/local/bin/node
# YouTube's player code runs in Node, without a file or network permission (yt-dlp's own rule).
RUN ln -s /opt/ytdlp/bin/yt-dlp /usr/local/bin/yt-dlp && echo '--js-runtimes node' > /etc/yt-dlp.conf \
 && mkdir -p /work/songs /work/tmp && chown -R song:song /work
WORKDIR /app
COPY scripts/*.py scripts/requirements-*.txt scripts/
COPY scripts/ear scripts/ear
COPY --from=private /out/ js/
COPY --from=app /out/ js/
# Work, caches and temporary files go to /work, the only place its user can write; all of it goes
# with the container. One thread per library in Python: its work is one stage after another, and
# idle threads that spin are billed too.
ENV HOME=/work TMPDIR=/work/tmp FRETBOARD_PRIVATE=/app/js/private.node \
    FRETBOARD_CACHE=/work/cache FRETBOARD_SONGS=/work/songs \
    FRETBOARD_BUNDLES=/app/js FRETBOARD_NODE=/usr/local/bin/node FRETBOARD_PYTHON=/opt/audio/bin/python \
    FRETBOARD_SEPARATOR=${SEPARATOR} FRETBOARD_HTDEMUCS_RS=/usr/local/bin/htdemucs-rs FRETBOARD_HTDEMUCS_WEIGHTS=/opt/weights FRETBOARD_HTDEMUCS_THREADS=2 \
    FRETBOARD_EAR_MODELS=/opt/ear/chords FRETBOARD_WORDS_PYTHON=/opt/audio/bin/python FRETBOARD_WORDS_MODEL=/opt/ear/words FRETBOARD_WORDS_THREADS=2 \
    FRETBOARD_JOB_MINUTES=180 FRETBOARD_TAB_MAX_SEC=660 \
    OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 NUMBA_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 \
    NUMBA_CACHE_DIR=/work/numba NUMBA_CPU_NAME=generic NUMBA_CPU_FEATURES=
USER song
# What the aligner compiles on first use, compiled now, for any x86-64 (NUMBA_CPU_*: the machine
# that runs this isn't the one that builds it).
RUN --mount=type=bind,source=container/songs/warm.py,target=/tmp/warm.py /opt/audio/bin/python /tmp/warm.py
# Cloudflare gives every process root's capabilities, whichever user it runs as: with those a program
# could read what isn't its own and write anywhere. They are given up before anything of ours runs
# (a start without them, as Docker's, has nothing to give up), and nothing it starts can get them back.
ENTRYPOINT ["/usr/bin/setpriv", "--no-new-privs", "--inh-caps=-all", "--ambient-caps=-all", "/usr/local/bin/node", "/app/js/runner.mjs", "once"]
