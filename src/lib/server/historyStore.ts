/**
 * MongoDB storage for historical candles.
 *
 * bars_m1: one document per instrument per UTC day holding that day's 1-minute bars
 * bars_h1: one document per instrument per UTC month holding its completed hourly bars
 * sync_state: per instrument, the last stored minute and a short sync lease
 *
 * Bars are stored compactly with barCodec (≈9 bytes/bar), so years of data for all
 * instruments stay small. No path aliases here, so Node scripts can import this file.
 */
import { Binary, MongoClient, type AnyBulkWriteOperation, type Db } from 'mongodb';
import { decodeBars, encodeBars, type PackedBar } from './barCodec.ts';

export type BarKind = 'm1' | 'h1';

interface BucketDoc {
  _id: string;
  inst: string;
  start: number; // bucket start, unix sec
  end: number; // time of the last bar in the bucket, unix sec
  n: number;
  data: Binary;
  updatedAt: Date;
}

interface SyncStateDoc {
  _id: string;
  lastM1: number | null;
  lockUntil: Date;
}

/** Price decimals stored per instrument (lossless for Dukascopy prices). */
export const STORE_DECIMALS: Record<string, number> = {
  xauusd: 3,
  eurusd: 5,
  gbpusd: 5,
  usdjpy: 3,
  audusd: 5,
  usdcad: 5,
  usatechidxusd: 3,
  usa500idxusd: 3,
  btcusd: 2,
  ethusd: 2,
};

const SLOT: Record<BarKind, number> = { m1: 60, h1: 3600 };
const COLLECTION: Record<BarKind, string> = { m1: 'bars_m1', h1: 'bars_h1' };

const g = globalThis as unknown as {
  __historyMongo?: Promise<MongoClient>;
  __historyIndexes?: Promise<unknown>;
};

/** Shared client (reused across requests / hot reloads in a serverless instance). */
export async function getHistoryDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not configured');
  if (!g.__historyMongo) {
    g.__historyMongo = new MongoClient(uri, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 8000,
    }).connect();
    g.__historyMongo.catch(() => {
      g.__historyMongo = undefined;
    });
  }
  const db = (await g.__historyMongo).db();
  if (!g.__historyIndexes) {
    g.__historyIndexes = Promise.all([
      db.collection(COLLECTION.m1).createIndex({ inst: 1, start: -1 }),
      db.collection(COLLECTION.h1).createIndex({ inst: 1, start: -1 }),
    ]).catch(() => {
      g.__historyIndexes = undefined;
    });
  }
  return db;
}

/**
 * Database for accounts, settings and trades. Defaults to the market-data database;
 * set APP_DB_NAME to keep user data in a database of its own.
 */
export async function getAppDb(): Promise<Db> {
  const bars = await getHistoryDb();
  const name = process.env.APP_DB_NAME?.trim();
  return name ? (await g.__historyMongo!).db(name) : bars;
}

export async function closeHistoryDb(): Promise<void> {
  if (g.__historyMongo) {
    const c = await g.__historyMongo;
    g.__historyMongo = undefined;
    g.__historyIndexes = undefined;
    await c.close();
  }
}

/** UTC start (unix sec) of the bucket holding `t`: the day for m1, the month for h1. */
export function bucketStart(kind: BarKind, t: number): number {
  if (kind === 'm1') return Math.floor(t / 86400) * 86400;
  const d = new Date(t * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
}

function bucketId(kind: BarKind, inst: string, start: number): string {
  const d = new Date(start * 1000).toISOString();
  return `${inst}:${kind === 'm1' ? d.slice(0, 10) : d.slice(0, 7)}`;
}

function toDoc(kind: BarKind, inst: string, start: number, bars: PackedBar[]): BucketDoc {
  return {
    _id: bucketId(kind, inst, start),
    inst,
    start,
    end: bars[bars.length - 1].time,
    n: bars.length,
    data: new Binary(encodeBars(bars, start, SLOT[kind], STORE_DECIMALS[inst] ?? 5)),
    updatedAt: new Date(),
  };
}

function fromDoc(kind: BarKind, doc: BucketDoc): PackedBar[] {
  return decodeBars(doc.data.buffer, doc.start, SLOT[kind]);
}

/** Sorted, de-duplicated (later wins) copy of bars. */
function normalize(bars: PackedBar[]): PackedBar[] {
  const byTime = new Map<number, PackedBar>();
  for (const b of bars) byTime.set(b.time, b);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function groupByBucket(kind: BarKind, bars: PackedBar[]): Map<number, PackedBar[]> {
  const out = new Map<number, PackedBar[]>();
  for (const b of bars) {
    const s = bucketStart(kind, b.time);
    let list = out.get(s);
    if (!list) out.set(s, (list = []));
    list.push(b);
  }
  return out;
}

/** Hourly bars for the hours that are complete at `completeBefore` (unix sec). */
export function minutesToHours(minutes: PackedBar[], completeBefore: number): PackedBar[] {
  const hours: PackedBar[] = [];
  let cur: PackedBar | null = null;
  for (const m of minutes) {
    const h = Math.floor(m.time / 3600) * 3600;
    if (h + 3600 > completeBefore) break;
    if (!cur || cur.time !== h) {
      if (cur) hours.push(cur);
      cur = { ...m, time: h };
    } else {
      if (m.high > cur.high) cur.high = m.high;
      if (m.low < cur.low) cur.low = m.low;
      cur.close = m.close;
      cur.volume += m.volume;
    }
  }
  if (cur) hours.push(cur);
  for (const h of hours) h.volume = Number(h.volume.toFixed(5));
  return hours;
}

async function writeBuckets(
  db: Db,
  kind: BarKind,
  inst: string,
  buckets: Map<number, PackedBar[]>,
  merge: boolean
): Promise<void> {
  const coll = db.collection<BucketDoc>(COLLECTION[kind]);
  const starts = [...buckets.keys()].sort((a, b) => a - b);
  let existing = new Map<string, BucketDoc>();
  if (merge && starts.length) {
    const ids = starts.map(s => bucketId(kind, inst, s));
    existing = new Map((await coll.find({ _id: { $in: ids } }).toArray()).map(d => [d._id, d]));
  }
  const ops: AnyBulkWriteOperation<BucketDoc>[] = [];
  for (const s of starts) {
    let bars = buckets.get(s)!;
    const prev = existing.get(bucketId(kind, inst, s));
    if (prev) bars = fromDoc(kind, prev).concat(bars);
    bars = normalize(bars);
    if (!bars.length) continue;
    const doc = toDoc(kind, inst, s, bars);
    ops.push({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } });
  }
  // Small batches keep shared/free Atlas tiers well under their ops-per-second limits
  for (let i = 0; i < ops.length; i += 50) {
    await coll.bulkWrite(ops.slice(i, i + 50), { ordered: false });
  }
}

/**
 * Stores 1-minute bars (merging with what's already stored) and rebuilds the hourly
 * bars of every affected hour that is complete at `nowSec`.
 */
export async function storeMinuteBars(
  inst: string,
  minutes: PackedBar[],
  nowSec: number,
  opts: { fresh?: boolean } = {}
): Promise<void> {
  const bars = normalize(minutes);
  if (!bars.length) return;
  const db = await getHistoryDb();
  const days = groupByBucket('m1', bars);
  await writeBuckets(db, 'm1', inst, days, !opts.fresh);

  // Hours touched by these minutes, rebuilt from the full stored minutes of their days
  const touchedDays = [...days.keys()];
  const dayDocs = opts.fresh
    ? touchedDays.map(s => days.get(s)!)
    : (
        await db
          .collection<BucketDoc>(COLLECTION.m1)
          .find({ _id: { $in: touchedDays.map(s => bucketId('m1', inst, s)) } })
          .toArray()
      ).map(d => fromDoc('m1', d));
  const hours = dayDocs.flatMap(dayBars => minutesToHours(normalize(dayBars), nowSec));
  if (hours.length) await writeBuckets(db, 'h1', inst, groupByBucket('h1', hours), !opts.fresh);

  const last = bars[bars.length - 1].time;
  await db.collection<SyncStateDoc>('sync_state').updateOne(
    { _id: inst },
    [{ $set: { lastM1: { $max: [{ $ifNull: ['$lastM1', 0] }, last] } } }],
    { upsert: true }
  );
}

/** Time of the newest stored 1-minute bar (unix sec), or null if none. */
export async function lastStoredMinute(inst: string): Promise<number | null> {
  const db = await getHistoryDb();
  const doc = await db
    .collection<BucketDoc>(COLLECTION.m1)
    .find({ inst }, { projection: { end: 1 } })
    .sort({ start: -1 })
    .limit(1)
    .next();
  return doc ? doc.end : null;
}

/** Oldest stored bar time (unix sec) for an instrument. */
export async function firstStoredMinute(inst: string): Promise<number | null> {
  const db = await getHistoryDb();
  const doc = await db
    .collection<BucketDoc>(COLLECTION.m1)
    .find({ inst }, { projection: { start: 1 } })
    .sort({ start: 1 })
    .limit(1)
    .next();
  return doc ? doc.start : null;
}

/**
 * Walks back from `endSec` (exclusive) collecting at least `need` bars.
 * `reachedStart` is true when there is no older data.
 */
export async function readBarsBackward(
  kind: BarKind,
  inst: string,
  endSec: number,
  need: number
): Promise<{ bars: PackedBar[]; reachedStart: boolean }> {
  const db = await getHistoryDb();
  const cursor = db
    .collection<BucketDoc>(COLLECTION[kind])
    .find({ inst, start: { $lt: endSec } })
    .sort({ start: -1 })
    .batchSize(kind === 'm1' ? 20 : 12);
  const chunks: PackedBar[][] = [];
  let count = 0;
  let reachedStart = true;
  for await (const doc of cursor) {
    const bars = fromDoc(kind, doc).filter(b => b.time < endSec);
    chunks.push(bars);
    count += bars.length;
    if (count >= need) {
      reachedStart = false;
      break;
    }
  }
  await cursor.close();
  return { bars: chunks.reverse().flat(), reachedStart };
}

/** All bars with fromSec <= time < toSec. */
export async function readBarsRange(
  kind: BarKind,
  inst: string,
  fromSec: number,
  toSec: number
): Promise<PackedBar[]> {
  const db = await getHistoryDb();
  const docs = await db
    .collection<BucketDoc>(COLLECTION[kind])
    .find({ inst, start: { $gte: bucketStart(kind, fromSec), $lt: toSec } })
    .sort({ start: 1 })
    .toArray();
  return docs.flatMap(d => fromDoc(kind, d)).filter(b => b.time >= fromSec && b.time < toSec);
}

/**
 * Takes a short per-instrument lease so only one server instance syncs at a time.
 * Returns false if another instance holds it.
 */
export async function acquireSyncLease(inst: string, seconds: number): Promise<boolean> {
  const db = await getHistoryDb();
  const now = new Date();
  try {
    const res = await db.collection<SyncStateDoc>('sync_state').findOneAndUpdate(
      { _id: inst, $or: [{ lockUntil: { $lt: now } }, { lockUntil: { $exists: false } }] },
      { $set: { lockUntil: new Date(now.getTime() + seconds * 1000) } },
      { upsert: true, returnDocument: 'after' }
    );
    return !!res;
  } catch (err) {
    // Duplicate key on upsert = another instance holds a live lease
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
}

export async function releaseSyncLease(inst: string): Promise<void> {
  const db = await getHistoryDb();
  await db.collection<SyncStateDoc>('sync_state').updateOne({ _id: inst }, { $set: { lockUntil: new Date(0) } });
}
