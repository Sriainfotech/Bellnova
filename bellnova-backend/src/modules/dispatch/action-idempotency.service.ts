import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';

const KEY_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

export interface IdempotentRun {
  actorUserId: string;
  key: string | undefined;
  action: string;
  /** The booking the action is about. Settlement actions have none and use `subjectId`. */
  bookingId?: string | null;
  /** What else an action can be about (a settlement cycle or batch). One of the two is required. */
  subjectId?: string | null;
  /** What the caller asked for (reason, vehicle...). The same key with other content is refused. */
  payload: unknown;
}

/**
 * Makes a dispatcher's state-changing action safe to repeat (Milestone 7c).
 *
 *  - First call with a key: claim the key, run the action, store its response.
 *  - Same key, same request, finished: return the stored response; nothing runs again.
 *  - Same key, different request: 409 (a key identifies ONE intention).
 *  - Same key still running: 409 "in progress" (try again shortly with the same key).
 *  - The action FAILED: the claim is released, so the same key may be tried again.
 *  - No key: the action simply runs (clients that may retry must send one).
 */
@Injectable()
export class ActionIdempotencyService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async run<T>(
    options: IdempotentRun,
    action: () => Promise<T>,
  ): Promise<{ value: T; replayed: boolean }> {
    if (options.key === undefined) return { value: await action(), replayed: false };
    if (!KEY_PATTERN.test(options.key)) {
      throw new BadRequestException(
        'Idempotency-Key must be 8 to 128 characters: letters, digits, dot, underscore or dash',
      );
    }
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          action: options.action,
          bookingId: options.bookingId ?? undefined,
          s: options.subjectId ?? undefined,
          p: options.payload,
        }),
      )
      .digest('hex');

    const claimed = await this.dataSource.query<{ id: string }[]>(
      `INSERT INTO idempotent_actions (actor_user_id, idempotency_key, action, booking_id, subject_id, request_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (actor_user_id, idempotency_key) DO NOTHING
       RETURNING id`,
      [
        options.actorUserId,
        options.key,
        options.action,
        options.bookingId ?? null,
        options.subjectId ?? null,
        hash,
      ],
    );

    if (claimed.length === 0) {
      const [existing] = await this.dataSource.query<
        { request_hash: string; response: T | null; completed_at: Date | null }[]
      >(
        `SELECT request_hash, response, completed_at FROM idempotent_actions
          WHERE actor_user_id = $1 AND idempotency_key = $2`,
        [options.actorUserId, options.key],
      );
      if (!existing) return this.run(options, action); // released between the two statements: try again
      if (existing.request_hash !== hash) {
        throw new ConflictException(
          'This Idempotency-Key was already used for a different request',
        );
      }
      if (existing.completed_at === null) {
        throw new ConflictException(
          'A request with this Idempotency-Key is still being processed; retry in a moment with the same key',
        );
      }
      return { value: existing.response as T, replayed: true };
    }

    const claimId = claimed[0]?.id;
    try {
      const value = await action();
      await this.dataSource.query(
        `UPDATE idempotent_actions SET response = $2::jsonb, completed_at = now() WHERE id = $1`,
        [claimId, JSON.stringify(value ?? null)],
      );
      return { value, replayed: false };
    } catch (error) {
      await this.dataSource.query(`DELETE FROM idempotent_actions WHERE id = $1`, [claimId]);
      throw error;
    }
  }
}
