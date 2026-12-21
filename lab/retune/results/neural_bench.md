# Retune neural methods: bench (interim, before the runner)

`python -m retune_lab.neural.bench`, GPU box (RTX 4060 Laptop), corpus v3 without the owner's stems (78 items),
2026-11-24, metrics as they were before the -60 dB pre-echo floor. Medians over items; pitch, shift error and
LUFS columns are absolute values.

Variants: `*_mel` = log-mel interpolated along its band centres; `*_mel_lin` = linear |STFT| interpolated along
frequency, then mel (`_tonal`: partial level kept); `*_varispeed` = mel of a tape-slowed copy framed on the
input's clock (exact in Hz); `_env` = the input's long-term spectral envelope kept as a fixed EQ; `*_hybrid` =
rb_r3_formant, then re-vocoded (`_pv`: librosa_pv, then re-vocoded); `gt_<vocoder>` = the ground truth through
that vocoder, the ceiling of any method built on it. The shipped defaults are `bigvgan_mel` / `discoder_mel` =
varispeed_env; the hybrids now start from rb_r3_hybrid (see leaderboard.md for those).


### Tier A, k=2 (11 items, median over items)

| variant | MR-STFT dB | log-mel dB | env dB | ViSQOL | pitch vs gt c | note c | onset r | pre-echo dB | LUFS d | shift err c | onset ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| librosa_pv | 8.28 | 7.93 | 9.82 | 3.73 | 0.72 | 0.00 | 0.67 | 28.61 | 2.78 | 0.12 | 11.61 |
| bigvgan_mel | 8.55 | 8.14 | 7.81 | 3.65 | 2.92 | 10.00 | 0.93 | 3.18 | 3.84 | 2.04 | 0.00 |
| bigvgan_mel_lin | 7.87 | 7.22 | 7.68 | 3.72 | 2.58 | 8.75 | 0.94 | 2.97 | 2.86 | 2.44 | 0.00 |
| bigvgan_mel_lin_tonal | 7.64 | 6.85 | 7.20 | 3.72 | 2.50 | 8.75 | 0.94 | 2.97 | 1.92 | 2.35 | 0.00 |
| bigvgan_hybrid_pv | 8.55 | 8.32 | 8.85 | 3.71 | 1.13 | 5.00 | 0.63 | 29.01 | 3.51 | 0.82 | 11.61 |
| gt_bigvgan | 3.34 | 1.47 | 2.67 | 4.51 | 1.30 | 0.00 | 1.00 | 0.82 | 0.73 | 2.38 | 0.00 |
| discoder_mel | 8.15 | 7.15 | 7.32 | 3.80 | 2.28 | 10.00 | 0.94 | 1.70 | 2.37 | 1.42 | 0.00 |
| discoder_hybrid_pv | 8.53 | 8.09 | 8.53 | 3.69 | 1.92 | 0.00 | 0.67 | 28.22 | 2.97 | 1.76 | 11.61 |
| gt_discoder | 3.79 | 1.33 | 3.32 | 4.61 | 2.02 | 0.00 | 1.00 | 0.08 | 0.22 | 2.14 | 0.00 |
| rb_r3_formant | 6.52 | 5.16 | 6.14 | 3.98 | 0.79 | 5.00 | 0.94 | 4.12 | 0.44 | 0.17 | 0.00 |
| bigvgan_varispeed | 7.65 | 6.76 | 7.21 | 3.78 | 1.74 | 10.00 | 0.93 | 3.43 | 1.81 | 1.19 | 0.00 |
| bigvgan_varispeed_env | 7.32 | 6.43 | 6.47 | 3.73 | 2.69 | 10.00 | 0.93 | 3.55 | 2.42 | 1.66 | 0.00 |
| discoder_varispeed | 7.55 | 6.43 | 6.77 | 3.89 | 1.77 | 5.00 | 0.93 | 2.73 | 0.71 | 1.63 | 0.00 |
| discoder_varispeed_env | 7.13 | 5.85 | 6.40 | 3.86 | 3.33 | 5.00 | 0.94 | 2.96 | 1.08 | 1.36 | 0.00 |
| bigvgan_hybrid | 6.72 | 5.35 | 6.25 | 3.88 | 1.58 | 5.00 | 0.95 | 3.16 | 0.36 | 0.90 | 0.00 |
| discoder_hybrid | 6.74 | 5.41 | 6.36 | 3.95 | 0.95 | 0.00 | 0.95 | 3.62 | 0.30 | 1.54 | 0.00 |

### Tier A, k=4 (11 items, median over items)

| variant | MR-STFT dB | log-mel dB | env dB | ViSQOL | pitch vs gt c | note c | onset r | pre-echo dB | LUFS d | shift err c | onset ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| librosa_pv | 10.33 | 10.43 | 13.44 | 3.63 | 1.37 | 0.00 | 0.53 | 7.23 | 3.54 | 0.24 | 11.61 |
| bigvgan_mel | 10.43 | 10.72 | 12.01 | 3.65 | 4.39 | 10.00 | 0.92 | -0.41 | 5.55 | 2.73 | 0.00 |
| bigvgan_mel_lin | 9.83 | 9.89 | 11.91 | 3.61 | 3.20 | 8.75 | 0.92 | 0.84 | 4.27 | 1.80 | 0.00 |
| bigvgan_mel_lin_tonal | 9.09 | 8.82 | 10.36 | 3.63 | 2.97 | 10.00 | 0.92 | 0.84 | 2.34 | 1.68 | 0.00 |
| bigvgan_hybrid_pv | 10.61 | 10.86 | 12.86 | 3.53 | 1.63 | 5.00 | 0.53 | 7.47 | 4.13 | 1.32 | 11.61 |
| gt_bigvgan | 3.42 | 1.41 | 2.33 | 4.49 | 1.80 | 0.00 | 1.00 | 0.15 | 0.71 | 1.89 | 0.00 |
| discoder_mel | 9.87 | 9.96 | 11.27 | 3.81 | 2.74 | 15.00 | 0.92 | -0.07 | 3.03 | 2.08 | 0.00 |
| discoder_hybrid_pv | 10.41 | 10.54 | 12.23 | 3.60 | 2.47 | 0.00 | 0.54 | 7.32 | 3.66 | 1.97 | 11.61 |
| gt_discoder | 3.72 | 1.29 | 3.01 | 4.63 | 2.68 | 0.00 | 1.00 | 0.11 | 0.17 | 2.34 | 0.00 |
| rb_r3_formant | 7.27 | 6.01 | 7.14 | 3.94 | 2.06 | 0.00 | 0.90 | 2.43 | 0.99 | 0.15 | 2.90 |
| bigvgan_varispeed | 9.24 | 9.07 | 10.74 | 3.55 | 2.61 | 10.00 | 0.86 | -0.74 | 1.87 | 3.43 | 0.00 |
| bigvgan_varispeed_env | 8.15 | 7.39 | 8.35 | 3.54 | 3.52 | 8.75 | 0.89 | -2.18 | 2.59 | 2.19 | 0.00 |
| discoder_varispeed | 9.10 | 9.04 | 10.05 | 3.87 | 1.95 | 10.00 | 0.91 | -1.47 | 0.74 | 1.30 | 0.00 |
| discoder_varispeed_env | 7.91 | 7.03 | 8.20 | 3.72 | 3.60 | 10.00 | 0.91 | -0.75 | 1.27 | 2.28 | 0.00 |
| bigvgan_hybrid | 7.29 | 6.10 | 7.46 | 3.88 | 2.11 | 7.50 | 0.90 | 2.13 | 0.23 | 1.59 | 0.00 |
| discoder_hybrid | 7.34 | 6.26 | 7.44 | 3.89 | 3.18 | 0.00 | 0.92 | 1.97 | 0.74 | 2.56 | 0.00 |

### Tier B, k=2 (5 items, median over items)

| variant | MR-STFT dB | log-mel dB | env dB | ViSQOL | pitch vs gt c | note c | onset r | pre-echo dB | LUFS d | shift err c | onset ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| librosa_pv | 7.45 | 5.23 | 6.97 | 3.76 | 1.52 | 2.50 | 0.57 | 1.51 | 3.03 | 0.04 | 17.41 |
| bigvgan_mel | 6.98 | 4.53 | 5.08 | 4.15 | 0.99 | 18.75 | 0.99 | 0.06 | 3.57 | 1.98 | 0.00 |
| bigvgan_mel_lin | 6.53 | 3.97 | 4.63 | 4.00 | 2.31 | 10.00 | 0.99 | -0.26 | 2.89 | 1.35 | 0.00 |
| bigvgan_mel_lin_tonal | 6.25 | 3.49 | 4.11 | 4.00 | 2.22 | 10.00 | 0.99 | -0.17 | 1.93 | 1.55 | 0.00 |
| bigvgan_hybrid_pv | 7.73 | 5.68 | 6.06 | 3.83 | 2.49 | 10.00 | 0.56 | 1.91 | 4.04 | 1.73 | 17.41 |
| gt_bigvgan | 4.92 | 1.33 | 2.16 | 4.60 | 0.67 | 5.00 | 1.00 | 0.53 | 1.06 | 0.29 | 0.00 |
| discoder_mel | 6.43 | 3.66 | 4.66 | 4.07 | 1.69 | 10.00 | 0.99 | -0.44 | 1.55 | 2.21 | 0.00 |
| discoder_hybrid_pv | 7.70 | 5.39 | 7.05 | 3.74 | 0.87 | 5.00 | 0.58 | 1.02 | 3.07 | 0.49 | 11.61 |
| gt_discoder | 4.85 | 0.87 | 2.13 | 4.68 | 0.56 | 5.00 | 1.00 | 0.03 | 0.06 | 1.20 | 0.00 |
| rb_r3_formant | 5.69 | 3.05 | 2.87 | 4.25 | 1.21 | 0.00 | 0.99 | 0.86 | 0.40 | 0.08 | 0.00 |
| bigvgan_varispeed | 6.33 | 3.32 | 4.23 | 3.98 | 1.64 | 13.75 | 0.97 | -0.02 | 1.69 | 2.33 | 0.00 |
| bigvgan_varispeed_env | 6.16 | 2.95 | 3.59 | 4.16 | 2.17 | 12.50 | 0.97 | -0.02 | 2.29 | 1.72 | 0.00 |
| discoder_varispeed | 6.30 | 3.18 | 4.22 | 4.07 | 0.91 | 5.00 | 0.98 | -0.29 | 0.45 | 0.49 | 0.00 |
| discoder_varispeed_env | 6.16 | 2.66 | 3.44 | 4.13 | 0.83 | 5.00 | 0.98 | -0.22 | 0.85 | 1.00 | 0.00 |
| bigvgan_hybrid | 6.27 | 3.25 | 3.32 | 4.26 | 1.49 | 10.00 | 0.99 | 1.01 | 1.04 | 1.06 | 0.00 |
| discoder_hybrid | 6.29 | 3.12 | 3.09 | 4.25 | 1.04 | 10.00 | 0.99 | 1.12 | 0.35 | 0.44 | 0.00 |

### Tier B, k=4 (5 items, median over items)

| variant | MR-STFT dB | log-mel dB | env dB | ViSQOL | pitch vs gt c | note c | onset r | pre-echo dB | LUFS d | shift err c | onset ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| librosa_pv | 9.01 | 6.21 | 10.67 | 3.52 | 2.21 | 5.00 | 0.52 | 1.33 | 3.46 | 0.15 | 17.41 |
| bigvgan_mel | 8.32 | 5.85 | 8.34 | 3.76 | 3.71 | 15.00 | 0.99 | -0.49 | 4.12 | 2.03 | 0.00 |
| bigvgan_mel_lin | 8.07 | 5.53 | 8.17 | 3.68 | 4.29 | 10.00 | 0.99 | -0.26 | 3.30 | 4.88 | 0.00 |
| bigvgan_mel_lin_tonal | 7.33 | 4.68 | 6.68 | 3.67 | 4.44 | 10.00 | 0.99 | -0.27 | 1.51 | 4.66 | 0.00 |
| bigvgan_hybrid_pv | 9.18 | 6.95 | 10.43 | 3.67 | 2.27 | 10.00 | 0.51 | 1.32 | 4.31 | 0.94 | 17.41 |
| gt_bigvgan | 4.85 | 1.16 | 1.83 | 4.58 | 0.49 | 7.50 | 1.00 | 0.05 | 0.98 | 0.89 | 0.00 |
| discoder_mel | 7.99 | 5.27 | 8.15 | 3.50 | 1.80 | 78.75 | 0.99 | -0.44 | 2.03 | 1.30 | 0.00 |
| discoder_hybrid_pv | 9.21 | 6.52 | 10.54 | 3.60 | 2.06 | 2.50 | 0.53 | 1.19 | 3.50 | 0.70 | 17.41 |
| gt_discoder | 4.74 | 0.85 | 1.94 | 4.66 | 1.17 | 10.00 | 1.00 | -0.12 | 0.09 | 1.11 | 0.00 |
| rb_r3_formant | 6.64 | 3.56 | 4.08 | 3.57 | 2.01 | 10.00 | 0.98 | 0.92 | 0.59 | 0.28 | 0.00 |
| bigvgan_varispeed | 7.70 | 4.94 | 7.45 | 3.86 | 1.66 | 10.00 | 0.88 | -0.44 | 1.61 | 1.82 | 0.00 |
| bigvgan_varispeed_env | 6.50 | 3.36 | 5.30 | 3.93 | 1.96 | 11.25 | 0.91 | -0.72 | 1.84 | 1.58 | 0.00 |
| discoder_varispeed | 7.63 | 4.34 | 7.30 | 3.76 | 3.97 | 60.00 | 0.98 | -0.41 | 0.53 | 1.03 | 0.00 |
| discoder_varispeed_env | 6.55 | 3.38 | 5.54 | 3.87 | 1.57 | 60.00 | 0.98 | -0.60 | 0.89 | 0.73 | 0.00 |
| bigvgan_hybrid | 6.52 | 3.58 | 4.47 | 3.63 | 2.76 | 10.00 | 0.98 | 1.18 | 0.55 | 0.76 | 0.00 |
| discoder_hybrid | 6.57 | 3.53 | 4.22 | 3.58 | 2.05 | 5.00 | 0.98 | 1.04 | 0.50 | 2.27 | 0.00 |

### Tier C, k=2 (7 items, median over items)

| variant | note c | onset r | pre-echo dB | LUFS d | shift err c | onset ms |
|---|---|---|---|---|---|---|
| librosa_pv | 0.00 | 0.83 | 3.63 | 3.00 | 0.25 | 11.61 |
| bigvgan_mel | 2.50 | 0.99 | -0.56 | 2.71 | 1.92 | 0.00 |
| bigvgan_mel_lin | 0.00 | 1.00 | -0.26 | 1.44 | 1.07 | 0.00 |
| bigvgan_mel_lin_tonal | 0.00 | 1.00 | -0.25 | 0.45 | 0.97 | 0.00 |
| bigvgan_hybrid_pv | 0.00 | 0.81 | 3.96 | 4.00 | 2.14 | 11.61 |
| discoder_mel | 10.00 | 0.99 | 0.19 | 1.91 | 1.24 | 0.00 |
| discoder_hybrid_pv | 0.00 | 0.82 | 3.15 | 2.99 | 2.81 | 11.61 |
| rb_r3_formant | 0.00 | 0.99 | -0.11 | 0.03 | 0.07 | 0.00 |
| bigvgan_varispeed | 0.00 | 0.99 | -0.27 | 0.63 | 0.95 | 0.00 |
| bigvgan_varispeed_env | 0.00 | 0.99 | -0.83 | 1.15 | 0.68 | 0.00 |
| discoder_varispeed | 0.00 | 0.99 | -0.29 | 0.32 | 0.80 | 0.00 |
| discoder_varispeed_env | 0.00 | 0.99 | -0.95 | 0.49 | 0.75 | 0.00 |
| bigvgan_hybrid | 0.00 | 0.99 | -0.10 | 0.45 | 1.23 | 0.00 |
| discoder_hybrid | 0.00 | 0.99 | -0.38 | 0.26 | 2.22 | 0.00 |

### Tier C, k=4 (7 items, median over items)

| variant | note c | onset r | pre-echo dB | LUFS d | shift err c | onset ms |
|---|---|---|---|---|---|---|
| librosa_pv | 0.00 | 0.80 | 4.55 | 3.34 | 0.20 | 11.61 |
| bigvgan_mel | 5.00 | 0.98 | 0.41 | 4.27 | 2.30 | 0.00 |
| bigvgan_mel_lin | 10.00 | 0.99 | 0.07 | 2.48 | 1.90 | 0.00 |
| bigvgan_mel_lin_tonal | 10.00 | 0.99 | 0.00 | 0.52 | 2.00 | 0.00 |
| bigvgan_hybrid_pv | 0.00 | 0.78 | 4.59 | 4.07 | 1.09 | 11.61 |
| discoder_mel | 2.50 | 0.99 | -0.30 | 2.75 | 1.78 | 0.00 |
| discoder_hybrid_pv | 0.00 | 0.80 | 4.67 | 3.33 | 1.43 | 11.61 |
| rb_r3_formant | 0.00 | 0.99 | 0.05 | 0.50 | 0.12 | 0.00 |
| bigvgan_varispeed | 0.00 | 0.97 | -1.10 | 1.05 | 1.22 | 0.00 |
| bigvgan_varispeed_env | 0.00 | 0.97 | -1.26 | 1.57 | 1.38 | 0.00 |
| discoder_varispeed | 0.00 | 0.99 | -0.79 | 0.26 | 1.07 | 0.00 |
| discoder_varispeed_env | 0.00 | 0.99 | -1.31 | 1.06 | 0.91 | 0.00 |
| bigvgan_hybrid | 0.00 | 0.99 | 0.12 | 0.42 | 1.44 | 0.00 |
| discoder_hybrid | 10.00 | 0.99 | -0.13 | 0.52 | 2.57 | 0.00 |

### Tier D, k=2 (20 items, median over items)

| variant | MR-STFT dB | log-mel dB | env dB | ViSQOL | pitch vs gt c | note c | onset r | pre-echo dB | LUFS d | shift err c | onset ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| librosa_pv | 5.05 | 6.47 | 6.35 | 2.58 | 1.26 | 0.00 | 0.72 | 4.68 | 3.30 | 0.06 | 11.61 |
| bigvgan_mel | 4.48 | 5.28 | 4.27 | 2.71 | 1.84 | 10.00 | 0.94 | 0.48 | 3.33 | 1.86 | 0.00 |
| bigvgan_mel_lin | 4.31 | 4.98 | 4.16 | 2.78 | 2.01 | 10.00 | 0.95 | 0.19 | 1.77 | 1.00 | 0.00 |
| bigvgan_mel_lin_tonal | 4.20 | 4.54 | 3.79 | 2.77 | 1.97 | 10.00 | 0.95 | 0.19 | 0.79 | 1.05 | 0.00 |
| bigvgan_hybrid_pv | 5.14 | 6.72 | 6.34 | 2.52 | 1.86 | 10.00 | 0.71 | 4.73 | 3.96 | 0.90 | 11.61 |
| gt_bigvgan | 2.74 | 1.05 | 1.23 | 4.51 | 1.06 | 0.00 | 0.99 | 0.22 | 0.83 | 1.15 | 0.00 |
| discoder_mel | 4.51 | 5.02 | 4.22 | 2.79 | 1.82 | 10.00 | 0.95 | 0.02 | 2.11 | 1.35 | 0.00 |
| discoder_hybrid_pv | 5.12 | 6.57 | 6.43 | 2.61 | 1.72 | 5.00 | 0.72 | 4.12 | 3.30 | 2.02 | 11.61 |
| gt_discoder | 2.87 | 1.08 | 1.54 | 3.88 | 1.38 | 2.50 | 1.00 | -0.29 | 0.23 | 1.65 | 0.00 |
| rb_r3_formant | 4.26 | 4.47 | 3.52 | 2.51 | 1.36 | 10.00 | 0.94 | 0.17 | 0.55 | 0.04 | 0.00 |
| bigvgan_varispeed | 4.32 | 4.75 | 3.88 | 2.57 | 1.85 | 10.00 | 0.94 | -0.06 | 0.95 | 1.09 | 0.00 |
| bigvgan_varispeed_env | 4.18 | 4.47 | 3.57 | 3.04 | 1.62 | 10.00 | 0.94 | -0.08 | 1.54 | 0.91 | 0.00 |
| discoder_varispeed | 4.40 | 4.76 | 4.10 | 2.56 | 1.87 | 10.00 | 0.95 | -0.37 | 0.27 | 1.47 | 0.00 |
| discoder_varispeed_env | 4.31 | 4.40 | 3.89 | 2.98 | 2.10 | 10.00 | 0.95 | -0.29 | 0.85 | 0.98 | 0.00 |
| bigvgan_hybrid | 4.30 | 4.56 | 3.68 | 2.48 | 2.07 | 10.00 | 0.93 | 0.62 | 0.90 | 0.88 | 0.00 |
| discoder_hybrid | 4.33 | 4.52 | 3.90 | 2.56 | 1.51 | 10.00 | 0.93 | -0.08 | 0.61 | 1.49 | 0.00 |

### Tier D, k=4 (20 items, median over items)

| variant | MR-STFT dB | log-mel dB | env dB | ViSQOL | pitch vs gt c | note c | onset r | pre-echo dB | LUFS d | shift err c | onset ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| librosa_pv | 5.85 | 6.86 | 8.13 | 2.04 | 1.92 | 0.00 | 0.70 | 3.14 | 3.33 | 0.13 | 11.61 |
| bigvgan_mel | 5.21 | 6.10 | 6.30 | 2.27 | 3.32 | 10.00 | 0.93 | 0.11 | 4.41 | 2.21 | 0.00 |
| bigvgan_mel_lin | 5.09 | 5.71 | 6.06 | 2.37 | 2.66 | 10.00 | 0.94 | -0.09 | 2.90 | 1.01 | 0.00 |
| bigvgan_mel_lin_tonal | 4.82 | 4.78 | 5.13 | 2.36 | 2.55 | 10.00 | 0.94 | -0.02 | 1.14 | 1.00 | 0.00 |
| bigvgan_hybrid_pv | 5.89 | 7.08 | 7.96 | 2.20 | 2.52 | 10.00 | 0.68 | 3.30 | 4.03 | 0.88 | 10.16 |
| gt_bigvgan | 2.81 | 1.05 | 1.22 | 4.50 | 1.25 | 0.00 | 0.99 | 0.19 | 1.00 | 2.21 | 0.00 |
| discoder_mel | 5.21 | 5.91 | 6.16 | 2.10 | 2.86 | 10.00 | 0.95 | -0.41 | 2.82 | 2.12 | 0.00 |
| discoder_hybrid_pv | 5.91 | 6.98 | 8.15 | 2.10 | 3.10 | 4.99 | 0.69 | 3.13 | 3.45 | 1.88 | 10.16 |
| gt_discoder | 2.94 | 1.06 | 1.49 | 3.92 | 2.22 | 5.00 | 0.99 | -0.31 | 0.21 | 2.31 | 0.00 |
| rb_r3_formant | 4.69 | 4.34 | 3.73 | 1.85 | 2.04 | 10.00 | 0.94 | -0.40 | 0.67 | 0.09 | 0.00 |
| bigvgan_varispeed | 5.00 | 5.18 | 5.39 | 2.08 | 3.83 | 10.00 | 0.91 | -0.39 | 1.25 | 1.18 | 0.00 |
| bigvgan_varispeed_env | 4.73 | 4.66 | 4.46 | 2.91 | 3.82 | 10.00 | 0.91 | -0.11 | 2.29 | 1.66 | 1.45 |
| discoder_varispeed | 5.03 | 5.21 | 5.45 | 2.19 | 2.52 | 10.00 | 0.94 | -1.04 | 0.63 | 1.52 | 0.00 |
| discoder_varispeed_env | 4.74 | 4.67 | 4.36 | 2.90 | 3.11 | 10.00 | 0.94 | -0.14 | 1.39 | 0.96 | 0.00 |
| bigvgan_hybrid | 4.69 | 4.45 | 3.86 | 1.99 | 1.96 | 7.50 | 0.93 | -0.17 | 0.88 | 0.91 | 0.00 |
| discoder_hybrid | 4.70 | 4.46 | 4.01 | 1.90 | 2.97 | 0.00 | 0.93 | -0.50 | 0.63 | 1.99 | 0.00 |

### Runtime (seconds per second of audio, median)

- librosa_pv: 0.0091, max peak 0.954
- bigvgan_mel: 0.1424, max peak 1.469
- bigvgan_mel_lin: 0.1413, max peak 1.180
- bigvgan_mel_lin_tonal: 0.1411, max peak 1.325
- gt_bigvgan: 0.1402, max peak 1.312
- discoder_mel: 0.0644, max peak 1.222
- gt_discoder: 0.0645, max peak 1.137
- bigvgan_hybrid_pv: 0.1504, max peak 0.968
- discoder_hybrid_pv: 0.1421, max peak 1.097
- rb_r3_formant: 0.0902, max peak 0.999
- bigvgan_varispeed: 0.2835, max peak 1.347
- bigvgan_varispeed_env: 0.2896, max peak 1.203
- discoder_varispeed: 0.1381, max peak 1.397
- discoder_varispeed_env: 0.1403, max peak 1.514
- bigvgan_hybrid: 0.3577, max peak 1.309
- discoder_hybrid: 0.2045, max peak 1.661
