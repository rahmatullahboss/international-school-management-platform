import { describe, expect, it } from 'vitest';
import { summarizeBoardingCapacity, type BoardingRoomDraft } from './school-boarding-capacity';

const room = (
  code: string,
  beds: number,
  occupied = 0,
  reserved = 0,
  outOfService = 0,
): BoardingRoomDraft => ({ code, beds, occupied, reserved, outOfService });

describe('S11 optional hostel room/bed capacity planner, no resident data', () => {
  it('returns empty plan without inventing room allocations', () => {
    expect(summarizeBoardingCapacity([])).toEqual({
      rooms: 0,
      beds: 0,
      occupied: 0,
      reserved: 0,
      outOfService: 0,
      available: 0,
      fullRooms: 0,
    });
  });

  it('distinguishes occupied, reserved and out-of-service beds', () => {
    expect(summarizeBoardingCapacity([room('A-01', 6, 2, 1, 1), room('A-02', 4, 4)])).toEqual({
      rooms: 2,
      beds: 10,
      occupied: 6,
      reserved: 1,
      outOfService: 1,
      available: 2,
      fullRooms: 1,
    });
  });

  it('does not overcount maintenance or reserved beds as available', () => {
    const x = summarizeBoardingCapacity([room('X-1', 10, 5, 3, 2)]);
    expect(x.available).toBe(0);
    expect(x.fullRooms).toBe(1);
  });

  it('rejects more than 50 rooms and invalid capacity or occupied counts', () => {
    expect(() =>
      summarizeBoardingCapacity(Array.from({ length: 51 }, (_, i) => room('X-' + i, 1))),
    ).toThrow();
    for (const item of [
      room('X', 0),
      room('X', 51),
      room('X', 2.5),
      room('X', Number.NaN),
      room('X', 3, -1),
      room('X', 3, 1.5),
      room('X', 3, 4),
      room('X', 3, 2, 2),
      room('X', 3, 1, 1, 2),
      room('X', 3, 1, 0, Number.POSITIVE_INFINITY),
    ])
      expect(() => summarizeBoardingCapacity([item])).toThrow();
  });

  it('rejects duplicate case-insensitive codes and unsafe room names', () => {
    expect(() => summarizeBoardingCapacity([room('ROOM-1', 2), room('room-1', 2)])).toThrow();
    for (const code of [
      '../bed',
      'ভবন A',
      'Room A',
      'building@example.com',
      'a\n',
      '',
      'x'.repeat(21),
    ])
      expect(() => summarizeBoardingCapacity([room(code, 1)])).toThrow();
  });

  it('does not accidentally add identity, meals, billing, or occupancy history', () => {
    const summary = summarizeBoardingCapacity([room('A-01', 8, 2)]);
    expect(JSON.stringify(summary)).not.toMatch(
      /studentId|resident|guardian|gender|meal|invoice|fee|payment/iu,
    );
    expect(summary.available).toBe(6);
  });

  it('does not mutate caller rooms or produce indirect occupancy writes', () => {
    const list = [room('A-01', 10, 1, 2, 3), room('B-01', 10, 1, 1)];
    const before = structuredClone(list);
    expect(summarizeBoardingCapacity(list).available).toBe(12);
    expect(list).toEqual(before);
  });
});
