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

On 2026-12-24 Colab switched the machine off "due to inactivity" with a training running in the background, although a short cell had asked for the log every few minutes; two hours of prepared lessons went with it.
What exactly counts as activity is not known here. So: fetch every finished checkpoint at once, and next time try one cell that stays running (`tail -f` on the log) before trusting it with a long job.

`cjob.py` lets several worktrees work on one machine at the same time (`python cjob.py` explains itself); `many.sh` sets it up with the public GuiFiR
clips, without the sealed test part (`seal.py`). `cjob.py` refuses to send videos, sound, pictures, networks taught on private videos and every text
that names one; the list of private names is given by `PRIVATE_IDS` and is not in git.

Files over 1.5 MB no longer go through the notebook page (`cjob.carry`): on 30 December 2026 the page grew to 5 GB, filled the Mac's swap and disk, broke, and the
new page got a new, empty machine, five times in one day. They now pass through a draft release of our private repository and are deleted there at once (9 MB: 8 s instead of 38 s).
A notebook page opened anew is always a new machine: `empty.ipynb` keeps nothing.
