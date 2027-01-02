/**
 * The networks a browser hears with: the files scripts/ear/models.py makes, and smaller ones made of them by scripts/ear/browser/smaller.py. None is in this repo;
 * the page fetches them from the folder it is told (docs/song-pipeline.md, "In the browser"), and takes none that isn't the file named here.
 */
import type { NetName } from './nets';

export interface NetFile {
  file: string;
  bytes: number;
  sha256: string;
}
/** full: as they were made. half: the weights in two bytes, which changes nothing of what is heard. byte: in one, which changes a chord here and there. */
export type Size = 'full' | 'half' | 'byte';

export const NETS: Record<Size, Record<NetName, NetFile>> = {
  full: {
    btc: { file: 'btc.onnx', bytes: 13084053, sha256: '94bfe82ac85e57e2e6cfa112314a81d3d2b6136c4b6ea569c0267292316d3e8a' },
    two: { file: 'two.onnx', bytes: 9589406, sha256: 'a155fb6cda78dcba850af4c0a7c291153e9b83b82c3d197c30b850c1ea6b2369' },
    beats_small0: { file: 'beats_small0.onnx', bytes: 9946982, sha256: '31ddd439c1442cbbbd6c08d217394e61c0c6081bd317b5eb8c056132c99594db' },
    notes: { file: 'notes.onnx', bytes: 230444, sha256: '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec' },
  },
  half: {
    btc: { file: 'btc.half.onnx', bytes: 7226752, sha256: '69ad5c75f8d7f6ba5fc314331c948e21b32dda40da85d6b559dab8b01e5d3a07' },
    two: { file: 'two.half.onnx', bytes: 5078804, sha256: '1192b0b72d10ee4b5bf8eb21a215b6ef69f6a7b861b42d2ace9b30917bb279a4' },
    beats_small0: { file: 'beats_small0.half.onnx', bytes: 5238558, sha256: 'a0f899af34bd66a840d395b52e791da25cb97413206dde6dfd026935708d484d' },
    notes: { file: 'notes.half.onnx', bytes: 160575, sha256: 'ac75a7b834a1b4206eb927efb4537660823d5dd9922d8d6efba114fc1fa790b6' },
  },
  byte: {
    btc: { file: 'btc.byte.onnx', bytes: 4372568, sha256: '499dce8855564cd7e84a703c8ad64b09f90a13292442f9b987e85ba3c0e2a53e' },
    two: { file: 'two.byte.onnx', bytes: 2925392, sha256: 'a7206dfc0aeec2837f16254019139b582733bfe3a1edb7dbd68122aa7fdd4dfb' },
    beats_small0: { file: 'beats_small0.byte.onnx', bytes: 2953277, sha256: '9b6b0f29de14858bc81caaed0e081ce5496ace3f866f59bac7b7ff483920d7c5' },
    notes: { file: 'notes.byte.onnx', bytes: 128538, sha256: 'fb5057cde424016e96388ae8660968dad7543301687b8b3022dc1ca3292646c4' },
  },
};

/** Where this browser keeps them (Cache API), and the address of each there: named by what is in it, so that a later one is another file to the shelf. */
export const SHELF = 'fretboard-ear-1';
export const addressOf = (folder: string, { file, sha256 }: NetFile) => `${folder}${file}?v=${sha256.slice(0, 16)}`;
/** What the page tells of a download, MB: the networks, and onnxruntime's program (2.4 to 2.8 as sent), which the site has. */
export const megabytes = (size: Size) => Math.ceil((Object.values(NETS[size]).reduce((n, f) => n + f.bytes, 0) + 2.8e6) / 1e6);
/** Whether all of them are in this browser already. */
export async function netsHere(folder: string, size: Size = 'half'): Promise<boolean> {
  try {
    if (!(await caches.has(SHELF))) return false;
    const shelf = await caches.open(SHELF);
    const has = await Promise.all(Object.values(NETS[size]).map((f) => shelf.match(addressOf(folder, f))));
    return has.every(Boolean);
  } catch {
    return false;
  }
}
