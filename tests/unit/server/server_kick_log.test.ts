/**
 * Kick log lines for connections the relay closes because the client was at
 * fault.
 */
import { expect, test } from 'bun:test';
import type { ConnectionSession } from '../../../src/connection/connection_session.ts';
import { serverKick, serverKickLogRecord } from '../../../src/server/server_kick_log.ts';
import { CLOSE_CODES } from '../../../src/shared/protocol_definitions.ts';

/** Fields the kick helpers read from a session. */
interface KickSessionFields {
  user: number;
  name: string;
  roomId: string | null;
  close?: (code: number, reason: string) => void;
}

/**
 * Builds a session stub with only the fields the kick log reads.
 *
 * @param fields User id, display name, room id and optional close hook.
 * @returns Session stub.
 */
function sessionFake(fields: KickSessionFields): ConnectionSession {
  return {
    user: fields.user,
    name: fields.name,
    room: fields.roomId === null ? null : { id: fields.roomId },
    clientIp: '203.0.113.10',
    ipKey: '203.0.113.10',
    close: fields.close ?? (() => {}),
  } as unknown as ConnectionSession;
}

test('includes the user, name, room, close code and reason', () => {
  expect(
    serverKickLogRecord(
      sessionFake({ user: 7, name: 'Ada', roomId: 'room-1' }),
      CLOSE_CODES.abuse,
      'abuse: lease flood',
    ),
  ).toEqual({
    event: 'relay.kick',
    user: 7,
    name: 'Ada',
    room: 'room-1',
    code: CLOSE_CODES.abuse,
    reason: 'abuse: lease flood',
  });
});

test('omits the name and room when they are not set', () => {
  expect(
    serverKickLogRecord(
      sessionFake({ user: 3, name: '', roomId: null }),
      CLOSE_CODES.protocolViolation,
      'expected hello',
    ),
  ).toEqual({
    event: 'relay.kick',
    user: 3,
    code: CLOSE_CODES.protocolViolation,
    reason: 'expected hello',
  });
});

test('never includes the client address', () => {
  const record = serverKickLogRecord(
    sessionFake({ user: 1, name: 'Ada', roomId: 'room-1' }),
    CLOSE_CODES.rateLimited,
    'rate limited',
  );
  const encoded = JSON.stringify(record);
  expect(encoded).not.toContain('203.0.113.10');
  expect(record).not.toHaveProperty('clientIp');
  expect(record).not.toHaveProperty('ipKey');
});

/**
 * Runs a function while capturing console.log arguments.
 *
 * @param run Function that may print log lines.
 * @returns Arguments passed to console.log, in order.
 */
function captureConsoleLog(run: () => void): unknown[] {
  const lines: unknown[] = [];
  const original = console.log;
  console.log = (...argumentsList: unknown[]) => {
    lines.push(...argumentsList);
  };
  try {
    run();
  } finally {
    console.log = original;
  }
  return lines;
}

test('prints one JSON line and closes the session with the same code and reason', () => {
  const closed: { code: number; reason: string }[] = [];
  const session = sessionFake({
    user: 7,
    name: 'Ada',
    roomId: 'room-1',
    close: (code, reason) => closed.push({ code, reason }),
  });
  const reason = 'abuse: lease flood';
  const lines = captureConsoleLog(() => serverKick(session, CLOSE_CODES.abuse, reason));
  expect(lines).toEqual([JSON.stringify(serverKickLogRecord(session, CLOSE_CODES.abuse, reason))]);
  expect(closed).toEqual([{ code: CLOSE_CODES.abuse, reason }]);
});
