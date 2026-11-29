/**
 * Solid Script editor presence: tracks which object, modifier step, caret line,
 * selected lines and active line modal each member has open. Requires the
 * `script.presence` capability and is cleared on leave or empty `node`/`step`.
 */
import { sessionSend, type ConnectionSession } from '../connection/connection_session.ts';
import type { Room } from '../rooms/room.ts';
import { roomBroadcastCapable } from '../rooms/room_broadcast.ts';
import type { ServerCore } from '../server/server_core.ts';
import type { ClientMessage, ScriptSelectedMessage } from '../shared/protocol_definitions.ts';
import { abuseThrottled } from './handler_abuse.ts';

/**
 * Checks structural pairing of clearing vs active script selection messages.
 *
 * @param message Validated `script.select` message.
 * @returns True when active or clear fields are consistent.
 */
function scriptSelectConsistent(message: Extract<ClientMessage, { t: 'script.select' }>): boolean {
  if ((message.node === '') !== (message.step === '')) return false;
  if (message.node !== '') return true;
  return message.caret === '' && message.lines.length === 0 && message.editing === undefined;
}

/**
 * Builds the relayed `script.selected` frame for a member.
 *
 * @param user Sender id.
 * @param message Client script selection.
 * @returns Outbound `script.selected` payload.
 */
function scriptSelectedBuild(
  user: number,
  message: Extract<ClientMessage, { t: 'script.select' }>,
): ScriptSelectedMessage {
  return {
    t: 'script.selected',
    by: user,
    node: message.node,
    step: message.step,
    caret: message.caret,
    lines: message.lines,
    ...(message.editing === undefined ? {} : { editing: message.editing }),
  };
}

/**
 * Relays a member's Solid Script selection and caches it for late joiners.
 *
 * @param core Relay core.
 * @param session Sender.
 * @param message Script selection.
 */
export function handlerScriptSelect(
  core: ServerCore,
  session: ConnectionSession,
  message: Extract<ClientMessage, { t: 'script.select' }>,
): void {
  const room = session.room;
  if (!room || !session.synced || abuseThrottled(core, session)) return;
  if (!scriptSelectConsistent(message)) return core.violation(session, 'invalid script selection');
  if (!session.protocol.caps.has('script.presence') || !session.limits.selectBucket.take()) return;
  const outbound = scriptSelectedBuild(session.user, message);
  if (message.node === '') room.scriptPresenceLatest.delete(session.user);
  else room.scriptPresenceLatest.set(session.user, outbound);
  roomBroadcastCapable(room, 'script.presence', outbound, session.user);
}

/**
 * Sends every active collaborator's script presence to a newly synced member.
 *
 * @param room Room.
 * @param member Newly synced member.
 */
export function scriptPresenceCatchUp(room: Room, member: ConnectionSession): void {
  if (!member.protocol.caps.has('script.presence')) return;
  room.scriptPresenceLatest.forEach((entry, sender) => {
    if (sender !== member.user) sessionSend(member, entry);
  });
}

/**
 * Removes a leaving member's cached script presence.
 *
 * @param room Room the member left.
 * @param member Leaving member.
 */
export function scriptPresencePurge(room: Room, member: ConnectionSession): void {
  room.scriptPresenceLatest.delete(member.user);
}
