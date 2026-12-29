"""
Lay out the ruler's folder: which recordings there are, their truth, open and sealed apart.

    python3 prepare.py guitarset FOLDER          # GuitarSet's comping pieces: audio out of its zip, chords and key from its JAMS
    uv run --python 3.11 --with-requirements ../../scripts/requirements-audio.txt python prepare.py sheets FOLDER   # real songs (sheets: for scoring only)

Real songs: EAR_CACHE is where the app keeps its recordings, parts and sheets (default: .cache of the main checkout).
A sheet's chords come from sheets.ts; how far the recording sounds from it, and when each of its chords
starts, come from the pipeline's own aligner (scripts/probe.py chordscan, scripts/sync.py), run here with
the sheet: that is truth for scoring, never something a listener may see.
"""
import io
import json
import os
import subprocess
import sys
import zipfile

import chords as C
from split import split

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
MAIN = REPO.split('/.claude/worktrees/')[0]
CACHE = os.environ.get('EAR_CACHE', f'{MAIN}/.cache')
SONGS = os.environ.get('EAR_SONGS', f'{MAIN}/data/songs')
GUITARSET = os.path.expanduser('~/datasets/guitarset')


def write(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.part', 'w') as f:
        json.dump(value, f)
    os.replace(path + '.part', path)


def chord(name):
    p = C.parse(name)
    return {'name': 'N'} if p is None else {'name': name, 'root': p[0], 'intervals': p[1], 'bass': p[2]}


def guitarset(folder):
    ann = zipfile.ZipFile(f'{GUITARSET}/annotation.zip')
    mic = zipfile.ZipFile(f'{GUITARSET}/audio_mono-mic.zip')
    files = sorted(n for n in ann.namelist() if n.endswith('_comp.jams'))
    name = lambda f: f[3:-len('_comp.jams')]
    open_, sealed = split('guitarset', sorted({name(f) for f in files}))
    for f in files:
        side = 'sealed' if name(f) in sealed else 'open'
        id_ = f'{name(f)}_{f[:2]}'
        audio = f'{folder}/{side}/guitarset/{id_}.flac'
        j = json.loads(ann.read(f))
        asked, played = [[x for x in a['data']] for a in j['annotations'] if a['namespace'] == 'chord']
        key = next(a for a in j['annotations'] if a['namespace'] == 'key_mode')['data'][0]['value']
        beats = next(a for a in j['annotations'] if a['namespace'] == 'beat_position')['data']
        tonic, minor = C.key_of(key)
        write(f'{folder}/{side}/truth/{id_}.json', {
            'id': id_, 'set': 'guitarset', 'group': name(f), 'duration': j['file_metadata']['duration'], 'key': {'tonic': tonic, 'minor': minor},
            'chords': [{'t': x['time'], 'end': x['time'] + x['duration'], **chord(x['value'])} for x in asked],
            # What this player's notes make of each: for a look at how far the asked-for chord is from the played one.
            'played': [{'t': x['time'], 'end': x['time'] + x['duration'], **chord(x['value'])} for x in played],
            'beats': [round(b['time'], 4) for b in beats],
        })
        if not os.path.exists(audio):
            os.makedirs(os.path.dirname(audio), exist_ok=True)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', '-', '-f', 'flac', audio + '.part'], input=mic.read(f.replace('.jams', '_mic.wav')), check=True)
            os.replace(audio + '.part', audio)
    print(len(files), 'recordings;', len(open_), 'open pieces', len(sealed), 'sealed')


def real_songs():
    """Every song with a recording, its parts and a kept sheet: the catalogue's own first, then the evaluation set's."""
    found = {}
    for base, songs in ((CACHE, SONGS), (f'{CACHE}/eval/cache', f'{CACHE}/eval/songs')):
        if not os.path.isdir(f'{base}/pipeline'):
            continue
        for s in sorted(os.listdir(f'{base}/pipeline')):
            sheet, audio, parts = f'{base}/pipeline/{s}/sheet.json', f'{base}/audio/{s}.m4a', f'{base}/stems/htdemucs_6s/{s}'
            if s in found or not all(map(os.path.exists, (sheet, audio, f'{parts}/harmonic.flac'))):
                continue
            recipe = next((p for p in (f'{SONGS}/{s}.recipe.json', f'{CACHE}/eval/songs/{s}.recipe.json') if os.path.exists(p)), None)
            chords = (json.load(open(recipe)).get('chords') or {}) if recipe else {}
            report = json.load(open(recipe.replace('.recipe.', '.report.'))) if recipe else {}
            ref = ((report.get('stages', {}).get('chords', {}).get('measurements') or {}).get('tempo') or {}).get('reference')
            found[s] = {'sheet': sheet, 'audio': audio, 'parts': parts, 'beatBpm': chords.get('beatBpm'), 'declared': chords.get('soundingShift'), 'refBpm': ref}
    return found


def sheet_goes(m):
    """
    Whether a sheet is this recording's, by the pipeline's own gates (server/pipeline/thresholds.ts), set before any listener was
    scored. One is eased: a song that goes round in equal steps fits its chords spread evenly nearly as well as laid, which says
    nothing against the sheet when no other key comes near.
    """
    return m['margin'] >= 0.03 and (m['overEven'] >= 0.12 or m['margin'] >= 0.15) and m['rankedFirst'] >= 0.4 and m['bassRight'] >= 0.5


def sheets(folder):
    sys.path.insert(0, f'{REPO}/scripts')
    import probe
    found = real_songs()
    open_, sealed = split('real', list(found))
    order = json.loads(subprocess.run(['npx', 'vite-node', '-c', 'scripts/song.config.ts', 'lab/ear-chords/sheets.ts', *(f'{s}={x["sheet"]}' for s, x in found.items())], cwd=REPO, check=True, capture_output=True, text=True).stdout)
    for s, x in found.items():
        side = 'sealed' if s in sealed else 'open'
        path = f'{folder}/{side}/truth/{s}.json'
        if os.path.exists(path):
            continue
        asked = [{'pcs': [(c['root'] + i) % 12 for i in c['intervals']], 'bass': c['bass']} if c['root'] is not None else {'pcs': [], 'bass': None} for c in order[s]['chords']]
        req = {'audio': x['audio'], 'chroma': f'{x["parts"]}/harmonic.flac', 'beatsPerBar': 4, **({'beatBpm': x['beatBpm']} if x['beatBpm'] else {})}
        scan = probe.chordscan({**req, 'chords': asked, 'spotCount': 9999})
        k = scan['bestShift']
        fit, spots = scan['fitByShift'][k], scan['spots'][str(k)]['summary']
        S = probe.sync_module()
        at = S.align_chords({**req, 'kind': 'chords', 'chords': [{'pcs': [(p + k) % 12 for p in c['pcs']], 'bass': None if c['bass'] is None else (c['bass'] + k) % 12} for c in asked]})
        dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', x['audio']], check=True, capture_output=True, text=True).stdout)
        n = max(1, spots['n'])
        measured = {'margin': scan['margin'], 'overEven': round(fit['fit'] - fit['evenlySpread'], 3), 'rankedFirst': round(spots['rank1'] / n, 3), 'bassRight': round(spots['bassMatch'] / n, 3), 'tempo': at['tempo'], 'refBpm': x['refBpm'], 'declaredShift': x['declared'], 'skipped': fit['skipped']}
        goes = sheet_goes(measured)
        inTime = goes and bool(x['refBpm']) and abs(at['tempo'] / x['refBpm'] - 1) <= 0.04
        key = order[s]['key']
        write(path, {'id': s, 'set': 'real', 'group': s, 'duration': dur, 'shift': k, 'sheetGoes': goes, 'timesGood': inTime, 'measured': measured, 'key': key and {'tonic': (key['tonic'] + k) % 12, 'minor': key['minor']}, 'order': order[s]['chords'], 'times': at['changes'], 'beats': at['beats']})
        print(s, side, k, measured, 'goes', goes, 'times', inTime, flush=True)


def index(folder):
    """songs.json, open and sealed apart: where each recording and its parts are. No truth in it."""
    found = real_songs()
    open_, sealed = split('real', list(found))
    for side, names in (('open', open_), ('sealed', sealed)):
        out = {}
        for s in names:
            out[s] = {'set': 'real', 'audio': found[s]['audio'], 'parts': {p: f'{found[s]["parts"]}/{p}.flac' for p in ('vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'harmonic')}}
        for f in sorted(os.listdir(f'{folder}/{side}/guitarset')) if os.path.isdir(f'{folder}/{side}/guitarset') else []:
            out[f[:-5]] = {'set': 'guitarset', 'audio': f'{folder}/{side}/guitarset/{f}', 'parts': {}}
        for s in sorted(os.listdir(f'{folder}/{side}/made')) if os.path.isdir(f'{folder}/{side}/made') else []:
            d = f'{folder}/{side}/made/{s}'
            if not os.path.exists(f'{d}/song.m4a'):
                continue
            out[s] = {'set': 'made', 'audio': f'{d}/song.m4a', 'parts': {p[:-4]: f'{d}/parts/{p}' for p in sorted(os.listdir(f'{d}/parts'))}}
        write(f'{folder}/{side}/songs.json', out)
        print(side, {k: sum(v['set'] == k for v in out.values()) for k in ('real', 'guitarset', 'made')})


if __name__ == '__main__':
    {'guitarset': guitarset, 'sheets': sheets, 'index': index}[sys.argv[1]](sys.argv[2])
