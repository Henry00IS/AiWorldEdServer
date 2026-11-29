/** Schema and capability checks for Solid Script editor presence messages. */
import { describe, expect, test } from 'bun:test';
import { protocolMessageDecode } from '../../../src/protocol/protocol_message_decoder.ts';
import {
  PROTOCOL_CAPABILITIES,
  PROTOCOL_VERSION_MAXIMUM,
  PROTOCOL_VERSION_MINIMUM,
} from '../../../src/shared/protocol_versioning.ts';

describe('script.presence protocol schema', () => {
  test('adds script.presence capability without bumping protocol version', () => {
    expect(PROTOCOL_VERSION_MINIMUM).toBe(3);
    expect(PROTOCOL_VERSION_MAXIMUM).toBe(3);
    expect(PROTOCOL_CAPABILITIES).toContain('script.presence');
  });

  test('accepts valid script.select payloads including editing and clear', () => {
    const valid = protocolMessageDecode(
      '{"t":"script.select","node":"b.0123456789abcdef","step":"m1","caret":"b1","lines":["b1","b2"],"editing":"b1"}',
    );
    expect(valid.ok).toBe(true);
    const clear = protocolMessageDecode('{"t":"script.select","node":"","step":"","caret":"","lines":[]}');
    expect(clear.ok).toBe(true);
  });

  test('rejects unknown keys, invalid ids, and over-limit line lists', () => {
    const extra = protocolMessageDecode(
      '{"t":"script.select","node":"n1","step":"m1","caret":"b1","lines":["b1"],"extra":1}',
    );
    expect(extra.ok).toBe(false);
    const badId = protocolMessageDecode(
      '{"t":"script.select","node":"bad id","step":"m1","caret":"b1","lines":["b1"]}',
    );
    expect(badId.ok).toBe(false);
    const many = Array.from({ length: 65 }, (_, index) => `b${index}`);
    const overLimit = protocolMessageDecode(
      JSON.stringify({ t: 'script.select', node: 'n1', step: 'm1', caret: 'b1', lines: many }),
    );
    expect(overLimit.ok).toBe(false);
  });
});
