/**
 * End-to-end tests of Solid Script editor presence (`script.select` /
 * `script.selected`): capability gating, viewer visibility, editing marker,
 * late-joiner catch-up, leave cleanup, and validation.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { collabServerStart, type CollabServer } from '../../src/server/server_collab.ts';
import { CLOSE_CODES } from '../../src/shared/protocol_definitions.ts';
import { TestClient } from '../support/test_client.ts';
import { testConfiguration } from '../support/test_configuration.ts';
import { roomCreate, testRoomJoinSynced } from '../support/test_room.ts';

let server: CollabServer;
const clients: TestClient[] = [];

/**
 * Connects a client closed automatically after each test.
 *
 * @param caps Capabilities announced in hello.
 * @returns Connected client.
 */
async function connect(caps: string[] = ['select', 'script.presence']): Promise<TestClient> {
  const client = await TestClient.connect(server.port, { caps });
  clients.push(client);
  return client;
}

/**
 * Creates a room and joins one synced collaborator.
 *
 * @param editMode Room edit mode.
 * @param joinerCaps Capabilities of the joiner.
 * @returns Owner, joiner, and room id.
 */
async function roomPair(
  editMode: 'viewers' | 'anyone' = 'anyone',
  joinerCaps: string[] = ['select', 'script.presence'],
): Promise<{ owner: TestClient; joiner: TestClient; roomId: string }> {
  const owner = await connect();
  const roomId = await roomCreate(owner, { editMode });
  const { joiner } = await testRoomJoinSynced(await connect(joinerCaps), owner, roomId);
  return { owner, joiner, roomId };
}

beforeAll(() => {
  server = collabServerStart(testConfiguration({ connectionsPerIp: 200 }));
});

afterEach(() => {
  while (clients.length > 0) clients.pop()?.close();
});

afterAll(async () => {
  await server.stop();
});

describe('script presence relay', () => {
  test('relays script.select to capable peers including editing and never echoes to sender', async () => {
    const { owner, joiner } = await roomPair();
    joiner.send({ t: 'script.select', node: 'n1', step: 'm1', caret: 'b2', lines: ['b1', 'b2'], editing: 'b2' });
    expect(await owner.next('script.selected')).toEqual({
      t: 'script.selected',
      by: joiner.user,
      node: 'n1',
      step: 'm1',
      caret: 'b2',
      lines: ['b1', 'b2'],
      editing: 'b2',
    });
    expect(joiner.has('script.selected')).toBe(false);
  });

  test('viewers in viewers-only rooms broadcast and receive script presence', async () => {
    const { owner, joiner } = await roomPair('viewers');
    joiner.send({ t: 'script.select', node: 'n1', step: 'm1', caret: 'b1', lines: ['b1'] });
    expect(await owner.next('script.selected')).toMatchObject({ by: joiner.user, node: 'n1', step: 'm1', caret: 'b1' });
    owner.send({ t: 'script.select', node: 'n1', step: 'm1', caret: 'b3', lines: ['b3'] });
    expect(await joiner.next('script.selected')).toMatchObject({ by: owner.user, caret: 'b3' });
  });

  test('skips peers that did not negotiate script.presence', async () => {
    const { owner, joiner, roomId } = await roomPair('anyone', ['select']);
    const capable = await connect(['select', 'script.presence']);
    await testRoomJoinSynced(capable, owner, roomId);
    owner.send({ t: 'script.select', node: 'n1', step: 'm1', caret: 'b1', lines: ['b1'] });
    expect(await capable.next('script.selected')).toMatchObject({ by: owner.user, node: 'n1' });
    await Bun.sleep(60);
    expect(joiner.has('script.selected')).toBe(false);
  });

  test('replays active script presence to late joiners and purges on clear or leave', async () => {
    const { owner, joiner, roomId } = await roomPair();
    joiner.send({ t: 'script.select', node: 'n1', step: 'm1', caret: 'b2', lines: ['b2'], editing: 'b2' });
    await owner.next('script.selected');
    const third = await connect();
    await testRoomJoinSynced(third, owner, roomId);
    expect(await third.next('script.selected')).toMatchObject({ by: joiner.user, node: 'n1', editing: 'b2' });

    joiner.send({ t: 'room.leave' });
    await owner.next('member.left');
    const fourth = await connect();
    await testRoomJoinSynced(fourth, owner, roomId);
    await Bun.sleep(60);
    expect(fourth.has('script.selected')).toBe(false);
  });

  test('closes connection as protocol violation on mismatched empty node/step', async () => {
    const { joiner } = await roomPair();
    joiner.send({ t: 'script.select', node: 'n1', step: '', caret: '', lines: [] });
    expect(await joiner.closed()).toBe(CLOSE_CODES.protocolViolation);
  });
});
