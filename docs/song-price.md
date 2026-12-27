# What splitting a song costs without a Mac

A song's recording is split into vocals, drums, bass, guitar, keys and the rest. On a server that is nearly all of a song's
cost, so this page measures it on Linux x86 processors, setting by setting. The bill of a whole month, with everything else in it, is in
docs/deploy.md ("What a song costs"). Measured on GitHub's runners on 27 December 2026 with `.github/workflows/song-price.yml` and `song-box.yml`.
**Nothing here has run on Cloudflare yet.**

## The answer

**Mega 53 alone, in one pass, with the fast chunks (`htdemucs-rs separate -n mega5 --fast`), full-precision weights, 2 threads on a
4 vCPU / 4 GiB / 8 GB container.** It is what the image in container/songs does unless it is built with `--build-arg SEPARATOR=kimmega`.
The Mac keeps `-n kimmega --fast`.

The two settings worth choosing between, for a whole job (the split and all the rest) of a 4-minute song:

| | Mega 53 alone, `--fast` | kimmega, `--fast` (Kim's model for the vocals, then Mega 53) |
|---|---|---|
| **likely price: Zen 4** | **$0.038** with a core to each thread, **$0.069** with every core shared | **$0.064** to **$0.117** |
| every processor met: Zen 5 to Zen 3 shared | $0.016 to $0.074 | $0.031 to $0.136 |
| time, Zen 4 | 13 to 23 min | 21 to 39 min |
| 1,000 songs a month, $5 plan included | $42 to $73 | $68 to $121 |
| 2,000 | $79 to $142 | $131 to $238 |
| 3,000 | $117 to $211 | $195 to $355 |
| vocals, 26 songs with known parts, full overlap (`research/round5` of htdemucs-rs) | 11.94 dB; better on 5 songs, by up to 3.7 dB | 12.13 dB; better on 21 |
| the other parts, same test | within 0.2 dB of kimmega's for drums, bass and guitar, 0.26 dB below for keys | – |
| weights in the image | 176 MB | 608 MB |

Neither end of a price is the expected one: the low end needs every thread to have a core to itself, and whether a container's neighbours leave it
that isn't known.

**Why the cheaper one.** It costs about 57% as much. What that gives up is a little of the vocals: 0.19 dB on average over those 26 songs (95% interval: 0.46 worse to 0.19 better).
Both are some 2 dB above the Demucs stems that the pipeline's checks were set on, and in every whole job run here the chords and the tab came out the same under both.

**What speaks against it.** Kim's vocals were the better ones on 21 of the 26 songs, so the loss is small but it is usual, and htdemucs-rs' own advice where cost doesn't matter is to keep Kim. `mega5 --fast` as it runs here has not
been scored on known parts, and nobody has listened to it. The page of six CC0 pieces under both that `song-box.yml` leaves (`[listen]` in a commit message) is there for that:
[artifact `two-separators`](https://github.com/iiviie/fretboard/actions/runs/52073239318/artifacts/17963494405), 110 MB, kept until 25 February 2027; unpack it and open `index.html`.
One build argument switches back.

An earlier version of docs/deploy.md turned it down for "losing 9 to 11 dB on the vocals". That number is how far its vocals are from Kim's, not how much worse
they are: two models can be about equally right and differ that much. Only a test with known parts can say which is better.

### The arithmetic

Prices: $0.000020 per vCPU-second used, $0.0000025 per GiB-second and $0.00000007 per GB-second of the size asked for while
it runs ([pricing](https://developers.cloudflare.com/containers/pricing/)): with 4 GiB and 8 GB, `CPU s x $0.00002 + time x $0.00001056`.

```
                                        CPU s                         time s            price
own cores     Mega 53 alone    1,390 split + 82 rest  = 1,472    695 + 65  =   760    $0.0294 + $0.0080 = $0.0375
              kimmega          2,467 x 240/236.4      = 2,505  1,263 x 240/236.4 = 1,282  $0.0501 + $0.0135 = $0.0636
all shared    Mega 53 alone    2,554 split + 148 rest = 2,702  1,277 + 117 = 1,394    $0.0540 + $0.0147 = $0.0688
              kimmega          the same, 1.84 x split = 4,606                2,346    $0.0921 + $0.0248 = $0.1170

month         $5 plan + songs x price - $0.73 included
              included: 22,500 vCPU-s ($0.45) + 90,000 GiB-s ($0.225) + 720,000 GB-s ($0.05)
              1,000 songs, Mega 53 alone: 5 + 37.5 - 0.73 = $41.8  to  5 + 68.8 - 0.73 = $73.1
              2,000 songs:                5 + 75.0 - 0.73 = $79.3  to  5 + 137.6 - 0.73 = $141.9
              3,000 songs:                5 + 112.5 - 0.73 = $116.8  to  5 + 206.4 - 0.73 = $210.7
```

The split is measured on 240 s of music, the rest (reading, lining up, publishing: 62 CPU seconds, and 20 of ffmpeg) on whole jobs; kimmega with its own cores is a
whole job. Shared, the rest is taken to suffer as the split does.

**Whole jobs that check it** (`[cost]` runs, 236 s of music):

| processor, 2 threads | setting | CPU seconds | time | price |
|---|---|---|---|---|
| Granite Rapids (6975P-C), own cores | Mega 53 alone | 796 | 7.1 min | $0.0204 |
| the same machine, next | kimmega | 1,409 | 12.2 min | $0.0359 |
| Zen 4 (9V74), both threads held to one core | Mega 53 alone | 2,376 | 20.3 min | $0.0604 |

Not in these prices: songs made twice, the R2 storage that grows every month, and the object that starts containers. docs/deploy.md has them in one table. The included amounts are shared with whatever
else runs in containers. Uploading a song's files is inside the
included 1 TB (500 GB outside North America and Europe). A song that is split again costs the same again. The 11 songs in data/songs average 269 s, not 240: 12% more.

## How it was measured

- **Separator:** [htdemucs-rs](https://github.com/crosmos-labs/htdemucs-rs) at `71f70c2`. Its weights are converted in the workflow
  from the public MIT checkpoints and checked by sha256.
- **Cost:** CPU seconds (user + system), wall time and peak memory of whole tracks of 60 and 240 s; and the CPU seconds of one
  chunk of each model on ten machines per run. A track's cost is its number of chunks times the cost of a chunk. That sum was
  within 8% of 39 of the 52 whole runs it can be checked on; on one Xeon 8573C it was a quarter too high and on one Zen 5 machine a fifth too low, so machines of the same name differ
  by that much. In the tables, *(sum)* marks a figure that was added up instead of measured.
- **Quality:** six 60-second pieces of real music. Each setting's stems are compared with those of the full recipe
  (`-n kimmega`, full overlap, float32) as 10 log10 (stem² / difference²), which htdemucs-rs' README calls SNR against the default.
  **It says how different a stem is, not how much worse.** Its README measured both for the guitar: 17 to 23 dB of this went
  with a true loss of 0.03 dB, 16 to 21 dB with 0.12 dB.
- **Music:** all released as CC0 by its artist, from archive.org, fetched by the workflow and never kept in git:

  | name here | piece |
  |---|---|
  | sung-guitar, sung-band | Monplaisir, *Vide*: "nous serons tous seuls", "Tout les soirs" (also the 60 and 240 s tracks) |
  | sung-folk, sung-rock | Monplaisir, *Surtout ne pas se perdre (2011-2016)*: "Tu peux partir si tu veux", "Rock Alternatif de haute qualité" |
  | guitar-rock | Monplaisir, *Heat of the Summer*: "Echoing your voice" |
  | guitar-keys | Loyalty Freak Music, *Instrumental R&B Beats to Sing or Rap On*: "The candle" |

  The sound itself hardly changes the cost: a synthesised minute took 5% less than a real one on the same machine.

**Processors met.** All have AVX2.

| processor | AVX-512 | VNNI | AMX |
|---|---|---|---|
| AMD EPYC 7763 (Zen 3) | no | no | no |
| AMD EPYC 9V74 (Zen 4) | yes | yes | no |
| AMD EPYC 9V45 (Zen 5) | yes | yes | no |
| Intel Xeon 8370C (Ice Lake) | yes | yes | no |
| Intel Xeon 8573C (Emerald Rapids) | yes | yes | on some |
| Intel Xeon 6973P-C, 6975P-C (Granite Rapids) | yes | yes | yes |

## What each setting costs

CPU seconds for 240 s of music, one thread with a core to itself *(sum)*:

| setting | Zen 5 | Granite Rapids | Emerald Rapids | Zen 4 | Zen 3 | peak memory |
|---|---|---|---|---|---|---|
| **kimmega whole** (Kim, then Mega 53, full overlap) | 2,146 | 2,961 | 3,502 | 5,037 | 5,609 | 1.26 GB |
| whole, int8 | 2,661 | 3,771 | 4,680 | 4,682 | 4,866 | 0.65 GB (60 s) |
| whole, W4A8 | 3,035 | 4,230 | 5,220 | 5,119 | 5,366 | – |
| whole, Mega on 10 s chunks | 1,865 | 2,507 | 2,983 | 4,350 | 4,745 | – |
| **kimmega --fast** (the Mac's setting) | 1,068 | 1,436 | 1,708 | 2,490 | 2,717 | 1.2 to 1.26 GB |
| --fast, int8 | 1,343 | 1,872 | 2,348 | 2,281 | 2,292 | 0.65 GB |
| --fast, W4A8 | 1,554 | 2,132 | 2,653 | 2,528 | 2,574 | 0.57 GB |
| kimmega, no overlap (10 s chunks for Mega) | 898 | 1,208 | 1,437 | 2,096 | 2,286 | 1.1 GB (60 s) |
| Mega 53 alone, whole | 1,281 | 1,786 | 2,097 | 2,925 | 3,347 | 0.76 GB (60 s) |
| **Mega 53 alone, --fast** | **580** | **781** | **919** | **1,299** | **1,447** | **0.65 GB** |
| alone, --fast, int8 | 748 | 1,071 | 1,339 | 1,238 | 1,256 | 0.47 GB |
| alone, --fast, attention window 200 | 490 | 627 | 852 | 1,125 | 1,283 | – |
| alone, no overlap | 480 | 646 | 760 | 1,075 | 1,197 | 0.66 GB |
| alone, 5 s chunks | 484 | 612 | 825 | 1,169 | 1,221 | 0.55 GB |

For reference only, since the licence of their htdemucs weights is unclear (Granite Rapids, measured): `chain` 358 CPU seconds for 60 s of
music on one thread; `ensemble` 223 for 240 s, which is 0.93 per second of music.

Whole tracks of 240 s, measured, `-n mega5 --fast`:

| processor | 1 thread: CPU s (time) | 2 threads | 4 threads |
|---|---|---|---|
| Zen 5 | 568 (9.5 min) | – | 1,084 (4.7 min) |
| Granite Rapids | 732 (12.2 min) | 743 (6.3 min) | 1,429 (6.1 min) |
| Ice Lake | 979 (16.3 min) | 1,000 (8.4 min) | 1,898 (8.2 min) |
| Zen 4 | 1,397 (23.3 min) | 1,390 (11.6 min) | 2,554 (11.0 min) |
| Zen 3 | 1,449 (24.2 min) | 1,464 (12.3 min) | 2,743 (11.8 min) |

What follows:

- **Threads are free until two of them share a core.** A runner has 4 vCPUs on 2 cores. Two threads cost what one does
  (1.01 times). Four cost 1.8 times the CPU seconds and finish hardly sooner. Two threads forced onto one core: 1.65 times.
  A busy neighbour on the other half of the core does the same to one thread (1.8 times), and that isn't ours to choose: it is
  the gap between the two ends of the price.
- **So give it more vCPUs than threads.** With 4 vCPUs and 2 threads the system can put each on its own core. A vCPU that waits is
  not billed. 1 thread on 2 vCPU / 2 GiB costs the same and takes twice as long; it is the fallback if Cloudflare
  doesn't tell the container which vCPUs share a core. (The `durable_object` way of starting containers states no memory per vCPU; the older `default` way
  wants 3 GiB each, which makes a song about 10% dearer at 2 vCPU / 6 GiB.)
- **Quantised weights don't save money.** int8 takes 29% *more* CPU on Zen 5 and 37 to 46% more on Intel, 5% less on Zen 4 and 13% less on Zen 3. W4A8 is slower than
  int8 everywhere. What they save is half the memory. int8 is worth it only if Cloudflare's machines turn out to be Zen 3, or
  Zen 4 with busy neighbours (15% less there).
- **The processor matters more than any setting:** 2.5 times between Zen 5 and Zen 3.

## What a listener would notice

Difference from the full recipe, dB (higher = closer): the median over the pieces where that stem is louder than −25 dB of the mix, and
the lowest in brackets.

| setting | vocals (5 pieces) | drums (4) | bass (4) | guitar (6) | keys (1) |
|---|---|---|---|---|---|
| whole, int8 | 31.0 (28.2) | 31.1 (25.5) | 35.8 (30.9) | 33.7 (23.5) | 32.3 |
| whole, W4A8 | 26.9 (26.7) | 30.7 (26.7) | 35.7 (30.1) | 32.8 (23.5) | 32.1 |
| whole, Mega on 10 s chunks | the same stem | 17.6 (6.2) | 26.1 (17.8) | 18.2 (9.8) | 17.4 |
| **kimmega --fast** | 17.8 (1.4) | 17.1 (5.1) | 23.6 (15.9) | 14.5 (4.5) | 14.1 |
| --fast, int8 | 17.7 (1.4) | 16.4 (4.8) | 23.4 (15.7) | 14.4 (4.6) | 13.8 |
| --fast, W4A8 | 17.4 (1.4) | 16.3 (4.9) | 23.4 (15.7) | 14.2 (4.3) | 14.0 |
| kimmega, no overlap | 16.1 (7.2) | 16.3 (4.3) | 24.2 (18.3) | 17.1 (6.4) | 16.6 |
| Mega 53 alone, whole | 6.9 (0.0) | 28.9 (21.2) | 33.8 (15.4) | 15.2 (9.4) | 50.3 |
| **Mega 53 alone, --fast** | 7.1 (0.0) | 16.3 (4.8) | 22.9 (14.0) | 13.9 (4.7) | 14.1 |
| alone, --fast, int8 | 7.2 (0.0) | 15.5 (4.5) | 22.5 (13.7) | 13.8 (4.0) | 14.2 |
| alone, --fast, window 200 | 7.2 (0.0) | 14.5 (2.7) | 20.9 (13.1) | 13.1 (5.7) | 12.5 |
| alone, no overlap | 6.8 (0.0) | 15.0 (3.9) | 23.3 (13.7) | 13.7 (7.9) | 16.6 |
| alone, 5 s chunks | 7.0 (0.0) | 12.2 (3.0) | 20.4 (11.6) | 11.5 (5.6) | 10.6 |
| chain (reference) | the same stem | 9.2 (5.9) | 12.5 (−1.0) | 5.1 (3.7) | −0.1 |
| ensemble (reference) | 3.9 (0.4) | 9.1 (5.9) | 12.5 (−1.1) | 4.6 (3.0) | −0.1 |

- **For drums, bass, guitar and keys, one pass is as close as two with the fast chunks** (within 0.8 dB in every median). The shorter chunks make the difference there,
  and kimmega `--fast` has them too.
- **The vocals come from another model,** so 7 dB here says that the two disagree, not which is right. On 26 songs with known parts htdemucs-rs'
  research (`research/round5`) put Mega 53 alone 0.19 dB below Kim's model for vocals (11.94 against 12.13), within 0.2 dB for drums, bass and guitar, and 0.26 dB below for keys.
  Demucs' ensemble was 2 dB below both for vocals and 2.5 dB for guitar.
- **They disagree outright on guitar-rock:** Kim's model puts sound at −14 dB in the vocals, Mega 53 nothing. Kim's model also disagrees with
  itself there (1.4 dB between its two overlaps), which looks like a voice that isn't there. Nobody has listened to it.
- **`--fast` itself** cost 0.04 dB of vocals and 0.09 to 0.16 dB on Mega's stems on MUSDB18 (htdemucs-rs' commit `f0d117c`). `mega5 --fast` as a whole has not been scored on
  songs with known parts.
- The three cheaper steps after that (window 200, no overlap, 5 s chunks) save 7 to 22% more, about half a cent a song, and each moves the drums or the guitar further. Without overlap there
  is also a gap of two samples at every joint. Not worth it.

**What the aligner makes of it: nothing that can decide between the two.** The app's own chord aligner (`scripts/sync.py`) ran on each setting's stems, with chords read from the full recipe's stems
standing in for a sheet; so this measures likeness to the full recipe again, not to the truth. The share of chord changes within half a beat of the full recipe's, and whether the app's gate
(fit − even ≥ 0.12) lets the song through:

| | sung-guitar | sung-rock | guitar-rock | guitar-keys | mean of these | passes the gate | mean with sung-band and sung-folk |
|---|---|---|---|---|---|---|---|
| kimmega --fast | 1.00 | 1.00 | 0.90 | 0.79 | 0.92 | 3 of 4 (guitar-rock 0.106) | 0.95 |
| **Mega 53 alone, --fast** | 1.00 | 1.00 | 0.90 | 0.79 | 0.92 | 3 of 4 (guitar-rock 0.106) | 0.82 |
| the plain recording, no split | 0.71 | 0.85 | 1.00 | 0.74 | 0.82 | 3 of 4 (sung-rock 0.105; guitar-rock 0.128) | 0.67 |

The four are those the full recipe passes with. On sung-band and sung-folk the chords fit too poorly to be placed even with it (0.05 and 0.03), and there the settings part: kimmega's 1.00 and 1.00,
one pass 0.63 and 0.62. That could be chance or Kim's vocals, which the reference has too; two pieces nobody could line up can't say. How rough the test is: int8 weights alone, a change
nobody would hear, move a fit from 0.154 to 0.103, and guitar-keys from 0.79 to 1.00.

**Songs with known chord times**, made up by `container/songs/test/song.py` and taken through the whole job under both (`[score]` runs, one machine a song): fit − even, and the median distance of a chord change
from where it was played.

| song | Mega 53 alone | kimmega | lined up |
|---|---|---|---|
| 76 bpm, no capo | 0.103 | 0.100 | neither: under the gate |
| 92 bpm, capo 3 | 0.227, 31 ms | 0.219, 31 ms | both |
| 118 bpm, capo 1 | 0.104 | 0.101 | neither: under the gate |
| 132 bpm, capo 5 | 0.186, 33 ms | 0.180, 33 ms | both |
| 146 bpm, capo 2 | 0.144, 33 ms | 0.140, 33 ms | both |
| 84 bpm, capo 4 | 0.136, 31 ms | 0.134, 31 ms | both |

Every verdict is the same, tabs included. But plucked strings and voice-like tones made by a program are easy to pull apart: this shows that nothing breaks, not that real songs come out
as well. For that, `mega5 --fast` would have to be scored on the 26 songs of round 5 and go through the pipeline's own evaluation set; both are recordings that can't be used here.

## Could most songs do with less?

**What the split is for** (server/pipeline/build.ts, server/cloud/publish.ts):

| use | what it reads | without a split |
|---|---|---|
| chords on the recording | the mix without vocals and drums | falls back to the plain recording, with a soft warning |
| tab on the recording | the guitar (or vocals for a sung part), then drums and the mix without vocals and drums to check the place | can't be confirmed: the tab stays "unsynced" |
| lyrics check | vocals | skipped, a soft check |
| mixer | vocals, drums, bass, guitar, the rest | a button that queues a split; already there |

**1. Chords on the plain recording first, the split only when someone opens the mixer or lining up fails.**
On the songs of docs/song-pipeline.md ("Harmonic stems") every verdict is the same without a split:

| | fit − even (≥ 0.12) | margin (≥ 0.03) |
|---|---|---|
| four right recordings, plain | 0.147 to 0.246 | 0.036 to 0.112 |
| the same, from stems | 0.211 to 0.362 | 0.056 to 0.168 |
| the one that fails and the wrong recording, plain | 0.038, 0.044 | 0.032, 0.011 |
| the same, from stems | 0.064, 0.092 | 0.041, 0.002 |

So chords alone can go online without a split. It is less exact: in the CC0 pieces above, 82% of the changes landed within half a beat of
the full recipe's instead of 92%. And it doesn't help a song with a tab: the checks that
place a tab need drums and harmony, and 10 of the 11 songs in data/songs have one. Each 10% of songs that never need a split saves about $3.50 to $6.50 per 1,000 songs.
*Unknown:* how many requests are for chords only, and how many listeners open the mixer. Its split would also take 5 to 23 minutes at the
moment someone asks for it. Worth building only once those two numbers are known.

**2. Splitting only guitar and vocals.** Saves nearly nothing. Mega 53's cost is its shared body; an extra stem adds under 1%.
Vocals alone with Kim's model cost 1,192 CPU seconds on Zen 4 *(sum)*, as much as Mega 53's five stems together (1,299). Dropping that model is the saving, and is what is recommended here.

**3. Splitting on the visitor's own graphics chip** (htdemucs-rs `research/webgpu`, a prototype). Measured on one machine: a 254 s song in 379 s on an M1 Pro,
after a 611 MB download, with about 2.5 GB of graphics memory and 1 to 3 GB more. Phones and 8 GB laptops are out. The server would still check the result, estimated there at about 75 CPU seconds a song.
At $0.002 instead of $0.036 to $0.065 that saves at most $34 to $63 per 1,000 songs, if every visitor could and would. *Unknown:* how many can, how
it does on other machines, and whether the check catches a bad upload. Not worth its trouble at this price.

## Not known yet

- **Which processor Cloudflare's containers get.** It isn't documented. Its latest servers are [Zen 5 (EPYC 9965), and before those Zen 4 (EPYC 9684X)](https://blog.cloudflare.com/gen13-launch), both with two vCPUs to a core;
  hence Zen 4 as the likely one. The 9965 is a denser part than the Zen 5 measured here, so the low price may be too low. The 9684X has more cache than the Zen 4 measured here.
- **How busy the neighbours are**, and whether a container can tell which of its vCPUs share a core. One 60 s run at 1, 2 and 4 threads on Cloudflare answers this and
  the previous point: compare it with the table above (a quarter of the 240 s figures, plus a tenth).
- **How `mega5 --fast` sounds.** Nobody has listened, and it has not been scored on known parts.
- **The gates of the pipeline** were set on Demucs' stems, and neither kimmega's nor Mega 53's stems have been through its evaluation set here.
- **What a download costs or whether it works from there.** One song found on the web, from a Cloudflare container, would tell.

## Running it again

`gh workflow run song-price.yml -f what="rates pick"` once the workflow is on the main branch, or a push to `song-price` with `[price: rates pick]` in the commit message.
`rates` is the chunk costs on ten machines, `songs` every setting on whole tracks, `pick` the two settings worth choosing between, `quality` the comparison.
Each is under an hour. The numbers are in the artifact `song-price` and the run's summary. The runs behind this page:
[quality](https://github.com/iiviie/fretboard/actions/runs/52051977516),
[rates and songs](https://github.com/iiviie/fretboard/actions/runs/52046872742),
[rates and pick](https://github.com/iiviie/fretboard/actions/runs/52056446371) (its last measurement ran out of time).
Whole jobs and the made-up songs: [cost and score](https://github.com/iiviie/fretboard/actions/runs/52071705829), from `song-box.yml` (a push to `song-box` with `[cost]` or `[score]` in the commit message). Two of that run's proofs failed for
a fault of the test's own files, put right since. Its jobs also lacked one check (that the parts add up to the recording again), broken by a change of that day and mended after: a few CPU seconds a song, not in the prices measured there.
