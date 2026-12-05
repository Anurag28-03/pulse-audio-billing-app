import { describe, it, expect, beforeEach } from 'vitest';
import { createDatabase } from './db';
import { BillingService } from './billing';
import Database from 'better-sqlite3';

describe('Pulse Per-Minute Billing Engine', () => {
  let db: Database.Database;
  let billing: BillingService;

  beforeEach(() => {
    db = createDatabase(':memory:');
    billing = new BillingService(db);
  });

  it('1. Double heartbeat in the same minute results in only one charge', () => {
    db.prepare(`UPDATE users SET balance = 5 WHERE id = 'caller-1'`).run();

    const t0 = 1_700_000_000_000;
    const started = billing.startCall('caller-1', 'listener-1', t0);
    expect(started.minutes_billed).toBe(1);
    expect(started.remaining_balance).toBe(4);
    expect(started.status).toBe('active');

    const hb1 = billing.heartbeat(started.call_id, 'caller-1', t0 + 15_000);
    expect(hb1.minutes_billed).toBe(1);
    expect(hb1.remaining_balance).toBe(4);

    const hb2 = billing.heartbeat(started.call_id, 'caller-1', t0 + 30_000);
    expect(hb2.minutes_billed).toBe(1);
    expect(hb2.remaining_balance).toBe(4);

    const hb61 = billing.heartbeat(started.call_id, 'caller-1', t0 + 61_000);
    expect(hb61.minutes_billed).toBe(2);
    expect(hb61.remaining_balance).toBe(3);

    const hb62 = billing.heartbeat(started.call_id, 'caller-1', t0 + 62_000);
    expect(hb62.minutes_billed).toBe(2);
    expect(hb62.remaining_balance).toBe(3);
  });

  it('2. Call auto-ends at zero balance with no extra debit', () => {
    db.prepare(`UPDATE users SET balance = 2 WHERE id = 'caller-1'`).run();

    const t0 = 1_700_000_000_000;
    const started = billing.startCall('caller-1', 'listener-1', t0);
    expect(started.remaining_balance).toBe(1);

    const hb60 = billing.heartbeat(started.call_id, 'caller-1', t0 + 60_000);
    expect(hb60.minutes_billed).toBe(2);
    expect(hb60.remaining_balance).toBe(0);
    expect(hb60.status).toBe('active');

    const hb120 = billing.heartbeat(started.call_id, 'caller-1', t0 + 120_000);
    expect(hb120.status).toBe('ended');
    expect(hb120.end_reason).toBe('zero_balance');
    expect(hb120.minutes_billed).toBe(2);
    expect(hb120.remaining_balance).toBe(0);

    const hb135 = billing.heartbeat(started.call_id, 'caller-1', t0 + 135_000);
    expect(hb135.status).toBe('ended');
    expect(hb135.remaining_balance).toBe(0);
  });

  it('prevents double-tap startCall from opening two calls or double-charging minute 1', () => {
    db.prepare(`UPDATE users SET balance = 5 WHERE id = 'caller-1'`).run();
    const t0 = 1_700_000_000_000;

    const firstTap = billing.startCall('caller-1', 'listener-1', t0);
    const secondTap = billing.startCall('caller-1', 'listener-1', t0 + 200);

    expect(secondTap.call_id).toBe(firstTap.call_id);
    expect(secondTap.minutes_billed).toBe(1);
    expect(secondTap.remaining_balance).toBe(4);
  });
});
