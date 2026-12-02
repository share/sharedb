import type {SnapshotMeta} from './sharedb';

export = Snapshot;

class Snapshot<T = any> {
  id: string;
  v: number;
  type: string | null;
  data: T | undefined;
  m: SnapshotMeta | null;

  constructor(id: string, version: number, type: string | null, data: T | undefined, meta: SnapshotMeta | null) {
    this.id = id;
    this.v = version;
    this.type = type;
    this.data = data;
    this.m = meta;
  }
}
