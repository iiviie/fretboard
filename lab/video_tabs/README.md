# Video to tab

Guitar video in, tab out, with no large model in the loop. An experiment on branch `video-tabs`.

Reference work: GPT-6.3 Astra transcribed five clips by building signal-processing charts and frame contact sheets and then
reading them itself. Asked how (2026-12-22), it put pitch at ~80 % computed audio, string choice at ~60 % video frames
and ~25 % playability, and the final notes were typed in by hand. So the parts to replace are the reading and the
stitching, not the measuring.

    uv sync && uv run python prepare.py     # collects data/ from this Mac (not committed: other people's recordings)

Two references, never mixed up:
- `gtNN`: Guitar-TECHS player 3, per-string MIDI pickup. Truth (after a measured per-take lag, see `lag.py`).
- `killshot, reflections, zeher_*, avivi_*`: Astra's tabs. A strong opinion, with weak spots it listed itself.

Scores: `note` = right pitch within 80 ms; `octave` = same, any octave; `tab` = also the right string.
