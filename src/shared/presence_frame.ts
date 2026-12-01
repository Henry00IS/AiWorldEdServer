/**
 * Presence frames: the low-priority, latest-only pose of a member's viewport
 * cameras and play-mode character. Dependency-free, shared by relay and
 * client.
 *
 * Client frame: [0] magic 0xA7, [1] kind 2, [2] format version, [3] entry
 * count, then the entries. Relayed frame: the same with the sender user id (u32
 * BE) inserted after the count. Entry (18 bytes): [0] id (camera slot 0..15, or
 * 0xFF for the character), [1..12] position (3 x float32 BE), [13..16]
 * orientation (smallest-three quaternion in 32 bits), [17] vertical field of
 * view in degrees (1..179) for cameras, or the motion flags
 * (PRESENCE_CHARACTER_FLAG_*, other bits zero) for the character.
 *
 * Format 2 adds the gravity extension, sent only in play mode while the
 * character wears gear, holds on or stands in a turned gravity frame: a
 * character entry with PRESENCE_CHARACTER_FLAG_GRAVITY is followed by 5 bytes,
 * [0] gear (bits 0..1, 0..PRESENCE_GEAR_MAXIMUM) and stance (bits 2..4,
 * 0..PRESENCE_STANCE_MAXIMUM, other bits zero), [1..4] the gravity frame
 * (smallest-three quaternion in 32 bits). Frames without it use format 1, so
 * the relay hands format 2 only to members with the `presence.gravity`
 * capability and a format 1 copy without the extensions to the others.
 */
import { BINARY_FRAME_KIND_PRESENCE, BINARY_FRAME_MAGIC } from './protocol_definitions.ts';

/** Presence payload format version (with gravity extensions). */
export const PRESENCE_FORMAT_VERSION = 2;
/** Presence payload format version of frames without gravity extensions. */
export const PRESENCE_FORMAT_VERSION_PLAIN = 1;
/** Capability of members that send and receive gravity extensions. */
export const PRESENCE_GRAVITY_CAPABILITY = 'presence.gravity';
/** Bytes per presence entry. */
export const PRESENCE_ENTRY_BYTES = 18;
/** Most entries in one frame (cameras plus the character). */
export const PRESENCE_ENTRIES_MAXIMUM = 6;
/** Highest camera slot id. */
export const PRESENCE_CAMERA_ID_MAXIMUM = 15;
/** Entry id of the play-mode character. */
export const PRESENCE_ID_CHARACTER = 0xff;
/** Character flag: the character stands on the ground. */
export const PRESENCE_CHARACTER_FLAG_GROUNDED = 1;
/** Character flag: the character pushes against a wall. */
export const PRESENCE_CHARACTER_FLAG_WALL_PUSH = 2;
/** Character flag: the character runs. */
export const PRESENCE_CHARACTER_FLAG_RUN = 4;
/** Every character motion flag bit. */
export const PRESENCE_CHARACTER_FLAGS_MASK =
  PRESENCE_CHARACTER_FLAG_GROUNDED | PRESENCE_CHARACTER_FLAG_WALL_PUSH | PRESENCE_CHARACTER_FLAG_RUN;
/** Character flag (format 2): the gravity extension follows the entry. */
export const PRESENCE_CHARACTER_FLAG_GRAVITY = 8;
/** Bytes of the gravity extension. */
export const PRESENCE_GRAVITY_BYTES = 5;
/** Highest gear value (0 none, 1 gravity boots, 2 climbing kit). */
export const PRESENCE_GEAR_MAXIMUM = 2;
/** Highest stance value (0 none, 1 climbing, 2 hanging, 3 pulling up). */
export const PRESENCE_STANCE_MAXIMUM = 3;
/** Header bytes of a client frame. */
export const PRESENCE_CLIENT_HEADER_BYTES = 4;
/** Header bytes of a relayed frame. */
export const PRESENCE_RELAY_HEADER_BYTES = 8;
/** Largest accepted absolute coordinate. */
export const PRESENCE_POSITION_LIMIT = 1e6;
/** Largest client frame in bytes (one character carries the extension). */
export const PRESENCE_CLIENT_FRAME_BYTES_MAXIMUM =
  PRESENCE_CLIENT_HEADER_BYTES + PRESENCE_ENTRIES_MAXIMUM * PRESENCE_ENTRY_BYTES + PRESENCE_GRAVITY_BYTES;

/**
 * Scale of one packed quaternion component (10 bits over [-1/sqrt(2),
 * 1/sqrt(2)]).
 */
const PRESENCE_QUATERNION_RANGE = Math.SQRT1_2;
/** Largest value of a 10 bit component. */
const PRESENCE_QUATERNION_STEPS = 1023;

/** The gravity extension of a character entry. */
export interface PresenceGravity {
  /** Gear worn (0..PRESENCE_GEAR_MAXIMUM). */
  gear: number;
  /** Stance (0..PRESENCE_STANCE_MAXIMUM). */
  stance: number;
  /** Gravity frame rotation. */
  quaternion: [number, number, number, number];
}

/** One decoded presence entry. */
export interface PresenceEntry {
  id: number;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  /** Field of view, or the character's motion flags (no gravity bit). */
  fov: number;
  /** Gravity extension of the character (format 2). */
  gravity?: PresenceGravity;
}

/** A decoded relayed presence frame. */
export interface PresenceFrame {
  sender: number;
  entries: PresenceEntry[];
}

/**
 * Validates a client presence frame: exact length, version, unique ids, finite
 * bounded positions, a field of view for cameras, only defined motion flags for
 * the character and, in format 2, well-formed gravity extensions.
 *
 * @param frame Raw binary frame from a client.
 * @returns True when the frame is well formed.
 */
export function presenceFrameCheck(frame: Uint8Array): boolean {
  if (
    frame.byteLength < PRESENCE_CLIENT_HEADER_BYTES ||
    frame[0] !== BINARY_FRAME_MAGIC ||
    frame[1] !== BINARY_FRAME_KIND_PRESENCE
  )
    return false;
  const count = frame[3] ?? 0;
  if (!presenceVersionKnown(frame[2]) || count > PRESENCE_ENTRIES_MAXIMUM) return false;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const ids = new Set<number>();
  let offset = PRESENCE_CLIENT_HEADER_BYTES;
  for (let index = 0; index < count; index++) {
    const bytes = presenceEntryCheck(view, offset, frame[2] === PRESENCE_FORMAT_VERSION);
    if (bytes === 0 || ids.has(view.getUint8(offset))) return false;
    ids.add(view.getUint8(offset));
    offset += bytes;
  }
  return offset === frame.byteLength;
}

/**
 * Returns whether a format version is one this module reads.
 *
 * @param version Format version byte.
 * @returns True for format 1 or 2.
 */
function presenceVersionKnown(version: number | undefined): boolean {
  return version === PRESENCE_FORMAT_VERSION || version === PRESENCE_FORMAT_VERSION_PLAIN;
}

/**
 * Validates one entry and returns its size.
 *
 * @param view Frame view.
 * @param offset Entry offset.
 * @param extended Whether gravity extensions may follow (format 2).
 * @returns Entry bytes (with any extension), or 0 when malformed.
 */
function presenceEntryCheck(view: DataView, offset: number, extended: boolean): number {
  if (offset + PRESENCE_ENTRY_BYTES > view.byteLength) return 0;
  const id = view.getUint8(offset);
  const fov = view.getUint8(offset + 17);
  const gravity = id === PRESENCE_ID_CHARACTER && extended && (fov & PRESENCE_CHARACTER_FLAG_GRAVITY) !== 0;
  const flags = gravity ? fov & ~PRESENCE_CHARACTER_FLAG_GRAVITY : fov;
  const character = id === PRESENCE_ID_CHARACTER;
  if (
    character ? (flags & ~PRESENCE_CHARACTER_FLAGS_MASK) !== 0 : id > PRESENCE_CAMERA_ID_MAXIMUM || fov < 1 || fov > 179
  )
    return 0;
  for (let axis = 0; axis < 3; axis++) {
    const value = view.getFloat32(offset + 1 + axis * 4);
    if (!Number.isFinite(value) || Math.abs(value) > PRESENCE_POSITION_LIMIT) return 0;
  }
  if (!gravity) return PRESENCE_ENTRY_BYTES;
  return presenceGravityCheck(view, offset + PRESENCE_ENTRY_BYTES) ? PRESENCE_ENTRY_BYTES + PRESENCE_GRAVITY_BYTES : 0;
}

/**
 * Validates a gravity extension.
 *
 * @param view Frame view.
 * @param offset Extension offset.
 * @returns True when it fits in the frame and holds defined values.
 */
function presenceGravityCheck(view: DataView, offset: number): boolean {
  if (offset + PRESENCE_GRAVITY_BYTES > view.byteLength) return false;
  const state = view.getUint8(offset);
  return (state & 3) <= PRESENCE_GEAR_MAXIMUM && state >> 2 <= PRESENCE_STANCE_MAXIMUM;
}

/**
 * Builds the relayed copy of a validated client frame with the sender inserted.
 *
 * @param frame Validated client frame.
 * @param sender Sender user id.
 * @returns Frame for the other members.
 */
export function presenceFrameRelay(frame: Uint8Array, sender: number): Uint8Array {
  const relayed = new Uint8Array(frame.byteLength + PRESENCE_RELAY_HEADER_BYTES - PRESENCE_CLIENT_HEADER_BYTES);
  relayed.set(frame.subarray(0, PRESENCE_CLIENT_HEADER_BYTES), 0);
  new DataView(relayed.buffer).setUint32(PRESENCE_CLIENT_HEADER_BYTES, sender);
  relayed.set(frame.subarray(PRESENCE_CLIENT_HEADER_BYTES), PRESENCE_RELAY_HEADER_BYTES);
  return relayed;
}

/**
 * Builds the format 1 copy of a relayed frame for members without the gravity
 * capability: the entries without their gravity extensions.
 *
 * @param frame Validated relayed frame.
 * @returns The same frame when it has no extensions, else the plain copy.
 */
export function presenceFrameDowngrade(frame: Uint8Array): Uint8Array {
  if (frame[2] !== PRESENCE_FORMAT_VERSION) return frame;
  const plain = new Uint8Array(PRESENCE_RELAY_HEADER_BYTES + (frame[3] ?? 0) * PRESENCE_ENTRY_BYTES);
  plain.set(frame.subarray(0, PRESENCE_RELAY_HEADER_BYTES), 0);
  plain[2] = PRESENCE_FORMAT_VERSION_PLAIN;
  let from = PRESENCE_RELAY_HEADER_BYTES;
  for (let to = PRESENCE_RELAY_HEADER_BYTES; to < plain.byteLength; to += PRESENCE_ENTRY_BYTES) {
    plain.set(frame.subarray(from, from + PRESENCE_ENTRY_BYTES), to);
    const gravity =
      plain[to] === PRESENCE_ID_CHARACTER && ((plain[to + 17] ?? 0) & PRESENCE_CHARACTER_FLAG_GRAVITY) !== 0;
    if (gravity) plain[to + 17] = (plain[to + 17] ?? 0) & ~PRESENCE_CHARACTER_FLAG_GRAVITY;
    from += PRESENCE_ENTRY_BYTES + (gravity ? PRESENCE_GRAVITY_BYTES : 0);
  }
  return plain;
}

/**
 * Encodes a client presence frame, in format 2 when an entry carries a gravity
 * extension, else in format 1. Callers keep entries within the documented
 * limits.
 *
 * @param entries Entries to send (an empty list clears the sender's presence).
 * @returns Client frame.
 */
export function presenceFrameEncode(entries: readonly PresenceEntry[]): Uint8Array {
  const extensions = entries.filter((entry) => entry.gravity).length;
  const bytes = entries.length * PRESENCE_ENTRY_BYTES + extensions * PRESENCE_GRAVITY_BYTES;
  const frame = new Uint8Array(PRESENCE_CLIENT_HEADER_BYTES + bytes);
  const view = new DataView(frame.buffer);
  const version = extensions > 0 ? PRESENCE_FORMAT_VERSION : PRESENCE_FORMAT_VERSION_PLAIN;
  frame.set([BINARY_FRAME_MAGIC, BINARY_FRAME_KIND_PRESENCE, version, entries.length], 0);
  let offset = PRESENCE_CLIENT_HEADER_BYTES;
  for (const entry of entries) offset = presenceEntryWrite(view, offset, entry);
  return frame;
}

/**
 * Writes one entry and its gravity extension.
 *
 * @param view Frame view.
 * @param offset Entry offset.
 * @param entry Entry to write.
 * @returns Offset after the entry.
 */
function presenceEntryWrite(view: DataView, offset: number, entry: PresenceEntry): number {
  view.setUint8(offset, entry.id);
  entry.position.forEach((value, axis) => view.setFloat32(offset + 1 + axis * 4, value));
  const [x, y, z, w] = entry.quaternion;
  view.setUint32(offset + 13, presenceQuaternionPack(x, y, z, w));
  const gravity = entry.gravity;
  view.setUint8(offset + 17, gravity ? entry.fov | PRESENCE_CHARACTER_FLAG_GRAVITY : entry.fov);
  if (!gravity) return offset + PRESENCE_ENTRY_BYTES;
  const extension = offset + PRESENCE_ENTRY_BYTES;
  view.setUint8(extension, (gravity.gear & 3) | ((gravity.stance & 7) << 2));
  view.setUint32(extension + 1, presenceQuaternionPack(...gravity.quaternion));
  return extension + PRESENCE_GRAVITY_BYTES;
}

/**
 * Decodes a relayed presence frame (format 1 or 2).
 *
 * @param frame Raw binary frame from the relay.
 * @returns Sender and entries, or null when malformed.
 */
export function presenceFrameDecode(frame: Uint8Array): PresenceFrame | null {
  if (frame.byteLength < PRESENCE_RELAY_HEADER_BYTES) return null;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const sender = view.getUint32(PRESENCE_CLIENT_HEADER_BYTES);
  const client = new Uint8Array(frame.byteLength - PRESENCE_RELAY_HEADER_BYTES + PRESENCE_CLIENT_HEADER_BYTES);
  client.set(frame.subarray(0, PRESENCE_CLIENT_HEADER_BYTES), 0);
  client.set(frame.subarray(PRESENCE_RELAY_HEADER_BYTES), PRESENCE_CLIENT_HEADER_BYTES);
  if (sender === 0 || !presenceFrameCheck(client)) return null;
  const clientView = new DataView(client.buffer);
  const entries: PresenceEntry[] = [];
  let offset = PRESENCE_CLIENT_HEADER_BYTES;
  for (let index = 0; index < (client[3] ?? 0); index++) {
    const entry = presenceEntryRead(clientView, offset, client[2] === PRESENCE_FORMAT_VERSION);
    entries.push(entry);
    offset += PRESENCE_ENTRY_BYTES + (entry.gravity ? PRESENCE_GRAVITY_BYTES : 0);
  }
  return { sender, entries };
}

/**
 * Reads one validated entry and its gravity extension.
 *
 * @param view Frame view.
 * @param offset Entry offset.
 * @param extended Whether gravity extensions may follow (format 2).
 * @returns Entry.
 */
function presenceEntryRead(view: DataView, offset: number, extended: boolean): PresenceEntry {
  const id = view.getUint8(offset);
  const fov = view.getUint8(offset + 17);
  const position: [number, number, number] = [
    view.getFloat32(offset + 1),
    view.getFloat32(offset + 5),
    view.getFloat32(offset + 9),
  ];
  const entry: PresenceEntry = { id, position, quaternion: presenceQuaternionUnpack(view.getUint32(offset + 13)), fov };
  if (id !== PRESENCE_ID_CHARACTER || !extended || (fov & PRESENCE_CHARACTER_FLAG_GRAVITY) === 0) return entry;
  const state = view.getUint8(offset + PRESENCE_ENTRY_BYTES);
  entry.fov = fov & ~PRESENCE_CHARACTER_FLAG_GRAVITY;
  entry.gravity = {
    gear: state & 3,
    stance: state >> 2,
    quaternion: presenceQuaternionUnpack(view.getUint32(offset + PRESENCE_ENTRY_BYTES + 1)),
  };
  return entry;
}

/**
 * Packs a unit quaternion with the smallest-three scheme: 2 bits name the
 * dropped largest component, 3 x 10 bits hold the others (about 0.1 degree
 * resolution).
 *
 * @param x X component.
 * @param y Y component.
 * @param z Z component.
 * @param w W component.
 * @returns Packed 32 bit value.
 */
export function presenceQuaternionPack(x: number, y: number, z: number, w: number): number {
  const components = [x, y, z, w];
  let largest = 0;
  components.forEach((value, index) => {
    if (Math.abs(value) > Math.abs(components[largest] ?? 0)) largest = index;
  });
  const sign = (components[largest] ?? 0) < 0 ? -1 : 1;
  let packed = largest;
  components.forEach((value, index) => {
    if (index !== largest) packed = packed * 1024 + presenceQuaternionQuantize(value * sign);
  });
  return packed >>> 0;
}

/**
 * Maps one small component to 10 bits.
 *
 * @param value Component in [-1/sqrt(2), 1/sqrt(2)].
 * @returns Quantized value 0..1023.
 */
function presenceQuaternionQuantize(value: number): number {
  const unit =
    (Math.max(-PRESENCE_QUATERNION_RANGE, Math.min(PRESENCE_QUATERNION_RANGE, value)) / PRESENCE_QUATERNION_RANGE + 1) /
    2;
  return Math.round((Number.isFinite(unit) ? unit : 0.5) * PRESENCE_QUATERNION_STEPS);
}

/**
 * Unpacks a smallest-three quaternion; any 32 bit value yields a unit
 * quaternion.
 *
 * @param packed Packed value.
 * @returns Components x, y, z, w.
 */
export function presenceQuaternionUnpack(packed: number): [number, number, number, number] {
  const largest = Math.floor(packed / 2 ** 30) & 3;
  const small = [(packed >>> 20) & 1023, (packed >>> 10) & 1023, packed & 1023]
    .map((step) => (step / PRESENCE_QUATERNION_STEPS) * 2 - 1)
    .map((unit) => unit * PRESENCE_QUATERNION_RANGE);
  const sum = small.reduce((total, value) => total + value * value, 0);
  const result: number[] = [...small];
  result.splice(largest, 0, Math.sqrt(Math.max(0, 1 - sum)));
  const length = Math.hypot(...result) || 1;
  return result.map((value) => value / length) as [number, number, number, number];
}
