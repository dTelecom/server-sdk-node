import { afterEach, describe, expect, it, vi } from 'vitest';
import { RTCEngine } from '../src/engine';
import { SignalResponse } from '../src/proto/signal';
import { Room } from '../src/room';
import { SignalClient } from '../src/signal';

// Encoded with protoc --encode=livekit.SignalResponse against dTelecom v1.0.23.
// ParticipantInfo.name is field 9 in both v1.0.22 and v1.0.23. The server may
// also send Room.key (11), ParticipantInfo.relayed (14) and media RTT (15).
const join = Buffer.from(
  '0a360a0b0a03524d315a04726f6f6d120f0a035041321203616e6e4a03416e6e' +
  '1a160a035041311203626f624a06526f626572747001782a', 'hex',
);
const rename = Buffer.from('2a1b0a190a035041311203626f624a05426f626279620265757001782a', 'hex');
const unnamed = Buffer.from('2a0c0a0a0a035041311203626f62', 'hex');

afterEach(() => vi.restoreAllMocks());

describe('participant names on the wire', () => {
  it('decodes local and remote names alongside optional server fields', () => {
    const response = SignalResponse.decode(join).join!;
    expect(response.room?.sid).toBe('RM1');
    expect(response.participant).toMatchObject({ sid: 'PA2', identity: 'ann', name: 'Ann' });
    expect(response.otherParticipants[0]).toMatchObject({ sid: 'PA1', identity: 'bob', name: 'Robert' });
    expect(SignalResponse.decode(rename).update!.participants[0]).toMatchObject({
      identity: 'bob', name: 'Bobby', region: 'eu',
    });
  });

  it('ignores unknown field 7 even when it contains a string', () => {
    // SignalResponse.update.participants[0] with only field 7 set to "x".
    const update = SignalResponse.decode(Buffer.from('2a050a033a0178', 'hex')).update!;
    expect(update.participants[0].name).toBe('');
  });

  it('updates and clears the display name without changing the participant identity', async () => {
    vi.spyOn(RTCEngine.prototype, 'connect').mockResolvedValue(SignalResponse.decode(join).join!);
    const room = new Room();
    await room.connect('wss://room.example', 'test');
    try {
      expect(room.localParticipant.name).toBe('Ann');
      const peer = room.getParticipantByIdentity('bob')!;
      expect(peer.name).toBe('Robert');
      room['engine'].signal.emit('participantUpdate', SignalResponse.decode(rename).update!);
      expect(peer.name).toBe('Bobby');
      expect(room.getParticipant('PA1')).toBe(peer);
      room['engine'].signal.emit('participantUpdate', SignalResponse.decode(unnamed).update!);
      expect(peer.name).toBe('');
      expect(room.getParticipantByIdentity('bob')).toBe(peer);
    } finally {
      await room.disconnect();
    }
  });

  it('keeps signaling latency independent of participant media RTT', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1010);
    const signal = new SignalClient();
    signal['handleResponse']({ pongResp: { lastPingTimestamp: 1000, timestamp: 1005 } });
    signal['handleResponse'](SignalResponse.decode(rename)); // media RTT 42 ms
    expect(signal['rtt']).toBe(10);
  });
});
