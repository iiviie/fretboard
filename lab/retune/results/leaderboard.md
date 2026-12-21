# Retune leaderboard

Corpus v3: 86 items (A: 22, B: 10, C: 14, D: 40), k = [2, 4]. Generated 2026-11-24 01:06 by `python -m retune_lab.run`. Lower penalty is better; ground truth is the ceiling.

Penalty = mean over items of fixed-scale components (pitch 20 ¢, per-note pitch 20 ¢, log-mel 3 dB, envelope 3 dB, onset 10 ms + misses, 1 − onset corr per 0.2, pre-echo 6 dB, loudness 2 LU, each capped at 10; +10 for an output of the wrong length). \* round-trip (−k then +k vs the input, no-GT items) is reported, never ranked: identity round-trips perfectly.

## k = 2: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | ViSQOL | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | +0 | -0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 4.73 | 0.000 | ok | 32 |
| 2 | `signalsmith_hybrid` | candidate | 4.28 | +1 | +1 | 5 | 4.44 | 5.30 | 4.72 | 0.938 | 1.2 | -0.6 | -0.0 | 3.67 | 0.087 | ok | 32 |
| 3 | `rb_r3_hybrid_tx` | candidate | 4.35 | +0 | -0 | 4 | 4.53 | 5.30 | 4.97 | 0.943 | 0.7 | -0.5 | +0.0 | 3.30 | 0.170 | ok | 32 |
| 4 | `rb_r3_hybrid` | candidate | 4.36 | +0 | -0 | 4 | 4.53 | 5.31 | 4.98 | 0.943 | 1.0 | -0.5 | +0.0 | 3.28 | 0.172 | ok | 32 |
| 5 | `discoder_hybrid` | candidate | 4.49 | +0 | -0 | 5 | 4.76 | 5.61 | 5.01 | 0.938 | 0.9 | -0.8 | -0.1 | 3.30 | 0.227 | ok | 32 |
| 6 | `rb_r3_formant75_level` | candidate | 4.53 | +0 | -0 | 4 | 4.53 | 5.31 | 4.95 | 0.936 | 1.2 | +1.6 | +0.0 | 3.30 | 0.124 | ok | 32 |
| 7 | `rb_r3_formant75` | candidate | 4.56 | +0 | -0 | 4 | 4.53 | 5.31 | 4.97 | 0.936 | 1.2 | +1.6 | +0.1 | 3.29 | 0.117 | ok | 32 |
| 8 | `rb_r3_formant50` | candidate | 4.66 | +0 | -0 | 4 | 4.60 | 5.35 | 5.19 | 0.935 | 1.1 | +1.7 | -0.1 | 3.27 | 0.122 | ok | 32 |
| 9 | `rb_r3_formant_level` | candidate | 4.69 | +1 | -0 | 5 | 4.56 | 5.34 | 4.91 | 0.937 | 1.0 | +2.0 | +0.0 | 3.30 | 0.135 | ok | 32 |
| 10 | `bigvgan_hybrid` | candidate | 4.72 | +1 | -0 | 8 | 4.70 | 5.50 | 5.06 | 0.939 | 1.2 | -0.6 | -0.8 | 3.25 | 0.331 | ok | 32 |
| 11 | `cqt_shift_env` | candidate | 4.73 | +0 | +0 | 5 | 4.53 | 5.41 | 4.91 | 0.932 | 1.5 | +2.3 | -0.2 | 3.35 | 0.514 | ok | 32 |
| 12 | `rb_r3_formant` | candidate | 4.75 | +1 | -0 | 5 | 4.55 | 5.34 | 4.91 | 0.938 | 1.0 | +2.0 | +0.2 | 3.29 | 0.270 | ok | 32 |
| 13 | `pghi_env` | candidate | 4.84 | +0 | -0 | 5 | 4.46 | 5.33 | 5.05 | 0.937 | 1.5 | +2.0 | -0.2 | 3.37 | 0.199 | ok | 32 |
| 14 | `rb_r3_formant25` | candidate | 4.87 | +0 | -0 | 4 | 4.76 | 5.45 | 5.54 | 0.935 | 0.9 | +1.9 | -0.1 | 3.25 | 0.126 | ok | 32 |
| 15 | `discoder_mel` | candidate | 4.96 | +2 | +1 | 10 | 4.71 | 5.63 | 5.04 | 0.941 | 1.0 | -0.5 | -0.8 | 3.50 | 0.092 | ok | 32 |
| 16 | `rb_r3` | candidate | 5.14 | +0 | -0 | 5 | 5.01 | 5.62 | 6.00 | 0.934 | 0.9 | +1.9 | -0.2 | 3.22 | 0.225 | ok | 32 |
| 17 | `bigvgan_mel` | candidate | 5.45 | +1 | +1 | 9 | 4.85 | 5.60 | 5.17 | 0.932 | 0.7 | -0.2 | -1.9 | 3.47 | 0.254 | ok | 32 |
| 18 | `cqt_shift` | candidate | 5.52 | +0 | +0 | 5 | 5.02 | 5.67 | 5.91 | 0.920 | 1.1 | +4.3 | -0.2 | 3.33 | 0.436 | ok | 32 |
| 19 | `rb_r3_pedalboard` | candidate | 5.59 | +0 | -0 | 5 | 5.06 | 5.66 | 6.09 | 0.867 | 2.1 | +1.8 | -0.2 | 3.35 | 0.120 | ok | 32 |
| 20 | `pghi` | candidate | 5.64 | +0 | -0 | 5 | 4.93 | 5.57 | 6.06 | 0.921 | 1.6 | +3.8 | -0.2 | 3.35 | 0.070 | ok | 32 |
| 21 | `signalsmith` | candidate | 5.72 | +1 | +1 | 5 | 4.95 | 5.58 | 5.43 | 0.897 | 2.8 | +4.2 | -0.2 | 3.44 | 0.046 | ok | 32 |
| 22 | `signalsmith_formant` | candidate | 5.90 | +1 | +1 | 5 | 4.53 | 5.38 | 4.63 | 0.887 | 3.8 | +5.4 | -1.0 | 3.67 | 0.036 | ok | 32 |
| 23 | `pv_phaselock` | candidate | 5.91 | +0 | +0 | 5 | 4.91 | 5.56 | 6.10 | 0.910 | 1.9 | +4.9 | -0.2 | 3.35 | 0.071 | ok | 32 |
| 24 | `rb_r3_short` | candidate | 6.25 | +0 | -0 | 5 | 5.06 | 5.68 | 6.16 | 0.884 | 2.2 | +5.9 | -0.3 | 3.18 | 0.073 | ok | 32 |
| 25 | `rb_r2` | candidate | 8.08 | +0 | -0 | 5 | 5.40 | 5.83 | 6.41 | 0.858 | 6.3 | +7.1 | -1.0 | 3.19 | 0.094 | ok | 32 |
| 26 | `hpss_hybrid` | candidate | 8.08 | +0 | +0 | 5 | 5.83 | 6.20 | 7.89 | 0.865 | 4.6 | +7.6 | -0.8 | 3.16 | 0.221 | ok | 32 |
| 27 | `librosa_pv` | candidate | 12.26 | +0 | -0 | 5 | 6.62 | 6.63 | 7.94 | 0.666 | 13.4 | +12.5 | -3.1 | 3.16 | 0.020 | ok | 32 |
| 28 | `wrong_less` | control | 19.46 | +100 | +100 | 101 | 7.65 | 7.85 | 7.22 | 0.682 | 12.6 | +12.0 | -2.8 | 3.48 | 0.010 | ok | 32 |
| 29 | `discoder_identity` | control | 19.92 | +200 | +200 | 199 | 7.03 | 7.00 | 4.93 | 0.947 | 1.0 | -0.3 | -0.1 | 3.63 | 0.089 | ok | 32 |
| 30 | `identity` | control | 20.08 | +200 | +200 | 200 | 7.12 | 6.80 | 5.16 | 0.951 | 0.7 | -0.1 | +0.0 | 3.92 | 0.000 | ok | 32 |
| 31 | `bigvgan_identity` | control | 20.16 | +200 | +200 | 199 | 7.18 | 6.98 | 5.05 | 0.947 | 1.0 | -0.0 | -0.7 | 3.83 | 0.195 | ok | 32 |
| 32 | `wrong_more` | control | 20.65 | -100 | -100 | 101 | 8.53 | 8.45 | 8.90 | 0.668 | 13.8 | +12.6 | -3.1 | 2.95 | 0.012 | ok | 32 |
| 33 | `resample` | control | 41.56 | +14 | +13 | 131 | 10.98 | 9.59 | 22.34 | 0.010 | 36.5 | +23.7 | +0.0 | 3.34 | 0.007 | **wrong** | 32 |

## k = 2: real recordings without ground truth (C and its laptop-mic copies)

| # | method | kind | penalty ↓ | shift err ¢ | note ¢ | onset corr | onset ms | pre-echo dB | LUFS Δ | round-trip dB* | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `pghi` | candidate | 0.30 | +0 | 0 | 0.997 | 0.0 | -0.3 | -0.2 | 0.78 | 0.060 | ok | 11 |
| 2 | `rb_r3_hybrid` | candidate | 0.30 | +0 | 0 | 0.989 | 0.0 | -0.2 | -0.0 | 1.33 | 0.150 | ok | 11 |
| 3 | `signalsmith` | candidate | 0.32 | +1 | 0 | 0.991 | 0.0 | +0.3 | -0.2 | 0.92 | 0.043 | ok | 11 |
| 4 | `rb_r3_formant75_level` | candidate | 0.34 | +0 | 0 | 0.990 | 0.0 | +0.2 | -0.0 | 1.26 | 0.112 | ok | 11 |
| 5 | `cqt_shift` | candidate | 0.35 | +0 | 0 | 0.993 | 0.0 | -0.1 | -0.2 | 0.75 | 0.540 | ok | 11 |
| 6 | `pv_phaselock` | candidate | 0.35 | +0 | 0 | 0.995 | 0.0 | +0.0 | -0.2 | 0.64 | 0.038 | ok | 11 |
| 7 | `rb_r3` | candidate | 0.35 | +0 | 0 | 0.992 | 0.0 | -0.4 | -0.2 | 0.99 | 0.213 | ok | 11 |
| 8 | `rb_r3_formant25` | candidate | 0.37 | +0 | 0 | 0.992 | 0.0 | -0.1 | -0.2 | 1.17 | 0.104 | ok | 11 |
| 9 | `rb_r3_short` | candidate | 0.37 | +0 | 0 | 0.986 | 0.0 | -0.1 | -0.3 | 1.06 | 0.079 | ok | 11 |
| 10 | `rb_r3_formant50` | candidate | 0.38 | +0 | 0 | 0.991 | 0.0 | +0.1 | -0.2 | 1.32 | 0.112 | ok | 11 |
| 11 | `rb_r3_hybrid_tx` | candidate | 0.38 | +0 | 0 | 0.988 | 0.0 | -0.4 | -0.0 | 1.34 | 0.157 | ok | 11 |
| 12 | `pghi_env` | candidate | 0.40 | +0 | 0 | 0.996 | 0.0 | +0.1 | -0.2 | 0.92 | 0.209 | ok | 11 |
| 13 | `rb_r3_formant_level` | candidate | 0.42 | +0 | 0 | 0.990 | 0.0 | +0.4 | -0.0 | 1.28 | 0.107 | ok | 11 |
| 14 | `rb_r3_formant75` | candidate | 0.46 | +0 | 0 | 0.990 | 0.0 | +0.2 | -0.1 | 1.34 | 0.106 | ok | 11 |
| 15 | `cqt_shift_env` | candidate | 0.51 | +0 | 0 | 0.993 | 0.0 | +0.4 | -0.2 | 0.94 | 0.734 | ok | 11 |
| 16 | `discoder_hybrid` | candidate | 0.53 | -2 | 5 | 0.985 | 0.0 | -0.7 | +0.0 | 2.40 | 0.232 | ok | 11 |
| 17 | `rb_r3_formant` | candidate | 0.56 | +0 | 0 | 0.990 | 0.0 | +0.4 | -0.1 | 1.36 | 0.236 | ok | 11 |
| 18 | `signalsmith_hybrid` | candidate | 0.57 | +1 | 2 | 0.987 | 0.3 | +1.3 | -0.1 | 2.35 | 0.075 | ok | 11 |
| 19 | `discoder_mel` | candidate | 0.75 | -0 | 1 | 0.992 | 0.0 | -0.7 | -0.7 | 1.94 | 0.101 | ok | 11 |
| 20 | `bigvgan_hybrid` | candidate | 0.86 | -0 | 2 | 0.985 | 0.0 | +0.4 | -0.6 | 2.33 | 0.361 | ok | 11 |
| 21 | `hpss_hybrid` | candidate | 0.94 | +0 | 0 | 0.977 | 0.0 | +0.6 | -0.5 | 3.68 | 0.233 | ok | 11 |
| 22 | `bigvgan_mel` | candidate | 1.02 | +2 | 0 | 0.988 | 0.0 | -0.8 | -1.3 | 1.80 | 0.226 | ok | 11 |
| 23 | `signalsmith_formant` | candidate | 1.13 | +1 | 2 | 0.987 | 0.0 | +2.7 | -1.0 | 2.69 | 0.024 | ok | 11 |
| 24 | `rb_r3_pedalboard` | candidate | 1.41 | +0 | 0 | 0.896 | 5.3 | -1.5 | -0.2 | 1.38 | 0.106 | ok | 11 |
| 25 | `rb_r2` | candidate | 2.61 | -0 | 0 | 0.932 | 4.7 | +2.4 | -1.0 | 2.60 | 0.090 | ok | 11 |
| 26 | `librosa_pv` | candidate | 5.26 | +0 | 0 | 0.799 | 10.8 | +5.2 | -3.4 | 6.53 | 0.014 | ok | 11 |
| 27 | `wrong_less` | control | 10.59 | +100 | 100 | 0.809 | 10.0 | +5.4 | -2.7 | 6.32 | 0.011 | ok | 11 |
| 28 | `wrong_more` | control | 11.08 | -100 | 100 | 0.783 | 11.1 | +5.7 | -3.2 | 6.58 | 0.014 | ok | 11 |
| 29 | `identity` | control | 11.82 | +200 | 200 | 1.000 | 0.0 | +0.0 | +0.0 | 0.00 | 0.000 | ok | 11 |
| 30 | `discoder_identity` | control | 11.85 | +198 | 194 | 0.995 | 0.0 | -0.4 | -0.0 | 1.80 | 0.102 | ok | 11 |
| 31 | `bigvgan_identity` | control | 12.22 | +200 | 200 | 0.994 | 0.0 | -0.2 | -0.5 | 1.63 | 0.226 | ok | 11 |
| 32 | `resample` | control | 26.13 | +1 | 14 | 0.021 | 28.2 | +14.0 | -0.1 | 2.81 | 0.010 | **wrong** | 11 |

## k = 4: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | ViSQOL | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | +0 | -0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 4.73 | 0.000 | ok | 32 |
| 2 | `signalsmith_hybrid` | candidate | 4.87 | +1 | +1 | 6 | 4.88 | 5.79 | 5.28 | 0.916 | 1.5 | -1.6 | +0.1 | 3.27 | 0.080 | ok | 32 |
| 3 | `rb_r3_hybrid_tx` | candidate | 5.18 | +0 | +0 | 5 | 5.23 | 5.95 | 5.95 | 0.922 | 1.5 | -1.2 | +0.1 | 2.84 | 0.157 | ok | 32 |
| 4 | `rb_r3_hybrid` | candidate | 5.20 | +0 | +0 | 5 | 5.24 | 5.98 | 6.00 | 0.924 | 1.3 | -1.2 | +0.1 | 2.79 | 0.176 | ok | 32 |
| 5 | `discoder_hybrid` | candidate | 5.22 | -0 | -1 | 6 | 5.40 | 6.12 | 5.67 | 0.920 | 1.1 | -1.4 | -0.1 | 2.80 | 0.233 | ok | 32 |
| 6 | `rb_r3_formant75_level` | candidate | 5.40 | +0 | -0 | 5 | 5.24 | 5.98 | 5.94 | 0.914 | 1.4 | +0.9 | +0.1 | 2.81 | 0.127 | ok | 32 |
| 7 | `bigvgan_hybrid` | candidate | 5.43 | +1 | +0 | 7 | 5.37 | 6.06 | 5.77 | 0.920 | 1.2 | -1.2 | -0.7 | 2.82 | 0.333 | ok | 32 |
| 8 | `rb_r3_formant_level` | candidate | 5.46 | +0 | -0 | 6 | 5.12 | 5.91 | 5.67 | 0.915 | 1.8 | +1.2 | +0.1 | 2.84 | 0.146 | ok | 32 |
| 9 | `rb_r3_formant75` | candidate | 5.49 | +0 | -0 | 5 | 5.21 | 5.95 | 5.90 | 0.915 | 1.4 | +0.9 | +0.4 | 2.80 | 0.116 | ok | 32 |
| 10 | `cqt_shift_env` | candidate | 5.54 | +0 | +0 | 6 | 5.17 | 6.04 | 5.91 | 0.911 | 1.6 | +0.9 | -0.4 | 2.97 | 0.559 | ok | 32 |
| 11 | `rb_r3_formant` | candidate | 5.59 | +0 | -0 | 6 | 5.09 | 5.89 | 5.60 | 0.915 | 1.8 | +1.2 | +0.7 | 2.83 | 0.297 | ok | 32 |
| 12 | `pghi_env` | candidate | 5.65 | -0 | -0 | 5 | 5.11 | 5.97 | 6.12 | 0.908 | 1.8 | +1.0 | -0.4 | 2.97 | 0.216 | ok | 32 |
| 13 | `rb_r3_formant50` | candidate | 5.78 | +0 | +0 | 4 | 5.49 | 6.12 | 6.56 | 0.913 | 1.5 | +1.0 | +0.1 | 2.78 | 0.120 | ok | 32 |
| 14 | `rb_r3_formant25` | candidate | 6.15 | +0 | +0 | 4 | 5.89 | 6.38 | 7.50 | 0.911 | 1.5 | +0.8 | -0.1 | 2.76 | 0.123 | ok | 32 |
| 15 | `discoder_mel` | candidate | 6.20 | +1 | +1 | 18 | 5.35 | 6.18 | 5.77 | 0.917 | 1.5 | -1.3 | -1.2 | 3.37 | 0.092 | ok | 32 |
| 16 | `rb_r3` | candidate | 6.68 | +0 | +0 | 5 | 6.45 | 6.76 | 8.66 | 0.907 | 1.5 | +0.7 | -0.2 | 2.74 | 0.259 | ok | 32 |
| 17 | `signalsmith_formant` | candidate | 6.88 | +1 | +1 | 6 | 4.98 | 5.87 | 5.15 | 0.829 | 6.7 | +4.8 | -0.8 | 3.27 | 0.038 | ok | 32 |
| 18 | `bigvgan_mel` | candidate | 6.95 | +2 | +1 | 10 | 5.53 | 6.21 | 6.17 | 0.878 | 2.3 | -1.2 | -2.4 | 3.28 | 0.251 | ok | 32 |
| 19 | `cqt_shift` | candidate | 7.11 | +0 | +0 | 5 | 6.41 | 6.77 | 8.55 | 0.895 | 1.6 | +2.4 | -0.2 | 2.87 | 0.457 | ok | 32 |
| 20 | `pghi` | candidate | 7.30 | -0 | -0 | 5 | 6.32 | 6.67 | 8.61 | 0.884 | 2.6 | +2.8 | -0.3 | 2.90 | 0.064 | ok | 32 |
| 21 | `rb_r3_pedalboard` | candidate | 7.61 | +0 | +0 | 6 | 6.47 | 6.78 | 8.78 | 0.876 | 3.6 | +3.0 | -0.2 | 2.90 | 0.126 | ok | 32 |
| 22 | `pv_phaselock` | candidate | 7.64 | +0 | +0 | 5 | 6.33 | 6.67 | 8.80 | 0.875 | 3.6 | +3.6 | -0.3 | 2.90 | 0.067 | ok | 32 |
| 23 | `signalsmith` | candidate | 7.81 | +1 | +1 | 7 | 6.38 | 6.69 | 7.91 | 0.841 | 5.6 | +4.3 | -0.3 | 3.00 | 0.039 | ok | 32 |
| 24 | `rb_r3_short` | candidate | 7.91 | -0 | -0 | 5 | 6.51 | 6.82 | 8.79 | 0.855 | 4.5 | +4.5 | -0.3 | 2.72 | 0.087 | ok | 32 |
| 25 | `hpss_hybrid` | candidate | 9.33 | +0 | +0 | 5 | 7.34 | 7.32 | 10.47 | 0.848 | 6.1 | +5.5 | -0.8 | 2.81 | 0.211 | ok | 32 |
| 26 | `rb_r2` | candidate | 10.49 | -0 | -0 | 5 | 6.94 | 7.05 | 9.14 | 0.772 | 9.7 | +7.0 | -1.4 | 2.71 | 0.097 | ok | 32 |
| 27 | `librosa_pv` | candidate | 14.17 | +0 | +0 | 4 | 8.11 | 7.79 | 10.55 | 0.608 | 14.5 | +10.8 | -3.5 | 2.77 | 0.021 | ok | 32 |
| 28 | `discoder_identity` | control | 20.04 | +400 | +400 | 399 | 6.59 | 6.97 | 5.34 | 0.930 | 0.8 | -1.1 | -0.0 | 3.62 | 0.089 | ok | 32 |
| 29 | `identity` | control | 20.36 | +400 | +400 | 398 | 6.63 | 6.68 | 6.13 | 0.935 | 0.7 | -0.8 | +0.1 | 3.93 | 0.000 | ok | 32 |
| 30 | `bigvgan_identity` | control | 20.46 | +400 | +400 | 398 | 6.72 | 6.95 | 5.74 | 0.930 | 0.8 | -0.7 | -0.7 | 3.79 | 0.188 | ok | 32 |
| 31 | `wrong_less` | control | 20.49 | +100 | +100 | 98 | 8.45 | 8.40 | 9.40 | 0.662 | 13.5 | +10.7 | -3.0 | 2.96 | 0.012 | ok | 32 |
| 32 | `wrong_more` | control | 22.26 | -100 | -100 | 103 | 9.45 | 9.04 | 11.59 | 0.628 | 14.0 | +11.2 | -3.4 | 2.52 | 0.011 | ok | 32 |
| 33 | `resample` | control | 49.88 | -39 | -30 | 231 | 13.01 | 10.99 | 26.96 | 0.011 | 23.2 | +20.2 | +0.1 | 2.86 | 0.008 | **wrong** | 32 |

## k = 4: real recordings without ground truth (C and its laptop-mic copies)

| # | method | kind | penalty ↓ | shift err ¢ | note ¢ | onset corr | onset ms | pre-echo dB | LUFS Δ | round-trip dB* | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `pghi` | candidate | 0.31 | +0 | 0 | 0.994 | 0.0 | -0.4 | -0.4 | 1.06 | 0.056 | ok | 11 |
| 2 | `rb_r3_formant_level` | candidate | 0.37 | +0 | 0 | 0.985 | 0.0 | +1.0 | -0.0 | 1.74 | 0.113 | ok | 11 |
| 3 | `rb_r3_formant25` | candidate | 0.42 | +0 | 0 | 0.988 | 0.0 | +0.4 | -0.3 | 1.69 | 0.105 | ok | 11 |
| 4 | `rb_r3` | candidate | 0.43 | +0 | 0 | 0.989 | 0.0 | -0.2 | -0.4 | 1.22 | 0.167 | ok | 11 |
| 5 | `pv_phaselock` | candidate | 0.47 | +0 | 0 | 0.991 | 0.0 | +0.2 | -0.4 | 0.98 | 0.039 | ok | 11 |
| 6 | `rb_r3_formant75_level` | candidate | 0.51 | +0 | 0 | 0.987 | 0.0 | +1.1 | -0.0 | 1.78 | 0.125 | ok | 11 |
| 7 | `cqt_shift` | candidate | 0.53 | +0 | 0 | 0.991 | 0.0 | -0.4 | -0.4 | 1.00 | 0.590 | ok | 11 |
| 8 | `rb_r3_short` | candidate | 0.53 | +0 | 0 | 0.981 | 0.0 | -0.3 | -0.4 | 1.41 | 0.073 | ok | 11 |
| 9 | `rb_r3_hybrid_tx` | candidate | 0.53 | +0 | 0 | 0.980 | 0.5 | +0.3 | -0.0 | 1.86 | 0.151 | ok | 11 |
| 10 | `rb_r3_hybrid` | candidate | 0.57 | +0 | 0 | 0.984 | 0.0 | +0.8 | -0.0 | 1.86 | 0.145 | ok | 11 |
| 11 | `rb_r3_formant50` | candidate | 0.61 | +0 | 0 | 0.987 | 0.0 | +0.8 | -0.2 | 1.97 | 0.105 | ok | 11 |
| 12 | `pghi_env` | candidate | 0.63 | +0 | 0 | 0.994 | 0.0 | +0.5 | -0.6 | 1.77 | 0.189 | ok | 11 |
| 13 | `discoder_hybrid` | candidate | 0.64 | -2 | 0 | 0.981 | 0.0 | +0.2 | +0.0 | 2.81 | 0.215 | ok | 11 |
| 14 | `rb_r3_formant` | candidate | 0.65 | +0 | 0 | 0.985 | 0.0 | +1.0 | +0.2 | 1.87 | 0.227 | ok | 11 |
| 15 | `rb_r3_formant75` | candidate | 0.69 | +0 | 0 | 0.987 | 0.0 | +1.1 | -0.0 | 1.92 | 0.117 | ok | 11 |
| 16 | `signalsmith_hybrid` | candidate | 0.71 | +1 | 1 | 0.975 | 0.0 | +1.5 | -0.1 | 2.67 | 0.072 | ok | 11 |
| 17 | `signalsmith` | candidate | 0.74 | +1 | 0 | 0.976 | 1.3 | +1.0 | -0.4 | 1.27 | 0.046 | ok | 11 |
| 18 | `bigvgan_hybrid` | candidate | 0.86 | -0 | 4 | 0.979 | 0.0 | +0.9 | -0.6 | 2.73 | 0.367 | ok | 11 |
| 19 | `cqt_shift_env` | candidate | 0.86 | +0 | 0 | 0.989 | 0.0 | +0.8 | -0.6 | 1.77 | 0.730 | ok | 11 |
| 20 | `hpss_hybrid` | candidate | 0.94 | +0 | 0 | 0.976 | 0.0 | +0.6 | -0.7 | 4.15 | 0.226 | ok | 11 |
| 21 | `discoder_mel` | candidate | 0.96 | -1 | 0 | 0.989 | 0.0 | -1.0 | -1.4 | 2.24 | 0.100 | ok | 11 |
| 22 | `bigvgan_mel` | candidate | 1.58 | +1 | 1 | 0.973 | 0.8 | -1.1 | -2.1 | 2.04 | 0.227 | ok | 11 |
| 23 | `signalsmith_formant` | candidate | 1.66 | +1 | 1 | 0.967 | 2.6 | +3.2 | -1.1 | 3.20 | 0.024 | ok | 11 |
| 24 | `rb_r3_pedalboard` | candidate | 1.70 | +0 | 0 | 0.909 | 4.2 | +2.8 | -0.4 | 1.22 | 0.088 | ok | 11 |
| 25 | `rb_r2` | candidate | 3.81 | -0 | 0 | 0.835 | 6.3 | +4.7 | -1.7 | 3.31 | 0.094 | ok | 11 |
| 26 | `librosa_pv` | candidate | 5.38 | +0 | 0 | 0.765 | 11.6 | +6.0 | -3.3 | 6.64 | 0.017 | ok | 11 |
| 27 | `wrong_less` | control | 11.09 | +100 | 100 | 0.783 | 11.1 | +5.7 | -3.2 | 6.58 | 0.020 | ok | 11 |
| 28 | `wrong_more` | control | 11.77 | -100 | 100 | 0.761 | 12.9 | +6.0 | -3.2 | 6.62 | 0.019 | ok | 11 |
| 29 | `identity` | control | 11.82 | +400 | 400 | 1.000 | 0.0 | +0.0 | +0.0 | 0.00 | 0.000 | ok | 11 |
| 30 | `discoder_identity` | control | 11.99 | +398 | 394 | 0.995 | 0.0 | -0.4 | -0.0 | 1.80 | 0.103 | ok | 11 |
| 31 | `bigvgan_identity` | control | 12.23 | +400 | 400 | 0.994 | 0.0 | -0.2 | -0.5 | 1.63 | 0.243 | ok | 11 |
| 32 | `resample` | control | 28.50 | +1 | 300 | 0.009 | 28.0 | +15.4 | -0.2 | 5.28 | 0.008 | **wrong** | 11 |

## k = all: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | ViSQOL | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | +0 | -0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 4.73 | 0.000 | ok | 64 |
| 2 | `signalsmith_hybrid` | candidate | 4.58 | +1 | +1 | 5 | 4.66 | 5.54 | 5.00 | 0.927 | 1.3 | -1.1 | +0.0 | 3.47 | 0.083 | ok | 64 |
| 3 | `rb_r3_hybrid_tx` | candidate | 4.77 | +0 | -0 | 5 | 4.88 | 5.62 | 5.46 | 0.932 | 1.1 | -0.8 | +0.1 | 3.07 | 0.164 | ok | 64 |
| 4 | `rb_r3_hybrid` | candidate | 4.78 | +0 | -0 | 5 | 4.89 | 5.64 | 5.49 | 0.933 | 1.1 | -0.9 | +0.1 | 3.04 | 0.174 | ok | 64 |
| 5 | `discoder_hybrid` | candidate | 4.85 | -0 | -1 | 5 | 5.08 | 5.87 | 5.34 | 0.929 | 1.0 | -1.1 | -0.1 | 3.05 | 0.230 | ok | 64 |
| 6 | `rb_r3_formant75_level` | candidate | 4.96 | +0 | -0 | 5 | 4.88 | 5.65 | 5.45 | 0.925 | 1.3 | +1.3 | +0.1 | 3.06 | 0.126 | ok | 64 |
| 7 | `rb_r3_formant75` | candidate | 5.02 | +0 | -0 | 5 | 4.87 | 5.63 | 5.43 | 0.926 | 1.3 | +1.3 | +0.2 | 3.05 | 0.116 | ok | 64 |
| 8 | `rb_r3_formant_level` | candidate | 5.07 | +0 | -0 | 6 | 4.84 | 5.63 | 5.29 | 0.926 | 1.4 | +1.6 | +0.1 | 3.07 | 0.140 | ok | 64 |
| 9 | `bigvgan_hybrid` | candidate | 5.08 | +1 | +0 | 8 | 5.04 | 5.78 | 5.41 | 0.929 | 1.2 | -0.9 | -0.7 | 3.04 | 0.332 | ok | 64 |
| 10 | `cqt_shift_env` | candidate | 5.14 | +0 | +0 | 5 | 4.85 | 5.73 | 5.41 | 0.921 | 1.5 | +1.6 | -0.3 | 3.16 | 0.537 | ok | 64 |
| 11 | `rb_r3_formant` | candidate | 5.17 | +0 | -0 | 6 | 4.82 | 5.61 | 5.26 | 0.927 | 1.4 | +1.6 | +0.4 | 3.06 | 0.283 | ok | 64 |
| 12 | `rb_r3_formant50` | candidate | 5.22 | +0 | -0 | 4 | 5.04 | 5.74 | 5.87 | 0.924 | 1.3 | +1.3 | +0.0 | 3.03 | 0.121 | ok | 64 |
| 13 | `pghi_env` | candidate | 5.24 | +0 | -0 | 5 | 4.79 | 5.65 | 5.59 | 0.923 | 1.7 | +1.5 | -0.3 | 3.17 | 0.208 | ok | 64 |
| 14 | `rb_r3_formant25` | candidate | 5.51 | +0 | +0 | 4 | 5.32 | 5.92 | 6.52 | 0.923 | 1.2 | +1.3 | -0.1 | 3.00 | 0.124 | ok | 64 |
| 15 | `discoder_mel` | candidate | 5.58 | +1 | +1 | 14 | 5.03 | 5.90 | 5.41 | 0.929 | 1.2 | -0.9 | -1.0 | 3.44 | 0.092 | ok | 64 |
| 16 | `rb_r3` | candidate | 5.91 | +0 | -0 | 5 | 5.73 | 6.19 | 7.33 | 0.921 | 1.2 | +1.3 | -0.2 | 2.98 | 0.242 | ok | 64 |
| 17 | `bigvgan_mel` | candidate | 6.20 | +2 | +1 | 9 | 5.19 | 5.90 | 5.67 | 0.905 | 1.5 | -0.7 | -2.1 | 3.38 | 0.252 | ok | 64 |
| 18 | `cqt_shift` | candidate | 6.31 | +0 | +0 | 5 | 5.72 | 6.22 | 7.23 | 0.907 | 1.4 | +3.3 | -0.2 | 3.10 | 0.446 | ok | 64 |
| 19 | `signalsmith_formant` | candidate | 6.39 | +1 | +1 | 5 | 4.76 | 5.62 | 4.89 | 0.858 | 5.3 | +5.1 | -0.9 | 3.47 | 0.037 | ok | 64 |
| 20 | `pghi` | candidate | 6.47 | +0 | -0 | 5 | 5.63 | 6.12 | 7.34 | 0.903 | 2.1 | +3.3 | -0.2 | 3.13 | 0.067 | ok | 64 |
| 21 | `rb_r3_pedalboard` | candidate | 6.60 | +0 | +0 | 5 | 5.77 | 6.22 | 7.43 | 0.872 | 2.9 | +2.4 | -0.2 | 3.13 | 0.123 | ok | 64 |
| 22 | `signalsmith` | candidate | 6.76 | +1 | +1 | 6 | 5.67 | 6.14 | 6.67 | 0.869 | 4.2 | +4.3 | -0.3 | 3.22 | 0.042 | ok | 64 |
| 23 | `pv_phaselock` | candidate | 6.77 | +0 | +0 | 5 | 5.62 | 6.12 | 7.45 | 0.892 | 2.8 | +4.2 | -0.2 | 3.12 | 0.069 | ok | 64 |
| 24 | `rb_r3_short` | candidate | 7.08 | +0 | -0 | 5 | 5.78 | 6.25 | 7.48 | 0.869 | 3.4 | +5.2 | -0.3 | 2.95 | 0.080 | ok | 64 |
| 25 | `hpss_hybrid` | candidate | 8.70 | +0 | +0 | 5 | 6.59 | 6.76 | 9.18 | 0.857 | 5.4 | +6.6 | -0.8 | 2.98 | 0.216 | ok | 64 |
| 26 | `rb_r2` | candidate | 9.28 | -0 | -0 | 5 | 6.17 | 6.44 | 7.78 | 0.815 | 8.0 | +7.1 | -1.2 | 2.95 | 0.095 | ok | 64 |
| 27 | `librosa_pv` | candidate | 13.22 | +0 | +0 | 5 | 7.36 | 7.21 | 9.25 | 0.637 | 14.0 | +11.6 | -3.3 | 2.97 | 0.021 | ok | 64 |
| 28 | `wrong_less` | control | 19.98 | +100 | +100 | 99 | 8.05 | 8.12 | 8.31 | 0.672 | 13.1 | +11.4 | -2.9 | 3.22 | 0.011 | ok | 64 |
| 29 | `discoder_identity` | control | 19.98 | +300 | +300 | 299 | 6.81 | 6.99 | 5.14 | 0.938 | 0.9 | -0.7 | -0.1 | 3.62 | 0.089 | ok | 64 |
| 30 | `identity` | control | 20.22 | +300 | +300 | 299 | 6.87 | 6.74 | 5.65 | 0.943 | 0.7 | -0.5 | +0.1 | 3.92 | 0.000 | ok | 64 |
| 31 | `bigvgan_identity` | control | 20.31 | +300 | +300 | 298 | 6.95 | 6.96 | 5.40 | 0.938 | 0.9 | -0.4 | -0.7 | 3.81 | 0.192 | ok | 64 |
| 32 | `wrong_more` | control | 21.45 | -100 | -100 | 102 | 8.99 | 8.75 | 10.24 | 0.648 | 13.9 | +11.9 | -3.2 | 2.73 | 0.012 | ok | 64 |
| 33 | `resample` | control | 45.72 | -13 | -8 | 181 | 12.00 | 10.29 | 24.65 | 0.010 | 30.4 | +21.9 | +0.1 | 3.10 | 0.007 | **wrong** | 64 |

## k = all: real recordings without ground truth (C and its laptop-mic copies)

| # | method | kind | penalty ↓ | shift err ¢ | note ¢ | onset corr | onset ms | pre-echo dB | LUFS Δ | round-trip dB* | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `pghi` | candidate | 0.30 | +0 | 0 | 0.995 | 0.0 | -0.4 | -0.3 | 0.92 | 0.058 | ok | 22 |
| 2 | `rb_r3` | candidate | 0.39 | +0 | 0 | 0.990 | 0.0 | -0.3 | -0.3 | 1.10 | 0.190 | ok | 22 |
| 3 | `rb_r3_formant25` | candidate | 0.40 | +0 | 0 | 0.990 | 0.0 | +0.1 | -0.3 | 1.43 | 0.104 | ok | 22 |
| 4 | `rb_r3_formant_level` | candidate | 0.40 | +0 | 0 | 0.987 | 0.0 | +0.7 | -0.0 | 1.51 | 0.110 | ok | 22 |
| 5 | `pv_phaselock` | candidate | 0.41 | +0 | 0 | 0.993 | 0.0 | +0.1 | -0.3 | 0.81 | 0.039 | ok | 22 |
| 6 | `rb_r3_formant75_level` | candidate | 0.43 | +0 | 0 | 0.988 | 0.0 | +0.6 | -0.0 | 1.52 | 0.119 | ok | 22 |
| 7 | `rb_r3_hybrid` | candidate | 0.44 | +0 | 0 | 0.986 | 0.0 | +0.3 | -0.0 | 1.60 | 0.147 | ok | 22 |
| 8 | `cqt_shift` | candidate | 0.44 | +0 | 0 | 0.992 | 0.0 | -0.3 | -0.3 | 0.88 | 0.565 | ok | 22 |
| 9 | `rb_r3_short` | candidate | 0.45 | +0 | 0 | 0.983 | 0.0 | -0.2 | -0.3 | 1.23 | 0.076 | ok | 22 |
| 10 | `rb_r3_hybrid_tx` | candidate | 0.46 | +0 | 0 | 0.984 | 0.3 | -0.0 | -0.0 | 1.60 | 0.154 | ok | 22 |
| 11 | `rb_r3_formant50` | candidate | 0.50 | +0 | 0 | 0.989 | 0.0 | +0.4 | -0.2 | 1.64 | 0.108 | ok | 22 |
| 12 | `pghi_env` | candidate | 0.51 | +0 | 0 | 0.995 | 0.0 | +0.3 | -0.4 | 1.35 | 0.199 | ok | 22 |
| 13 | `signalsmith` | candidate | 0.53 | +1 | 0 | 0.983 | 0.7 | +0.6 | -0.3 | 1.09 | 0.045 | ok | 22 |
| 14 | `rb_r3_formant75` | candidate | 0.58 | +0 | 0 | 0.989 | 0.0 | +0.6 | -0.1 | 1.63 | 0.111 | ok | 22 |
| 15 | `discoder_hybrid` | candidate | 0.58 | -2 | 2 | 0.983 | 0.0 | -0.2 | +0.0 | 2.60 | 0.223 | ok | 22 |
| 16 | `rb_r3_formant` | candidate | 0.60 | +0 | 0 | 0.987 | 0.0 | +0.7 | +0.0 | 1.62 | 0.231 | ok | 22 |
| 17 | `signalsmith_hybrid` | candidate | 0.64 | +1 | 2 | 0.981 | 0.1 | +1.4 | -0.1 | 2.51 | 0.074 | ok | 22 |
| 18 | `cqt_shift_env` | candidate | 0.69 | +0 | 0 | 0.991 | 0.0 | +0.6 | -0.4 | 1.36 | 0.732 | ok | 22 |
| 19 | `discoder_mel` | candidate | 0.85 | -1 | 1 | 0.990 | 0.0 | -0.9 | -1.1 | 2.09 | 0.101 | ok | 22 |
| 20 | `bigvgan_hybrid` | candidate | 0.86 | -0 | 3 | 0.982 | 0.0 | +0.7 | -0.6 | 2.53 | 0.364 | ok | 22 |
| 21 | `hpss_hybrid` | candidate | 0.94 | +0 | 0 | 0.977 | 0.0 | +0.6 | -0.6 | 3.91 | 0.229 | ok | 22 |
| 22 | `bigvgan_mel` | candidate | 1.30 | +1 | 1 | 0.980 | 0.4 | -1.0 | -1.7 | 1.92 | 0.227 | ok | 22 |
| 23 | `signalsmith_formant` | candidate | 1.39 | +1 | 2 | 0.977 | 1.3 | +2.9 | -1.0 | 2.94 | 0.024 | ok | 22 |
| 24 | `rb_r3_pedalboard` | candidate | 1.56 | +0 | 0 | 0.902 | 4.7 | +0.6 | -0.3 | 1.30 | 0.097 | ok | 22 |
| 25 | `rb_r2` | candidate | 3.21 | -0 | 0 | 0.884 | 5.5 | +3.6 | -1.4 | 2.96 | 0.092 | ok | 22 |
| 26 | `librosa_pv` | candidate | 5.32 | +0 | 0 | 0.782 | 11.2 | +5.6 | -3.4 | 6.58 | 0.015 | ok | 22 |
| 27 | `wrong_less` | control | 10.84 | +100 | 100 | 0.796 | 10.6 | +5.6 | -3.0 | 6.45 | 0.016 | ok | 22 |
| 28 | `wrong_more` | control | 11.42 | -100 | 100 | 0.772 | 12.0 | +5.9 | -3.2 | 6.60 | 0.016 | ok | 22 |
| 29 | `identity` | control | 11.82 | +300 | 300 | 1.000 | 0.0 | +0.0 | +0.0 | 0.00 | 0.000 | ok | 22 |
| 30 | `discoder_identity` | control | 11.92 | +298 | 294 | 0.995 | 0.0 | -0.4 | -0.0 | 1.80 | 0.103 | ok | 22 |
| 31 | `bigvgan_identity` | control | 12.22 | +300 | 300 | 0.994 | 0.0 | -0.2 | -0.5 | 1.63 | 0.235 | ok | 22 |
| 32 | `resample` | control | 27.31 | +1 | 157 | 0.015 | 28.1 | +14.7 | -0.2 | 4.05 | 0.009 | **wrong** | 22 |

## Penalty by tier (k = all)

| method | A | B | C | D |
|---|---|---|---|---|
| `ground_truth` | 0.00 | 0.00 | – | 0.00 |
| `signalsmith_hybrid` | 5.41 | 2.93 | 0.56 | 3.77 |
| `rb_r3_hybrid_tx` | 6.06 | 2.88 | 0.41 | 3.68 |
| `rb_r3_hybrid` | 6.17 | 2.89 | 0.34 | 3.65 |
| `discoder_hybrid` | 5.96 | 3.48 | 0.53 | 3.76 |
| `rb_r3_formant75_level` | 6.65 | 3.15 | 0.35 | 3.60 |
| `rb_r3_formant_level` | 6.75 | 3.27 | 0.33 | 3.69 |
| `rb_r3_formant75` | 6.77 | 3.25 | 0.44 | 3.67 |
| `cqt_shift_env` | 7.33 | 2.63 | 0.73 | 3.65 |
| `bigvgan_hybrid` | 6.36 | 3.62 | 0.65 | 3.97 |
| `rb_r3_formant` | 7.00 | 3.47 | 0.52 | 3.71 |
| `rb_r3_formant50` | 6.96 | 3.19 | 0.36 | 3.87 |
| `pghi_env` | 7.47 | 2.76 | 0.52 | 3.69 |
| `rb_r3_formant25` | 7.44 | 3.46 | 0.38 | 3.94 |
| `discoder_mel` | 6.90 | 4.38 | 0.76 | 4.24 |
| `rb_r3` | 7.82 | 4.09 | 0.47 | 4.19 |
| `cqt_shift` | 8.88 | 4.48 | 0.51 | 4.16 |
| `pghi` | 8.95 | 5.59 | 0.36 | 4.07 |
| `bigvgan_mel` | 7.78 | 4.78 | 1.17 | 4.74 |
| `signalsmith_formant` | 8.53 | 5.88 | 1.26 | 4.39 |
| `pv_phaselock` | 9.41 | 6.18 | 0.46 | 4.18 |
| `signalsmith` | 8.94 | 6.27 | 0.53 | 4.45 |
| `rb_r3_pedalboard` | 8.80 | 4.95 | 1.59 | 4.78 |
| `rb_r3_short` | 9.80 | 6.57 | 0.46 | 4.38 |
| `hpss_hybrid` | 11.31 | 8.42 | 1.06 | 5.75 |
| `rb_r2` | 11.37 | 9.05 | 3.06 | 7.02 |
| `librosa_pv` | 16.65 | 12.98 | 5.21 | 9.85 |
| `wrong_less` | 24.03 | 19.08 | 10.42 | 16.29 |
| `discoder_identity` | 21.59 | 18.05 | 11.57 | 18.09 |
| `identity` | 22.61 | 17.88 | 11.43 | 17.95 |
| `bigvgan_identity` | 22.46 | 18.33 | 11.89 | 18.11 |
| `wrong_more` | 25.10 | 21.95 | 10.99 | 17.47 |
| `resample` | 52.82 | 47.43 | 26.64 | 37.94 |

## Uncertainty: 95% cluster-bootstrap intervals (k = 2 and 4 pooled)

Resampling unit: a passage, with its k=2 and k=4 items and its laptop-mic copy (they are not independent). The same draws are used for every method, so differences are paired. A method is *tied with the best* when the 95% interval of its paired difference to the best reaches 0; ‡ marks it. Candidates only (no controls); – means not among that column's best eight.

| method | all items (n=86, 23 passages) | with GT (n=64, 16 passages) | no GT (n=22, 7 passages) | A (n=22, 11 passages) | B (n=10, 5 passages) | C (n=14, 7 passages) | D (n=40, 20 passages) |
|---|---|---|---|---|---|---|---|
| `signalsmith_hybrid` | 3.57 [2.78, 4.29] **best** | 4.58 [4.09, 5.00] **best** | – | 5.41 [4.88, 5.91] **best** | 2.93 [2.27, 3.58] ‡ | – | – |
| `rb_r3_hybrid_tx` | 3.66 [2.77, 4.51] ‡ | 4.77 [4.18, 5.33] ‡ | – | 6.06 [5.24, 7.00] | 2.88 [2.17, 3.59] ‡ | 0.41 [0.18, 0.68] ‡ | 3.68 [2.92, 4.40] ‡ |
| `rb_r3_hybrid` | 3.67 [2.77, 4.51] ‡ | 4.78 [4.18, 5.35] ‡ | 0.44 [0.28, 0.57] ‡ | 6.17 [5.34, 7.11] | 2.89 [2.18, 3.60] ‡ | 0.34 [0.13, 0.59] ‡ | 3.65 [2.91, 4.34] ‡ |
| `discoder_hybrid` | 3.76 [2.89, 4.54] | 4.85 [4.33, 5.33] | – | 5.96 [5.32, 6.60] | – | – | – |
| `rb_r3_formant75_level` | 3.80 [2.86, 4.68] ‡ | 4.96 [4.33, 5.56] | 0.43 [0.24, 0.59] ‡ | 6.65 [5.85, 7.49] | 3.15 [2.51, 3.83] ‡ | 0.35 [0.13, 0.61] ‡ | 3.60 [2.86, 4.28] **best** |
| `rb_r3_formant_level` | 3.88 [2.94, 4.74] | 5.07 [4.50, 5.60] | 0.40 [0.22, 0.56] ‡ | 6.75 [5.95, 7.55] | – | 0.33 [0.13, 0.59] **best** | 3.69 [2.93, 4.39] ‡ |
| `rb_r3_formant75` | 3.89 [2.95, 4.75] | 5.02 [4.38, 5.63] | – | 6.77 [5.98, 7.59] | 3.25 [2.54, 4.03] ‡ | 0.44 [0.26, 0.63] ‡ | 3.67 [2.96, 4.32] ‡ |
| `cqt_shift_env` | 4.00 [3.04, 4.92] | – | – | – | 2.63 [2.27, 2.99] **best** | – | 3.65 [2.92, 4.32] ‡ |
| `bigvgan_hybrid` | – | 5.08 [4.48, 5.63] | – | 6.36 [5.66, 7.13] | – | – | – |
| `pghi` | – | – | 0.30 [0.19, 0.43] **best** | – | – | 0.36 [0.22, 0.53] ‡ | – |
| `rb_r3` | – | – | 0.39 [0.23, 0.57] ‡ | – | – | – | – |
| `rb_r3_formant25` | – | – | 0.40 [0.23, 0.56] ‡ | – | – | 0.38 [0.16, 0.62] ‡ | – |
| `pv_phaselock` | – | – | 0.41 [0.29, 0.52] ‡ | – | – | – | – |
| `cqt_shift` | – | – | 0.44 [0.28, 0.59] | – | – | – | – |
| `pghi_env` | – | – | – | – | 2.76 [2.45, 3.06] ‡ | – | 3.69 [2.92, 4.40] ‡ |
| `rb_r3_formant50` | – | – | – | – | 3.19 [2.72, 3.86] ‡ | 0.36 [0.21, 0.53] ‡ | – |
| `rb_r3_formant` | – | – | – | – | – | – | 3.71 [2.99, 4.37] ‡ |

- **all items**: best `signalsmith_hybrid`; statistically tied: `rb_r3_hybrid_tx` (+0.09, Δ CI [-0.09, +0.30]), `rb_r3_hybrid` (+0.10, Δ CI [-0.09, +0.30]), `rb_r3_formant75_level` (+0.23, Δ CI [-0.05, +0.51]); really worse: `discoder_hybrid` (+0.19), `rb_r3_formant_level` (+0.31), `rb_r3_formant75` (+0.32), `cqt_shift_env` (+0.43)
- **with GT**: best `signalsmith_hybrid`; statistically tied: `rb_r3_hybrid_tx` (+0.19, Δ CI [-0.03, +0.43]), `rb_r3_hybrid` (+0.20, Δ CI [-0.01, +0.44]); really worse: `discoder_hybrid` (+0.28), `rb_r3_formant75_level` (+0.38), `rb_r3_formant75` (+0.45), `rb_r3_formant_level` (+0.50), `bigvgan_hybrid` (+0.50)
- **no GT**: best `pghi`; statistically tied: `rb_r3` (+0.09, Δ CI [-0.00, +0.19]), `rb_r3_formant25` (+0.09, Δ CI [-0.02, +0.20]), `rb_r3_formant_level` (+0.10, Δ CI [-0.09, +0.24]), `pv_phaselock` (+0.11, Δ CI [-0.02, +0.22]), `rb_r3_formant75_level` (+0.12, Δ CI [-0.02, +0.25]), `rb_r3_hybrid` (+0.13, Δ CI [-0.00, +0.23]); really worse: `cqt_shift` (+0.14)
- **A**: best `signalsmith_hybrid`; really worse: `discoder_hybrid` (+0.54), `rb_r3_hybrid_tx` (+0.65), `rb_r3_hybrid` (+0.76), `bigvgan_hybrid` (+0.95), `rb_r3_formant75_level` (+1.24), `rb_r3_formant_level` (+1.34), `rb_r3_formant75` (+1.36)
- **B**: best `cqt_shift_env`; statistically tied: `pghi_env` (+0.14, Δ CI [-0.09, +0.39]), `rb_r3_hybrid_tx` (+0.25, Δ CI [-0.34, +1.04]), `rb_r3_hybrid` (+0.26, Δ CI [-0.34, +1.04]), `signalsmith_hybrid` (+0.30, Δ CI [-0.14, +0.88]), `rb_r3_formant75_level` (+0.52, Δ CI [-0.13, +1.24]), `rb_r3_formant50` (+0.56, Δ CI [-0.17, +1.37]), `rb_r3_formant75` (+0.62, Δ CI [-0.08, +1.46])
- **C**: best `rb_r3_formant_level`; statistically tied: `rb_r3_hybrid` (+0.02, Δ CI [-0.04, +0.11]), `rb_r3_formant75_level` (+0.02, Δ CI [-0.02, +0.10]), `rb_r3_formant50` (+0.03, Δ CI [-0.08, +0.13]), `pghi` (+0.04, Δ CI [-0.15, +0.21]), `rb_r3_formant25` (+0.05, Δ CI [-0.04, +0.17]), `rb_r3_hybrid_tx` (+0.08, Δ CI [-0.03, +0.21]), `rb_r3_formant75` (+0.11, Δ CI [-0.00, +0.22])
- **D**: best `rb_r3_formant75_level`; statistically tied: `rb_r3_hybrid` (+0.04, Δ CI [-0.17, +0.29]), `cqt_shift_env` (+0.05, Δ CI [-0.13, +0.26]), `rb_r3_formant75` (+0.06, Δ CI [-0.02, +0.14]), `rb_r3_hybrid_tx` (+0.08, Δ CI [-0.13, +0.34]), `pghi_env` (+0.09, Δ CI [-0.09, +0.31]), `rb_r3_formant_level` (+0.09, Δ CI [-0.11, +0.33]), `rb_r3_formant` (+0.11, Δ CI [-0.15, +0.37])

## Compute (forward shift only; as measured when each output was produced)

| method | kind | total s | items | mean RTF | worst RTF |
|---|---|---|---|---|---|
| `identity` | control | 0.0 | 86 | 0.000 | 0.000 |
| `resample` | control | 4.0 | 86 | 0.008 | 0.047 |
| `wrong_less` | control | 6.6 | 86 | 0.012 | 0.033 |
| `wrong_more` | control | 6.8 | 86 | 0.013 | 0.051 |
| `librosa_pv` | candidate | 9.8 | 86 | 0.019 | 0.196 |
| `signalsmith_formant` | candidate | 17.5 | 86 | 0.034 | 0.122 |
| `signalsmith` | candidate | 22.3 | 86 | 0.043 | 0.147 |
| `pv_phaselock` | candidate | 31.0 | 86 | 0.061 | 0.583 |
| `pghi` | candidate | 33.8 | 86 | 0.065 | 0.264 |
| `rb_r3_short` | candidate | 41.8 | 86 | 0.079 | 0.233 |
| `signalsmith_hybrid` | candidate | 42.3 | 86 | 0.081 | 0.175 |
| `rb_r2` | candidate | 49.1 | 86 | 0.094 | 0.336 |
| `discoder_mel` | candidate | 49.6 | 86 | 0.094 | 0.161 |
| `discoder_identity` | control | 49.8 | 86 | 0.092 | 0.160 |
| `rb_r3_formant75` | candidate | 60.7 | 86 | 0.115 | 0.278 |
| `rb_r3_pedalboard` | candidate | 60.8 | 86 | 0.117 | 0.248 |
| `rb_r3_formant50` | candidate | 62.0 | 86 | 0.118 | 0.251 |
| `rb_r3_formant25` | candidate | 62.8 | 86 | 0.119 | 0.263 |
| `rb_r3_formant75_level` | candidate | 65.4 | 86 | 0.124 | 0.265 |
| `rb_r3_formant_level` | candidate | 69.8 | 86 | 0.133 | 0.354 |
| `rb_r3_hybrid_tx` | candidate | 85.1 | 86 | 0.161 | 0.275 |
| `rb_r3_hybrid` | candidate | 88.6 | 86 | 0.167 | 0.281 |
| `pghi_env` | candidate | 107.2 | 86 | 0.206 | 0.480 |
| `bigvgan_identity` | control | 109.2 | 86 | 0.203 | 0.297 |
| `hpss_hybrid` | candidate | 116.0 | 86 | 0.219 | 0.439 |
| `rb_r3` | candidate | 119.5 | 86 | 0.229 | 0.537 |
| `discoder_hybrid` | candidate | 120.6 | 86 | 0.228 | 0.341 |
| `bigvgan_mel` | candidate | 129.7 | 86 | 0.246 | 0.303 |
| `rb_r3_formant` | candidate | 141.3 | 86 | 0.270 | 0.591 |
| `bigvgan_hybrid` | candidate | 181.5 | 86 | 0.340 | 0.491 |
| `cqt_shift` | candidate | 249.6 | 86 | 0.477 | 1.694 |
| `cqt_shift_env` | candidate | 309.6 | 86 | 0.587 | 1.042 |

## Negative controls

36/36 checks pass.

- PASS: k=2: ground truth beats librosa_pv (GT tiers) (0.00 < 12.26)
- PASS: k=2: librosa_pv beats identity (GT tiers) (12.26 < 20.08)
- PASS: k=2: librosa_pv beats wrong_less (GT tiers) (12.26 < 19.46)
- PASS: k=2: librosa_pv beats wrong_more (GT tiers) (12.26 < 20.65)
- PASS: k=2: librosa_pv beats resample (GT tiers) (12.26 < 41.56)
- PASS: k=2: librosa_pv beats identity (no-GT tier) (5.26 < 11.82)
- PASS: k=2: librosa_pv beats wrong_less (no-GT tier) (5.26 < 10.59)
- PASS: k=2: librosa_pv beats wrong_more (no-GT tier) (5.26 < 11.08)
- PASS: k=2: librosa_pv beats resample (no-GT tier) (5.26 < 26.13)
- PASS: k=2: librosa_pv beats identity (all tiers) (10.47 < 17.96)
- PASS: k=2: librosa_pv beats wrong_less (all tiers) (10.47 < 17.19)
- PASS: k=2: librosa_pv beats wrong_more (all tiers) (10.47 < 18.20)
- PASS: k=2: librosa_pv beats resample (all tiers) (10.47 < 37.61)
- PASS: k=2: wrong_less pitch vs GT reads ≈ +100 (+100 ¢)
- PASS: k=2: wrong_more pitch vs GT reads ≈ -100 (-100 ¢)
- PASS: k=2: identity pitch vs GT reads ≈ +200 (+200 ¢)
- PASS: k=2: resample's wrong length is flagged (length contract broken)
- PASS: k=2: resample's late notes are seen (onset envelope and onsets missed) (corr 0.01 vs 0.70, missed 63% vs 6%)
- PASS: k=4: ground truth beats librosa_pv (GT tiers) (0.00 < 14.17)
- PASS: k=4: librosa_pv beats identity (GT tiers) (14.17 < 20.36)
- PASS: k=4: librosa_pv beats wrong_less (GT tiers) (14.17 < 20.49)
- PASS: k=4: librosa_pv beats wrong_more (GT tiers) (14.17 < 22.26)
- PASS: k=4: librosa_pv beats resample (GT tiers) (14.17 < 49.88)
- PASS: k=4: librosa_pv beats identity (no-GT tier) (5.38 < 11.82)
- PASS: k=4: librosa_pv beats wrong_less (no-GT tier) (5.38 < 11.09)
- PASS: k=4: librosa_pv beats wrong_more (no-GT tier) (5.38 < 11.77)
- PASS: k=4: librosa_pv beats resample (no-GT tier) (5.38 < 28.50)
- PASS: k=4: librosa_pv beats identity (all tiers) (11.92 < 18.18)
- PASS: k=4: librosa_pv beats wrong_less (all tiers) (11.92 < 18.09)
- PASS: k=4: librosa_pv beats wrong_more (all tiers) (11.92 < 19.58)
- PASS: k=4: librosa_pv beats resample (all tiers) (11.92 < 44.41)
- PASS: k=4: wrong_less pitch vs GT reads ≈ +100 (+100 ¢)
- PASS: k=4: wrong_more pitch vs GT reads ≈ -100 (-100 ¢)
- PASS: k=4: identity pitch vs GT reads ≈ +400 (+400 ¢)
- PASS: k=4: resample's wrong length is flagged (length contract broken)
- PASS: k=4: resample's late notes are seen (onset envelope and onsets missed) (corr 0.01 vs 0.65, missed 70% vs 7%)
