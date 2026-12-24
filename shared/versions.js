
export const DEFAULT_VERSION = 'act2autochess';

export const VERSIONS = Object.freeze([
  { id: 'act2autochess', season: 'act2autochess', family: 'covenant', dir: '' },
  { id: 'act2autochess@V2_1', season: 'act2autochess', family: 'covenant', dir: 'versions/act2autochess-v2_1/' },
  { id: 'act1autochess', season: 'act1autochess', family: 'covenant', dir: 'versions/act1autochess/' },
  { id: 'act1autochess@V1_1', season: 'act1autochess', family: 'covenant', dir: 'versions/act1autochess-v1_1/' },
  { id: 'act3autochess@V3_1', season: 'act3autochess', family: 'regulation', dir: 'versions/act3autochess-v3_1/' },
  { id: 'act3autochess@V3_1_1', season: 'act3autochess', family: 'regulation', dir: 'versions/act3autochess-v3_1_1/' },
].map(Object.freeze));
