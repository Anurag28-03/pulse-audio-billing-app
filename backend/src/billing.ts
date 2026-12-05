import Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';
import { CallRecord, User } from './db';

export interface CallSnapshot {
  call_id: string;
  listener_id: string;
  listener_name: string;
  status: 'active' | 'ended';
  elapsed_seconds: number;
  minutes_billed: number;
  remaining_balance: number;
  end_reason: string | null;
}

export class BillingService {
  constructor(private db: Database.Database) {}

  startCall(callerId: string, listenerId: string, nowMs = Date.now()): CallSnapshot {
    const tx = this.db.transaction((): CallSnapshot => {
      const existingActive = this.db
        .prepare(`SELECT * FROM calls WHERE caller_id = ? AND status = 'active' LIMIT 1`)
        .get(callerId) as CallRecord | undefined;

      if (existingActive) {
        return this.syncCallInternal(existingActive.id, nowMs);
      }

      const caller = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(callerId) as User | undefined;
      if (!caller) throw new Error('CALLER_NOT_FOUND');

      const listener = this.db
        .prepare(`SELECT * FROM users WHERE id = ? AND role = 'listener'`)
        .get(listenerId) as User | undefined;
      if (!listener) throw new Error('LISTENER_NOT_FOUND');

      if (caller.balance < 1) {
        throw new Error('INSUFFICIENT_BALANCE');
      }

      const callId = uuidv4();
      this.db
        .prepare(
          `INSERT INTO calls (id, caller_id, listener_id, status, started_at_ms, minutes_billed)
           VALUES (?, ?, ?, 'active', ?, 0)`
        )
        .run(callId, callerId, listenerId, nowMs);

      this.billStartedMinutes(callId, callerId, 1, nowMs);

      return this.buildSnapshot(callId, nowMs);
    });

    return tx();
  }

  heartbeat(callId: string, callerId: string, nowMs = Date.now()): CallSnapshot {
    const tx = this.db.transaction((): CallSnapshot => {
      const call = this.db
        .prepare(`SELECT * FROM calls WHERE id = ? AND caller_id = ?`)
        .get(callId, callerId) as CallRecord | undefined;

      if (!call) throw new Error('CALL_NOT_FOUND');
      return this.syncCallInternal(callId, nowMs);
    });

    return tx();
  }

  endCall(callId: string, callerId: string, nowMs = Date.now()): CallSnapshot {
    const tx = this.db.transaction((): CallSnapshot => {
      const call = this.db
        .prepare(`SELECT * FROM calls WHERE id = ? AND caller_id = ?`)
        .get(callId, callerId) as CallRecord | undefined;

      if (!call) throw new Error('CALL_NOT_FOUND');

      if (call.status === 'active') {
        this.syncCallInternal(callId, nowMs);

        const refreshed = this.db.prepare(`SELECT * FROM calls WHERE id = ?`).get(callId) as CallRecord;
        if (refreshed.status === 'active') {
          this.db
            .prepare(`UPDATE calls SET status = 'ended', ended_at_ms = ?, end_reason = 'caller_hangup' WHERE id = ?`)
            .run(nowMs, callId);
        }
      }

      return this.buildSnapshot(callId, nowMs);
    });

    return tx();
  }

  private syncCallInternal(callId: string, nowMs: number): CallSnapshot {
    const call = this.db.prepare(`SELECT * FROM calls WHERE id = ?`).get(callId) as CallRecord;
    if (call.status === 'ended') {
      return this.buildSnapshot(callId, nowMs);
    }

    const elapsedMs = Math.max(0, nowMs - call.started_at_ms);
    const elapsedSeconds = Math.floor(elapsedMs / 1000);
    const targetStartedMinutes = Math.floor(elapsedSeconds / 60) + 1;

    this.billStartedMinutes(callId, call.caller_id, targetStartedMinutes, nowMs);
    return this.buildSnapshot(callId, nowMs);
  }

  private billStartedMinutes(callId: string, callerId: string, targetMinutes: number, nowMs: number) {
    const call = this.db.prepare(`SELECT * FROM calls WHERE id = ?`).get(callId) as CallRecord;
    if (call.status === 'ended') return;

    for (let m = call.minutes_billed + 1; m <= targetMinutes; m++) {
      const caller = this.db.prepare(`SELECT balance FROM users WHERE id = ?`).get(callerId) as { balance: number };

      if (caller.balance < 1) {
        this.db
          .prepare(`UPDATE calls SET status = 'ended', ended_at_ms = ?, end_reason = 'zero_balance' WHERE id = ?`)
          .run(nowMs, callId);
        return;
      }

      const insertCharge = this.db
        .prepare(
          `INSERT OR IGNORE INTO call_charges (call_id, minute_index, amount, created_at_ms)
           VALUES (?, ?, 1, ?)`
        )
        .run(callId, m, nowMs);

      if (insertCharge.changes === 1) {
        this.db.prepare(`UPDATE users SET balance = balance - 1 WHERE id = ?`).run(callerId);
        this.db.prepare(`UPDATE calls SET minutes_billed = ? WHERE id = ?`).run(m, callId);
      }
    }
  }

  private buildSnapshot(callId: string, nowMs: number): CallSnapshot {
    const call = this.db.prepare(`SELECT * FROM calls WHERE id = ?`).get(callId) as CallRecord;
    const caller = this.db.prepare(`SELECT balance FROM users WHERE id = ?`).get(call.caller_id) as { balance: number };
    const listener = this.db.prepare(`SELECT name FROM users WHERE id = ?`).get(call.listener_id) as { name: string };

    const effectiveEndMs = call.status === 'ended' && call.ended_at_ms !== null ? call.ended_at_ms : nowMs;
    const elapsedSeconds = Math.max(0, Math.floor((effectiveEndMs - call.started_at_ms) / 1000));

    return {
      call_id: call.id,
      listener_id: call.listener_id,
      listener_name: listener.name,
      status: call.status,
      elapsed_seconds: elapsedSeconds,
      minutes_billed: call.minutes_billed,
      remaining_balance: caller.balance,
      end_reason: call.end_reason,
    };
  }
}
