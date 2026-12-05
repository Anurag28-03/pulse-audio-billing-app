# Design Decisions & Engineering Notes

## Key Design Decisions
1. **Debit First Minute on Connect (`started_at_ms` anchored):**
   - When `POST /calls` succeeds, minute 1 (`₹1`) is immediately debited inside a SQLite transaction, and `started_at_ms` is recorded on the server.
   - Elapsed started minutes are computed strictly from server wall-clock time: `Math.floor(elapsedSeconds / 60) + 1` (so `0–59s` = 1 min / `₹1`, `60–119s` = 2 min / `₹2`, `61s` = `₹2`).
2. **Idempotent Per-Minute Ledger (`call_charges`):**
   - Rather than blindly subtracting `₹1` on every heartbeat, each started minute is recorded in `call_charges(call_id, minute_index)` with a `UNIQUE(call_id, minute_index)` constraint inside a single transaction.
   - Multiple heartbeats within the same 60-second window hit `INSERT OR IGNORE`, resulting in `changes === 0` and zero duplicate debits.
3. **Zero-Balance Auto-Termination:**
   - When a heartbeat advances into a new started minute `m` and `caller.balance < 1`, the server transitions the call to `status = 'ended'` (`end_reason = 'zero_balance'`) without inserting a charge row or allowing negative balances.
4. **Double-Tap Safety:**
   - Client side: `useRef` mutex lock (`startCallLock`) plus disabled button state blocks rapid double taps before React re-renders.
   - Server side: `startCall` checks for an existing `active` call for `caller_id` inside the transaction and returns the existing call snapshot instead of creating a duplicate call or double-charging minute 1.
5. **Dev Clock Offset (`POST /dev/advance-time`):**
   - Gated behind `NODE_ENV !== 'production'`, advances `devTimeOffsetMs` and triggers an immediate server heartbeat sync so multi-minute billing and zero-balance auto-end can be demonstrated in seconds without altering production billing logic.

## One Thing the AI Got Wrong That Was Fixed by Hand
- **Initial AI draft bug:** The initial heartbeat handler incremented a counter (`heartbeats_received`) and charged `₹1` every 4th heartbeat (`heartbeats % 4 === 0`). If a mobile client suffered network jitter, background throttling, or sent a duplicate retry heartbeat at `t=16s`, billing drifted from actual elapsed call duration and could double-charge within the same minute.
- **Manual fix:** Replaced heartbeat-count billing with server-timestamp elapsed-minute calculation (`Math.floor((nowMs - started_at_ms) / 60000) + 1`) backed by the `UNIQUE(call_id, minute_index)` ledger table so heartbeats act purely as liveness/sync triggers rather than billing increments.
