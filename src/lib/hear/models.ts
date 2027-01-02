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
export type Size = 'full' | 'small';

export const NETS: Record<Size, Record<NetName, NetFile>> = {
  full: {
    btc: { file: 'btc.onnx', bytes: 13084053, sha256: '94bfe82ac85e57e2e6cfa112314a81d3d2b6136c4b6ea569c0267292316d3e8a' },
    two: { file: 'two.onnx', bytes: 9589406, sha256: 'a155fb6cda78dcba850af4c0a7c291153e9b83b82c3d197c30b850c1ea6b2369' },
    beats_small0: { file: 'beats_small0.onnx', bytes: 9946982, sha256: '31ddd439c1442cbbbd6c08d217394e61c0c6081bd317b5eb8c056132c99594db' },
    notes: { file: 'notes.onnx', bytes: 230444, sha256: '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec' },
  },
  small: {} as never,
};
