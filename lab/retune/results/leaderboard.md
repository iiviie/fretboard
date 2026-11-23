# Retune leaderboard

Corpus v3: 86 items (A: 22, B: 10, C: 14, D: 40), k = [2, 4]. Generated 2026-11-24 00:38 by `python -m retune_lab.run`. Lower penalty is better; ground truth is the ceiling.

Penalty = mean over items of fixed-scale components (pitch 20 ¢, per-note pitch 20 ¢, log-mel 3 dB, envelope 3 dB, onset 10 ms + misses, 1 − onset corr per 0.2, pre-echo 6 dB, loudness 2 LU, each capped at 10; +10 for an output of the wrong length). \* round-trip (−k then +k vs the input, no-GT items) is reported, never ranked: identity round-trips perfectly.

## k = 2: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | ViSQOL | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | -0 | -0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 4.73 | 0.000 | ok | 32 |
| 2 | `signalsmith_hybrid` | candidate | 4.28 | +1 | +1 | 5 | 4.44 | 5.30 | 4.72 | 0.938 | 1.2 | -0.6 | -0.0 | 3.67 | 0.087 | ok | 32 |
| 3 | `rb_r3_hybrid_tx` | candidate | 4.35 | +0 | -0 | 4 | 4.53 | 5.30 | 4.97 | 0.943 | 0.7 | -0.5 | +0.0 | 3.30 | 0.170 | ok | 32 |
| 4 | `rb_r3_hybrid` | candidate | 4.36 | +0 | -0 | 4 | 4.53 | 5.31 | 4.98 | 0.943 | 1.0 | -0.5 | +0.0 | 3.28 | 0.172 | ok | 32 |
| 5 | `cqt_shift_env` | candidate | 4.73 | +0 | +0 | 5 | 4.53 | 5.41 | 4.91 | 0.932 | 1.5 | +2.3 | -0.2 | 3.35 | 0.514 | ok | 32 |
| 6 | `rb_r3_formant` | candidate | 4.75 | +1 | -0 | 5 | 4.55 | 5.34 | 4.91 | 0.938 | 1.0 | +2.0 | +0.2 | 3.29 | 0.270 | ok | 32 |
| 7 | `pghi_env` | candidate | 4.84 | +0 | -0 | 5 | 4.46 | 5.33 | 5.05 | 0.937 | 1.5 | +2.0 | -0.2 | 3.37 | 0.199 | ok | 32 |
| 8 | `cqt_shift` | candidate | 5.52 | +0 | +0 | 5 | 5.02 | 5.67 | 5.91 | 0.920 | 1.1 | +4.3 | -0.2 | 3.33 | 0.436 | ok | 32 |
| 9 | `pghi` | candidate | 5.64 | +0 | -0 | 5 | 4.93 | 5.57 | 6.06 | 0.921 | 1.6 | +3.8 | -0.2 | 3.35 | 0.070 | ok | 32 |
| 10 | `rb_r3_formant75_level` | candidate | 5.67 | +0 | -0 | 4 | 4.53 | 5.31 | 4.95 | 0.936 | 1.2 | +8.8 | +0.0 | 3.30 | 0.124 | ok | 32 |
| 11 | `rb_r3_formant75` | candidate | 5.71 | +0 | -0 | 4 | 4.53 | 5.31 | 4.97 | 0.936 | 1.2 | +8.8 | +0.1 | 3.29 | 0.117 | ok | 32 |
| 12 | `rb_r3_formant50` | candidate | 5.80 | +0 | -0 | 4 | 4.60 | 5.35 | 5.19 | 0.935 | 1.1 | +8.9 | -0.1 | 3.27 | 0.122 | ok | 32 |
| 13 | `rb_r3_formant_level` | candidate | 5.84 | +1 | -0 | 5 | 4.56 | 5.34 | 4.91 | 0.937 | 1.0 | +9.2 | +0.0 | 3.30 | 0.135 | ok | 32 |
| 14 | `pv_phaselock` | candidate | 5.91 | +0 | +0 | 5 | 4.91 | 5.56 | 6.10 | 0.910 | 1.9 | +4.9 | -0.2 | 3.35 | 0.071 | ok | 32 |
| 15 | `rb_r3_formant25` | candidate | 6.03 | +0 | -0 | 4 | 4.76 | 5.45 | 5.54 | 0.935 | 0.9 | +9.0 | -0.1 | 3.25 | 0.126 | ok | 32 |
| 16 | `rb_r3` | candidate | 6.30 | +0 | -0 | 5 | 5.01 | 5.62 | 6.00 | 0.934 | 0.9 | +9.1 | -0.2 | 3.22 | 0.225 | ok | 32 |
| 17 | `signalsmith` | candidate | 6.59 | +1 | +1 | 5 | 4.95 | 5.58 | 5.43 | 0.897 | 2.8 | +11.4 | -0.2 | 3.44 | 0.046 | ok | 32 |
| 18 | `signalsmith_formant` | candidate | 6.63 | +1 | +1 | 5 | 4.53 | 5.38 | 4.63 | 0.887 | 3.8 | +12.6 | -1.0 | 3.67 | 0.036 | ok | 32 |
| 19 | `rb_r3_pedalboard` | candidate | 6.80 | +0 | -0 | 5 | 5.06 | 5.66 | 6.09 | 0.867 | 2.1 | +9.2 | -0.2 | 3.35 | 0.120 | ok | 32 |
| 20 | `rb_r3_short` | candidate | 7.00 | +0 | -0 | 5 | 5.06 | 5.68 | 6.16 | 0.884 | 2.2 | +12.8 | -0.3 | 3.18 | 0.073 | ok | 32 |
| 21 | `hpss_hybrid` | candidate | 8.08 | +0 | +0 | 5 | 5.83 | 6.20 | 7.89 | 0.865 | 4.6 | +7.6 | -0.8 | 3.16 | 0.221 | ok | 32 |
| 22 | `rb_r2` | candidate | 8.54 | +0 | -0 | 5 | 5.40 | 5.83 | 6.41 | 0.858 | 6.3 | +14.2 | -1.0 | 3.19 | 0.094 | ok | 32 |
| 23 | `librosa_pv` | candidate | 12.26 | +0 | -0 | 5 | 6.62 | 6.63 | 7.94 | 0.666 | 13.4 | +12.5 | -3.1 | 3.16 | 0.020 | ok | 32 |
| 24 | `wrong_less` | control | 19.98 | +100 | +100 | 101 | 7.65 | 7.85 | 7.22 | 0.682 | 12.6 | +20.6 | -2.8 | 3.48 | 0.010 | ok | 32 |
| 25 | `identity` | control | 20.13 | +200 | +200 | 200 | 7.12 | 6.80 | 5.16 | 0.951 | 0.7 | +0.1 | +0.0 | 3.92 | 0.000 | ok | 32 |
| 26 | `wrong_more` | control | 21.12 | -100 | -100 | 101 | 8.53 | 8.45 | 8.90 | 0.668 | 13.8 | +20.8 | -3.1 | 2.95 | 0.012 | ok | 32 |
| 27 | `resample` | control | 41.58 | +14 | +13 | 131 | 10.98 | 9.59 | 22.34 | 0.010 | 36.5 | +30.8 | +0.0 | 3.34 | 0.007 | **wrong** | 32 |

## k = 2: real recordings without ground truth (C and its laptop-mic copies)

| # | method | kind | penalty ↓ | shift err ¢ | note ¢ | onset corr | onset ms | pre-echo dB | LUFS Δ | round-trip dB* | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `pghi` | candidate | 0.29 | +0 | 0 | 0.997 | 0.0 | -0.4 | -0.2 | 0.80 | 0.061 | ok | 8 |
| 2 | `rb_r3_hybrid` | candidate | 0.30 | +0 | 0 | 0.989 | 0.0 | -0.2 | -0.0 | 1.33 | 0.150 | ok | 11 |
| 3 | `signalsmith` | candidate | 0.32 | +1 | 0 | 0.991 | 0.0 | +0.3 | -0.2 | 0.92 | 0.043 | ok | 11 |
| 4 | `rb_r3_formant75_level` | candidate | 0.34 | +0 | 0 | 0.990 | 0.0 | +0.2 | -0.0 | 1.26 | 0.112 | ok | 11 |
| 5 | `cqt_shift` | candidate | 0.35 | +0 | 0 | 0.994 | 0.0 | -0.1 | -0.2 | 0.74 | 0.578 | ok | 8 |
| 6 | `rb_r3` | candidate | 0.35 | +0 | 0 | 0.992 | 0.0 | -0.4 | -0.2 | 0.99 | 0.213 | ok | 11 |
| 7 | `pv_phaselock` | candidate | 0.36 | +0 | 0 | 0.995 | 0.0 | +0.1 | -0.2 | 0.66 | 0.039 | ok | 8 |
| 8 | `rb_r3_formant25` | candidate | 0.37 | +0 | 0 | 0.992 | 0.0 | -0.1 | -0.2 | 1.17 | 0.104 | ok | 11 |
| 9 | `pghi_env` | candidate | 0.37 | +0 | 0 | 0.997 | 0.0 | +0.2 | -0.3 | 0.99 | 0.207 | ok | 8 |
| 10 | `rb_r3_short` | candidate | 0.37 | +0 | 0 | 0.986 | 0.0 | -0.1 | -0.3 | 1.06 | 0.079 | ok | 11 |
| 11 | `rb_r3_formant50` | candidate | 0.38 | +0 | 0 | 0.991 | 0.0 | +0.1 | -0.2 | 1.32 | 0.112 | ok | 11 |
| 12 | `rb_r3_hybrid_tx` | candidate | 0.38 | +0 | 0 | 0.988 | 0.0 | -0.4 | -0.0 | 1.34 | 0.157 | ok | 11 |
| 13 | `rb_r3_formant_level` | candidate | 0.42 | +0 | 0 | 0.990 | 0.0 | +0.4 | -0.0 | 1.28 | 0.107 | ok | 11 |
| 14 | `rb_r3_formant75` | candidate | 0.46 | +0 | 0 | 0.990 | 0.0 | +0.2 | -0.1 | 1.34 | 0.106 | ok | 11 |
| 15 | `cqt_shift_env` | candidate | 0.47 | +0 | 0 | 0.994 | 0.0 | +0.7 | -0.3 | 1.01 | 0.772 | ok | 8 |
| 16 | `rb_r3_formant` | candidate | 0.56 | +0 | 0 | 0.990 | 0.0 | +0.4 | -0.1 | 1.36 | 0.236 | ok | 11 |
| 17 | `signalsmith_hybrid` | candidate | 0.57 | +1 | 2 | 0.987 | 0.3 | +1.3 | -0.1 | 2.35 | 0.075 | ok | 11 |
| 18 | `hpss_hybrid` | candidate | 0.80 | +0 | 0 | 0.977 | 0.0 | +0.6 | -0.4 | 3.38 | 0.224 | ok | 8 |
| 19 | `signalsmith_formant` | candidate | 1.13 | +1 | 2 | 0.987 | 0.0 | +2.7 | -1.0 | 2.69 | 0.024 | ok | 11 |
| 20 | `rb_r3_pedalboard` | candidate | 1.41 | +0 | 0 | 0.896 | 5.3 | -1.5 | -0.2 | 1.38 | 0.106 | ok | 11 |
| 21 | `rb_r2` | candidate | 2.61 | -0 | 0 | 0.932 | 4.7 | +2.4 | -1.0 | 2.60 | 0.090 | ok | 11 |
| 22 | `librosa_pv` | candidate | 5.26 | +0 | 0 | 0.799 | 10.8 | +5.2 | -3.4 | 6.53 | 0.014 | ok | 11 |
| 23 | `wrong_less` | control | 10.07 | +100 | 100 | 0.821 | 10.0 | +4.2 | -2.7 | 6.39 | 0.012 | ok | 14 |
| 24 | `wrong_more` | control | 10.71 | -100 | 100 | 0.795 | 11.2 | +4.5 | -3.3 | 6.70 | 0.014 | ok | 14 |
| 25 | `identity` | control | 11.43 | +200 | 200 | 1.000 | 0.0 | +0.0 | +0.0 | 0.00 | 0.000 | ok | 14 |
| 26 | `resample` | control | 25.72 | +1 | 14 | 0.016 | 28.4 | +11.5 | -0.1 | 3.01 | 0.011 | **wrong** | 14 |

## k = 4: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | ViSQOL | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | -0 | -0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 4.73 | 0.000 | ok | 32 |
| 2 | `signalsmith_hybrid` | candidate | 4.87 | +1 | +1 | 6 | 4.88 | 5.79 | 5.28 | 0.916 | 1.5 | -1.6 | +0.1 | 3.27 | 0.080 | ok | 32 |
| 3 | `rb_r3_hybrid_tx` | candidate | 5.18 | +0 | +0 | 5 | 5.23 | 5.95 | 5.95 | 0.922 | 1.5 | -1.2 | +0.1 | 2.84 | 0.157 | ok | 32 |
| 4 | `rb_r3_hybrid` | candidate | 5.20 | +0 | +0 | 5 | 5.24 | 5.98 | 6.00 | 0.924 | 1.3 | -1.2 | +0.1 | 2.79 | 0.176 | ok | 32 |
| 5 | `cqt_shift_env` | candidate | 5.54 | +0 | +0 | 6 | 5.17 | 6.04 | 5.91 | 0.911 | 1.6 | +0.9 | -0.4 | 2.97 | 0.559 | ok | 32 |
| 6 | `rb_r3_formant` | candidate | 5.59 | +0 | -0 | 6 | 5.09 | 5.89 | 5.60 | 0.915 | 1.8 | +1.2 | +0.7 | 2.83 | 0.297 | ok | 32 |
| 7 | `pghi_env` | candidate | 5.65 | -0 | -0 | 5 | 5.11 | 5.97 | 6.12 | 0.908 | 1.8 | +1.0 | -0.4 | 2.97 | 0.216 | ok | 32 |
| 8 | `rb_r3_formant75_level` | candidate | 6.49 | +0 | -0 | 5 | 5.24 | 5.98 | 5.94 | 0.914 | 1.4 | +7.8 | +0.1 | 2.81 | 0.127 | ok | 32 |
| 9 | `rb_r3_formant_level` | candidate | 6.54 | +0 | -0 | 6 | 5.12 | 5.91 | 5.67 | 0.915 | 1.8 | +8.2 | +0.1 | 2.84 | 0.146 | ok | 32 |
| 10 | `rb_r3_formant75` | candidate | 6.58 | +0 | -0 | 5 | 5.21 | 5.95 | 5.90 | 0.915 | 1.4 | +7.8 | +0.4 | 2.80 | 0.116 | ok | 32 |
| 11 | `rb_r3_formant50` | candidate | 6.86 | +0 | +0 | 4 | 5.49 | 6.12 | 6.56 | 0.913 | 1.5 | +7.8 | +0.1 | 2.78 | 0.120 | ok | 32 |
| 12 | `cqt_shift` | candidate | 7.11 | +0 | +0 | 5 | 6.41 | 6.77 | 8.55 | 0.895 | 1.6 | +2.4 | -0.2 | 2.87 | 0.457 | ok | 32 |
| 13 | `rb_r3_formant25` | candidate | 7.23 | +0 | +0 | 4 | 5.89 | 6.38 | 7.50 | 0.911 | 1.5 | +7.8 | -0.1 | 2.76 | 0.123 | ok | 32 |
| 14 | `pghi` | candidate | 7.30 | -0 | -0 | 5 | 6.32 | 6.67 | 8.61 | 0.884 | 2.6 | +2.8 | -0.3 | 2.90 | 0.064 | ok | 32 |
| 15 | `signalsmith_formant` | candidate | 7.51 | +1 | +1 | 6 | 4.98 | 5.87 | 5.15 | 0.829 | 6.7 | +11.9 | -0.8 | 3.27 | 0.038 | ok | 32 |
| 16 | `pv_phaselock` | candidate | 7.64 | +0 | +0 | 5 | 6.33 | 6.67 | 8.80 | 0.875 | 3.6 | +3.6 | -0.3 | 2.90 | 0.067 | ok | 32 |
| 17 | `rb_r3` | candidate | 7.77 | +0 | +0 | 5 | 6.45 | 6.76 | 8.66 | 0.907 | 1.5 | +7.7 | -0.2 | 2.74 | 0.259 | ok | 32 |
| 18 | `rb_r3_pedalboard` | candidate | 8.44 | +0 | +0 | 6 | 6.47 | 6.78 | 8.78 | 0.876 | 3.6 | +10.2 | -0.2 | 2.90 | 0.126 | ok | 32 |
| 19 | `signalsmith` | candidate | 8.52 | +1 | +1 | 7 | 6.38 | 6.69 | 7.91 | 0.841 | 5.6 | +11.4 | -0.3 | 3.00 | 0.039 | ok | 32 |
| 20 | `rb_r3_short` | candidate | 8.65 | -0 | -0 | 5 | 6.51 | 6.82 | 8.79 | 0.855 | 4.5 | +11.3 | -0.3 | 2.72 | 0.087 | ok | 32 |
| 21 | `hpss_hybrid` | candidate | 9.33 | +0 | +0 | 5 | 7.34 | 7.32 | 10.47 | 0.848 | 6.1 | +5.5 | -0.8 | 2.81 | 0.211 | ok | 32 |
| 22 | `rb_r2` | candidate | 10.87 | -0 | -0 | 5 | 6.94 | 7.05 | 9.14 | 0.772 | 9.7 | +14.1 | -1.4 | 2.71 | 0.097 | ok | 32 |
| 23 | `librosa_pv` | candidate | 14.17 | +0 | +0 | 4 | 8.11 | 7.79 | 10.55 | 0.608 | 14.5 | +10.8 | -3.5 | 2.77 | 0.021 | ok | 32 |
| 24 | `identity` | control | 20.38 | +400 | +400 | 398 | 6.63 | 6.68 | 6.13 | 0.935 | 0.7 | -0.8 | +0.1 | 3.93 | 0.000 | ok | 32 |
| 25 | `wrong_less` | control | 20.88 | +100 | +100 | 98 | 8.45 | 8.40 | 9.40 | 0.662 | 13.5 | +18.4 | -3.0 | 2.96 | 0.012 | ok | 32 |
| 26 | `wrong_more` | control | 22.58 | -100 | -100 | 103 | 9.45 | 9.04 | 11.59 | 0.628 | 14.0 | +18.5 | -3.4 | 2.52 | 0.011 | ok | 32 |
| 27 | `resample` | control | 49.89 | -39 | -30 | 231 | 13.01 | 10.99 | 26.96 | 0.011 | 23.2 | +27.2 | +0.1 | 2.86 | 0.008 | **wrong** | 32 |

## k = 4: real recordings without ground truth (C and its laptop-mic copies)

| # | method | kind | penalty ↓ | shift err ¢ | note ¢ | onset corr | onset ms | pre-echo dB | LUFS Δ | round-trip dB* | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `pghi` | candidate | 0.26 | +0 | 0 | 0.995 | 0.0 | -0.5 | -0.3 | 1.09 | 0.058 | ok | 8 |
| 2 | `rb_r3_formant_level` | candidate | 0.37 | +0 | 0 | 0.985 | 0.0 | +1.0 | -0.0 | 1.74 | 0.113 | ok | 11 |
| 3 | `rb_r3_formant25` | candidate | 0.42 | +0 | 0 | 0.988 | 0.0 | +0.4 | -0.3 | 1.69 | 0.105 | ok | 11 |
| 4 | `rb_r3` | candidate | 0.43 | +0 | 0 | 0.989 | 0.0 | -0.2 | -0.4 | 1.22 | 0.167 | ok | 11 |
| 5 | `pv_phaselock` | candidate | 0.50 | +0 | 0 | 0.991 | 0.0 | +0.4 | -0.3 | 1.01 | 0.039 | ok | 8 |
| 6 | `rb_r3_formant75_level` | candidate | 0.51 | +0 | 0 | 0.987 | 0.0 | +1.1 | -0.0 | 1.78 | 0.125 | ok | 11 |
| 7 | `rb_r3_short` | candidate | 0.53 | +0 | 0 | 0.981 | 0.0 | -0.3 | -0.4 | 1.41 | 0.073 | ok | 11 |
| 8 | `rb_r3_hybrid_tx` | candidate | 0.53 | +0 | 0 | 0.980 | 0.5 | +0.3 | -0.0 | 1.86 | 0.151 | ok | 11 |
| 9 | `cqt_shift` | candidate | 0.56 | +0 | 0 | 0.992 | 0.0 | -0.4 | -0.4 | 0.99 | 0.668 | ok | 8 |
| 10 | `rb_r3_hybrid` | candidate | 0.57 | +0 | 0 | 0.984 | 0.0 | +0.8 | -0.0 | 1.86 | 0.145 | ok | 11 |
| 11 | `rb_r3_formant50` | candidate | 0.61 | +0 | 0 | 0.987 | 0.0 | +0.8 | -0.2 | 1.97 | 0.105 | ok | 11 |
| 12 | `pghi_env` | candidate | 0.63 | +0 | 0 | 0.995 | 0.0 | +0.8 | -0.6 | 1.92 | 0.193 | ok | 8 |
| 13 | `rb_r3_formant` | candidate | 0.65 | +0 | 0 | 0.985 | 0.0 | +1.0 | +0.2 | 1.87 | 0.227 | ok | 11 |
| 14 | `rb_r3_formant75` | candidate | 0.69 | +0 | 0 | 0.987 | 0.0 | +1.1 | -0.0 | 1.92 | 0.117 | ok | 11 |
| 15 | `signalsmith_hybrid` | candidate | 0.71 | +1 | 1 | 0.975 | 0.0 | +1.5 | -0.1 | 2.67 | 0.072 | ok | 11 |
| 16 | `signalsmith` | candidate | 0.74 | +1 | 0 | 0.976 | 1.3 | +1.0 | -0.4 | 1.27 | 0.046 | ok | 11 |
| 17 | `cqt_shift_env` | candidate | 0.88 | +0 | 0 | 0.989 | 0.0 | +1.3 | -0.6 | 1.92 | 0.777 | ok | 8 |
| 18 | `hpss_hybrid` | candidate | 0.96 | +0 | 0 | 0.978 | 0.0 | +0.7 | -0.6 | 3.81 | 0.226 | ok | 8 |
| 19 | `signalsmith_formant` | candidate | 1.66 | +1 | 1 | 0.967 | 2.6 | +3.2 | -1.1 | 3.20 | 0.024 | ok | 11 |
| 20 | `rb_r3_pedalboard` | candidate | 1.70 | +0 | 0 | 0.909 | 4.2 | +2.8 | -0.4 | 1.22 | 0.088 | ok | 11 |
| 21 | `rb_r2` | candidate | 3.81 | -0 | 0 | 0.835 | 6.3 | +4.7 | -1.7 | 3.31 | 0.094 | ok | 11 |
| 22 | `librosa_pv` | candidate | 5.38 | +0 | 0 | 0.765 | 11.6 | +6.0 | -3.3 | 6.64 | 0.017 | ok | 11 |
| 23 | `wrong_less` | control | 10.72 | +100 | 100 | 0.795 | 11.2 | +4.5 | -3.3 | 6.70 | 0.021 | ok | 14 |
| 24 | `wrong_more` | control | 11.35 | -100 | 100 | 0.774 | 12.6 | +4.7 | -3.3 | 6.72 | 0.021 | ok | 14 |
| 25 | `identity` | control | 11.43 | +400 | 400 | 1.000 | 0.0 | +0.0 | +0.0 | 0.00 | 0.000 | ok | 14 |
| 26 | `resample` | control | 27.66 | +1 | 300 | 0.006 | 27.4 | +12.7 | -0.2 | 5.70 | 0.009 | **wrong** | 14 |

## k = all: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | ViSQOL | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | -0 | -0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 4.73 | 0.000 | ok | 64 |
| 2 | `signalsmith_hybrid` | candidate | 4.58 | +1 | +1 | 5 | 4.66 | 5.54 | 5.00 | 0.927 | 1.3 | -1.1 | +0.0 | 3.47 | 0.083 | ok | 64 |
| 3 | `rb_r3_hybrid_tx` | candidate | 4.77 | +0 | -0 | 5 | 4.88 | 5.62 | 5.46 | 0.932 | 1.1 | -0.8 | +0.1 | 3.07 | 0.164 | ok | 64 |
| 4 | `rb_r3_hybrid` | candidate | 4.78 | +0 | -0 | 5 | 4.89 | 5.64 | 5.49 | 0.933 | 1.1 | -0.9 | +0.1 | 3.04 | 0.174 | ok | 64 |
| 5 | `cqt_shift_env` | candidate | 5.14 | +0 | +0 | 5 | 4.85 | 5.73 | 5.41 | 0.921 | 1.5 | +1.6 | -0.3 | 3.16 | 0.537 | ok | 64 |
| 6 | `rb_r3_formant` | candidate | 5.17 | +0 | -0 | 6 | 4.82 | 5.61 | 5.26 | 0.927 | 1.4 | +1.6 | +0.4 | 3.06 | 0.283 | ok | 64 |
| 7 | `pghi_env` | candidate | 5.24 | +0 | -0 | 5 | 4.79 | 5.65 | 5.59 | 0.923 | 1.7 | +1.5 | -0.3 | 3.17 | 0.208 | ok | 64 |
| 8 | `rb_r3_formant75_level` | candidate | 6.08 | +0 | -0 | 5 | 4.88 | 5.65 | 5.45 | 0.925 | 1.3 | +8.3 | +0.1 | 3.06 | 0.126 | ok | 64 |
| 9 | `rb_r3_formant75` | candidate | 6.15 | +0 | -0 | 5 | 4.87 | 5.63 | 5.43 | 0.926 | 1.3 | +8.3 | +0.2 | 3.05 | 0.116 | ok | 64 |
| 10 | `rb_r3_formant_level` | candidate | 6.19 | +0 | -0 | 6 | 4.84 | 5.63 | 5.29 | 0.926 | 1.4 | +8.7 | +0.1 | 3.07 | 0.140 | ok | 64 |
| 11 | `cqt_shift` | candidate | 6.31 | +0 | +0 | 5 | 5.72 | 6.22 | 7.23 | 0.907 | 1.4 | +3.3 | -0.2 | 3.10 | 0.446 | ok | 64 |
| 12 | `rb_r3_formant50` | candidate | 6.33 | +0 | -0 | 4 | 5.04 | 5.74 | 5.87 | 0.924 | 1.3 | +8.3 | +0.0 | 3.03 | 0.121 | ok | 64 |
| 13 | `pghi` | candidate | 6.47 | +0 | -0 | 5 | 5.63 | 6.12 | 7.34 | 0.903 | 2.1 | +3.3 | -0.2 | 3.13 | 0.067 | ok | 64 |
| 14 | `rb_r3_formant25` | candidate | 6.63 | +0 | +0 | 4 | 5.32 | 5.92 | 6.52 | 0.923 | 1.2 | +8.4 | -0.1 | 3.00 | 0.124 | ok | 64 |
| 15 | `pv_phaselock` | candidate | 6.77 | +0 | +0 | 5 | 5.62 | 6.12 | 7.45 | 0.892 | 2.8 | +4.2 | -0.2 | 3.12 | 0.069 | ok | 64 |
| 16 | `rb_r3` | candidate | 7.04 | +0 | -0 | 5 | 5.73 | 6.19 | 7.33 | 0.921 | 1.2 | +8.4 | -0.2 | 2.98 | 0.242 | ok | 64 |
| 17 | `signalsmith_formant` | candidate | 7.07 | +1 | +1 | 5 | 4.76 | 5.62 | 4.89 | 0.858 | 5.3 | +12.3 | -0.9 | 3.47 | 0.037 | ok | 64 |
| 18 | `signalsmith` | candidate | 7.55 | +1 | +1 | 6 | 5.67 | 6.14 | 6.67 | 0.869 | 4.2 | +11.4 | -0.3 | 3.22 | 0.042 | ok | 64 |
| 19 | `rb_r3_pedalboard` | candidate | 7.62 | +0 | +0 | 5 | 5.77 | 6.22 | 7.43 | 0.872 | 2.9 | +9.7 | -0.2 | 3.13 | 0.123 | ok | 64 |
| 20 | `rb_r3_short` | candidate | 7.83 | +0 | -0 | 5 | 5.78 | 6.25 | 7.48 | 0.869 | 3.4 | +12.0 | -0.3 | 2.95 | 0.080 | ok | 64 |
| 21 | `hpss_hybrid` | candidate | 8.70 | +0 | +0 | 5 | 6.59 | 6.76 | 9.18 | 0.857 | 5.4 | +6.6 | -0.8 | 2.98 | 0.216 | ok | 64 |
| 22 | `rb_r2` | candidate | 9.70 | -0 | -0 | 5 | 6.17 | 6.44 | 7.78 | 0.815 | 8.0 | +14.2 | -1.2 | 2.95 | 0.095 | ok | 64 |
| 23 | `librosa_pv` | candidate | 13.22 | +0 | +0 | 5 | 7.36 | 7.21 | 9.25 | 0.637 | 14.0 | +11.6 | -3.3 | 2.97 | 0.021 | ok | 64 |
| 24 | `identity` | control | 20.26 | +300 | +300 | 299 | 6.87 | 6.74 | 5.65 | 0.943 | 0.7 | -0.3 | +0.1 | 3.92 | 0.000 | ok | 64 |
| 25 | `wrong_less` | control | 20.43 | +100 | +100 | 99 | 8.05 | 8.12 | 8.31 | 0.672 | 13.1 | +19.5 | -2.9 | 3.22 | 0.011 | ok | 64 |
| 26 | `wrong_more` | control | 21.85 | -100 | -100 | 102 | 8.99 | 8.75 | 10.24 | 0.648 | 13.9 | +19.7 | -3.2 | 2.73 | 0.012 | ok | 64 |
| 27 | `resample` | control | 45.73 | -13 | -8 | 181 | 12.00 | 10.29 | 24.65 | 0.010 | 30.4 | +29.0 | +0.1 | 3.10 | 0.007 | **wrong** | 64 |

## k = all: real recordings without ground truth (C and its laptop-mic copies)

| # | method | kind | penalty ↓ | shift err ¢ | note ¢ | onset corr | onset ms | pre-echo dB | LUFS Δ | round-trip dB* | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `pghi` | candidate | 0.27 | +0 | 0 | 0.996 | 0.0 | -0.4 | -0.3 | 0.95 | 0.059 | ok | 16 |
| 2 | `rb_r3` | candidate | 0.39 | +0 | 0 | 0.990 | 0.0 | -0.3 | -0.3 | 1.10 | 0.190 | ok | 22 |
| 3 | `rb_r3_formant25` | candidate | 0.40 | +0 | 0 | 0.990 | 0.0 | +0.1 | -0.3 | 1.43 | 0.104 | ok | 22 |
| 4 | `rb_r3_formant_level` | candidate | 0.40 | +0 | 0 | 0.987 | 0.0 | +0.7 | -0.0 | 1.51 | 0.110 | ok | 22 |
| 5 | `rb_r3_formant75_level` | candidate | 0.43 | +0 | 0 | 0.988 | 0.0 | +0.6 | -0.0 | 1.52 | 0.119 | ok | 22 |
| 6 | `pv_phaselock` | candidate | 0.43 | +0 | 0 | 0.993 | 0.0 | +0.2 | -0.3 | 0.83 | 0.039 | ok | 16 |
| 7 | `rb_r3_hybrid` | candidate | 0.44 | +0 | 0 | 0.986 | 0.0 | +0.3 | -0.0 | 1.60 | 0.147 | ok | 22 |
| 8 | `rb_r3_short` | candidate | 0.45 | +0 | 0 | 0.983 | 0.0 | -0.2 | -0.3 | 1.23 | 0.076 | ok | 22 |
| 9 | `cqt_shift` | candidate | 0.46 | +0 | 0 | 0.993 | 0.0 | -0.3 | -0.3 | 0.86 | 0.623 | ok | 16 |
| 10 | `rb_r3_hybrid_tx` | candidate | 0.46 | +0 | 0 | 0.984 | 0.3 | -0.0 | -0.0 | 1.60 | 0.154 | ok | 22 |
| 11 | `rb_r3_formant50` | candidate | 0.50 | +0 | 0 | 0.989 | 0.0 | +0.4 | -0.2 | 1.64 | 0.108 | ok | 22 |
| 12 | `pghi_env` | candidate | 0.50 | +0 | 0 | 0.996 | 0.0 | +0.5 | -0.4 | 1.45 | 0.200 | ok | 16 |
| 13 | `signalsmith` | candidate | 0.53 | +1 | 0 | 0.983 | 0.7 | +0.6 | -0.3 | 1.09 | 0.045 | ok | 22 |
| 14 | `rb_r3_formant75` | candidate | 0.58 | +0 | 0 | 0.989 | 0.0 | +0.6 | -0.1 | 1.63 | 0.111 | ok | 22 |
| 15 | `rb_r3_formant` | candidate | 0.60 | +0 | 0 | 0.987 | 0.0 | +0.7 | +0.0 | 1.62 | 0.231 | ok | 22 |
| 16 | `signalsmith_hybrid` | candidate | 0.64 | +1 | 2 | 0.981 | 0.1 | +1.4 | -0.1 | 2.51 | 0.074 | ok | 22 |
| 17 | `cqt_shift_env` | candidate | 0.67 | +0 | 0 | 0.992 | 0.0 | +1.0 | -0.4 | 1.46 | 0.775 | ok | 16 |
| 18 | `hpss_hybrid` | candidate | 0.88 | +0 | 0 | 0.977 | 0.0 | +0.6 | -0.5 | 3.60 | 0.225 | ok | 16 |
| 19 | `signalsmith_formant` | candidate | 1.39 | +1 | 2 | 0.977 | 1.3 | +2.9 | -1.0 | 2.94 | 0.024 | ok | 22 |
| 20 | `rb_r3_pedalboard` | candidate | 1.56 | +0 | 0 | 0.902 | 4.7 | +0.6 | -0.3 | 1.30 | 0.097 | ok | 22 |
| 21 | `rb_r2` | candidate | 3.21 | -0 | 0 | 0.884 | 5.5 | +3.6 | -1.4 | 2.96 | 0.092 | ok | 22 |
| 22 | `librosa_pv` | candidate | 5.32 | +0 | 0 | 0.782 | 11.2 | +5.6 | -3.4 | 6.58 | 0.015 | ok | 22 |
| 23 | `wrong_less` | control | 10.39 | +100 | 100 | 0.808 | 10.6 | +4.4 | -3.0 | 6.55 | 0.016 | ok | 28 |
| 24 | `wrong_more` | control | 11.03 | -100 | 100 | 0.784 | 11.9 | +4.6 | -3.3 | 6.71 | 0.017 | ok | 28 |
| 25 | `identity` | control | 11.43 | +300 | 300 | 1.000 | 0.0 | +0.0 | +0.0 | 0.00 | 0.000 | ok | 28 |
| 26 | `resample` | control | 26.69 | +1 | 157 | 0.011 | 27.9 | +12.1 | -0.2 | 4.36 | 0.010 | **wrong** | 28 |

## Penalty by tier (k = all)

| method | A | B | C | D |
|---|---|---|---|---|
| `ground_truth` | 0.00 | 0.00 | – | 0.00 |
| `signalsmith_hybrid` | 5.41 | 2.93 | 0.56 | 3.77 |
| `rb_r3_hybrid_tx` | 6.06 | 2.88 | 0.41 | 3.68 |
| `rb_r3_hybrid` | 6.17 | 2.89 | 0.34 | 3.65 |
| `rb_r3_formant` | 7.00 | 3.47 | 0.52 | 3.71 |
| `cqt_shift_env` | 7.33 | 2.63 | 0.73 | 3.65 |
| `pghi_env` | 7.47 | 2.76 | 0.50 | 3.69 |
| `rb_r3_formant75_level` | 9.05 | 5.06 | 0.35 | 3.60 |
| `rb_r3_formant_level` | 9.13 | 5.19 | 0.33 | 3.69 |
| `rb_r3_formant75` | 9.16 | 5.16 | 0.44 | 3.67 |
| `rb_r3_formant50` | 9.34 | 5.10 | 0.36 | 3.87 |
| `rb_r3_formant25` | 9.83 | 5.35 | 0.38 | 3.94 |
| `cqt_shift` | 8.88 | 4.48 | 0.60 | 4.16 |
| `pghi` | 8.95 | 5.59 | 0.35 | 4.07 |
| `rb_r3` | 10.21 | 6.03 | 0.47 | 4.19 |
| `pv_phaselock` | 9.41 | 6.18 | 0.54 | 4.18 |
| `signalsmith_formant` | 10.01 | 6.97 | 1.26 | 4.39 |
| `signalsmith` | 10.66 | 7.53 | 0.53 | 4.45 |
| `rb_r3_short` | 11.38 | 7.87 | 0.46 | 4.38 |
| `rb_r3_pedalboard` | 11.01 | 6.63 | 1.59 | 4.78 |
| `hpss_hybrid` | 11.31 | 8.42 | 1.02 | 5.75 |
| `rb_r2` | 12.32 | 9.65 | 3.06 | 7.02 |
| `librosa_pv` | 16.65 | 12.98 | 5.21 | 9.85 |
| `wrong_less` | 25.12 | 19.56 | 9.92 | 16.29 |
| `identity` | 22.71 | 17.89 | 11.00 | 17.95 |
| `wrong_more` | 26.04 | 22.39 | 10.56 | 17.47 |
| `resample` | 52.87 | 47.43 | 25.97 | 37.94 |

## Negative controls

36/36 checks pass.

- PASS: k=2: ground truth beats librosa_pv (GT tiers) (0.00 < 12.26)
- PASS: k=2: librosa_pv beats identity (GT tiers) (12.26 < 20.13)
- PASS: k=2: librosa_pv beats wrong_less (GT tiers) (12.26 < 19.98)
- PASS: k=2: librosa_pv beats wrong_more (GT tiers) (12.26 < 21.12)
- PASS: k=2: librosa_pv beats resample (GT tiers) (12.26 < 41.58)
- PASS: k=2: librosa_pv beats identity (no-GT tier) (5.26 < 11.43)
- PASS: k=2: librosa_pv beats wrong_less (no-GT tier) (5.26 < 10.07)
- PASS: k=2: librosa_pv beats wrong_more (no-GT tier) (5.26 < 10.71)
- PASS: k=2: librosa_pv beats resample (no-GT tier) (5.26 < 25.72)
- PASS: k=2: librosa_pv beats identity (all tiers) (10.47 < 17.48)
- PASS: k=2: librosa_pv beats wrong_less (all tiers) (10.47 < 16.96)
- PASS: k=2: librosa_pv beats wrong_more (all tiers) (10.47 < 17.95)
- PASS: k=2: librosa_pv beats resample (all tiers) (10.47 < 36.75)
- PASS: k=2: wrong_less pitch vs GT reads ≈ +100 (+100 ¢)
- PASS: k=2: wrong_more pitch vs GT reads ≈ -100 (-100 ¢)
- PASS: k=2: identity pitch vs GT reads ≈ +200 (+200 ¢)
- PASS: k=2: resample's wrong length is flagged (length contract broken)
- PASS: k=2: resample's late notes are seen (onset envelope and onsets missed) (corr 0.01 vs 0.70, missed 62% vs 6%)
- PASS: k=4: ground truth beats librosa_pv (GT tiers) (0.00 < 14.17)
- PASS: k=4: librosa_pv beats identity (GT tiers) (14.17 < 20.38)
- PASS: k=4: librosa_pv beats wrong_less (GT tiers) (14.17 < 20.88)
- PASS: k=4: librosa_pv beats wrong_more (GT tiers) (14.17 < 22.58)
- PASS: k=4: librosa_pv beats resample (GT tiers) (14.17 < 49.89)
- PASS: k=4: librosa_pv beats identity (no-GT tier) (5.38 < 11.43)
- PASS: k=4: librosa_pv beats wrong_less (no-GT tier) (5.38 < 10.72)
- PASS: k=4: librosa_pv beats wrong_more (no-GT tier) (5.38 < 11.35)
- PASS: k=4: librosa_pv beats resample (no-GT tier) (5.38 < 27.66)
- PASS: k=4: librosa_pv beats identity (all tiers) (11.92 < 17.66)
- PASS: k=4: librosa_pv beats wrong_less (all tiers) (11.92 < 17.79)
- PASS: k=4: librosa_pv beats wrong_more (all tiers) (11.92 < 19.16)
- PASS: k=4: librosa_pv beats resample (all tiers) (11.92 < 43.12)
- PASS: k=4: wrong_less pitch vs GT reads ≈ +100 (+100 ¢)
- PASS: k=4: wrong_more pitch vs GT reads ≈ -100 (-100 ¢)
- PASS: k=4: identity pitch vs GT reads ≈ +400 (+400 ¢)
- PASS: k=4: resample's wrong length is flagged (length contract broken)
- PASS: k=4: resample's late notes are seen (onset envelope and onsets missed) (corr 0.01 vs 0.65, missed 70% vs 7%)
