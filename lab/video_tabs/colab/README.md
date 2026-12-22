# Training on Colab from here

`bridge.py` (run with colab-mcp's own Python: `$(uv tool dir)/colab-mcp/bin/python colab/bridge.py`) writes a one-time address to `url`; open it in a
Chrome signed in to Colab and press Connect. Then, from this folder: `python run.py 'print(1)'` runs a cell, `python up.py FILE /content/FILE` sends a
file. The machine is wiped when the session ends: fetch checkpoints as they come. Datasets are fetched there from their public pages (Zenodo, EGDB's
Drive folder); reels, anything split from them, and test clips stay on the Mac.
`url`, `cell` and `s.sock` are private to a session and ignored by git.
