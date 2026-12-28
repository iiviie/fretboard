# a fresh Colab machine as a second bench, for public lesson clips only.  bash many.sh   log: /content/many.log
set -u; cd /content; say(){ echo "$(date +%T) $*"; }
pip install -q "onnxruntime>=1.19" "numba>=0.61" "opencv-python-headless>=4.10" soundfile gdown pytest > pip.log 2>&1 || { say "FAILED pip"; exit 1; }; say tools
[ -d /content/guifir ] || { for k in 1 2 3; do gdown -q 1Ri42XQnpwWQzjNLOPgZCR2XCx9YGrqxc -O g.tar && break; sleep 20; done
  echo "$1  g.tar" | sha256sum -c - || { say "FAILED: not the file we know"; exit 1; }
  mkdir -p x && tar xf g.tar -C x && rm g.tar; python seal.py x/GuiFiR || { say "FAILED seal"; exit 1; }; mv x/GuiFiR guifir; rmdir x; }
say "clips: $(find guifir -name '*.mp4' | wc -l), the sealed test part is gone"; nproc; free -g | sed -n 2p; say READY
