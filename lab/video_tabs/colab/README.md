# Training on Colab from here

`bridge.py` (run with colab-mcp's own Python: `$(uv tool dir)/colab-mcp/bin/python colab/bridge.py`) writes a one-time address to `url`; open it in a
Chrome signed in to Colab and press Connect. Then, from this folder: `python run.py 'print(1)'` runs a cell, `python up.py FILE /content/FILE` sends a
file. The machine is wiped when the session ends: fetch checkpoints as they come. Datasets are fetched there from their public pages (Zenodo, EGDB's
Drive folder); reels, anything split from them, and test clips stay on the Mac.
`url`, `cell` and `s.sock` are private to a session and ignored by git.

Lost connection: `bridge.py` keeps its address, so in the page run the command "Connect to a local Colab MCP server" again and press Connect; the
machine and whatever runs on it carry on meanwhile. `watch.sh STEP` waits for a checkpoint and brings it home (`fetch.py`).

What went wrong once (g1): twice the learning rate, normalisation layers left free (their statistics drifted by up to 400 %) and half precision in the
recurrent layers. Loss fell while the held-out score dropped .833 -> .768. Check early (`--first 200`).

Colab switches the machine off when no *cell* runs for about 90 minutes, whatever runs in the background (2026-12-24: two hours of prepared lessons and a training were lost). Keep a cell running that follows the log
(`python run.py '!tail -f /content/strum.log' 86400`), and fetch every finished checkpoint at once.
