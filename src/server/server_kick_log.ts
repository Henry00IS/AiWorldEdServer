/**
 * Structured log line printed when the relay closes a connection because the
 * client was at fault.
 */
import type { ConnectionSession } from '../connection/connection_session.ts';

/** One JSON kick log line. */
export interface ServerKickLogRecord {
  readonly event: 'relay.kick';
  readonly user: number;
  readonly name?: string;
  readonly room?: string;
  readonly code: number;
  readonly reason: string;
}

/**
 * Builds the kick log record for a session. The display name and room id are
 * omitted when they are not set. The client address is never included.
 *
 * @param session Session being closed.
 * @param code WebSocket close code.
 * @param reason Short reason also sent in the close frame.
 * @returns Record ready to print as one JSON line.
 */
export function serverKickLogRecord(
  session: Pick<ConnectionSession, 'user' | 'name' | 'room'>,
  code: number,
  reason: string,
): ServerKickLogRecord {
  return {
    event: 'relay.kick',
    user: session.user,
    ...(session.name !== '' ? { name: session.name } : {}),
    ...(session.room !== null ? { room: session.room.id } : {}),
    code,
    reason,
  };
}

/**
 * Writes one JSON kick log line and closes the session because the client was
 * at fault.
 *
 * @param session Session being closed.
 * @param code WebSocket close code.
 * @param reason Short reason sent in the close frame and the log.
 */
export function serverKick(session: ConnectionSession, code: number, reason: string): void {
  console.log(JSON.stringify(serverKickLogRecord(session, code, reason)));
  session.close(code, reason);
}
