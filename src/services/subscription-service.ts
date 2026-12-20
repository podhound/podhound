import type { Database, Statement } from "bun:sqlite";

export interface SubscriptionChanges {
	add: string[];
	remove: string[];
	timestamp: number;
}

export class SubscriptionService {
	private getSubscriptionsStmt: Statement;
	private getChangesSinceStmt: Statement;
	private getMaxUpdatedAtStmt: Statement;
	private upsertSubscriptionStmt: Statement;
	private softDeleteSingleSubscriptionStmt: Statement;
	private lastTimestampByUser = new Map<number, number>();

	constructor(private db: Database) {
		this.getSubscriptionsStmt = this.db.prepare(
			"SELECT podcast_url FROM subscriptions WHERE user_id = ? AND is_deleted = 0 ORDER BY id ASC",
		);
		this.getChangesSinceStmt = this.db.prepare(
			"SELECT podcast_url, is_deleted, updated_at FROM subscriptions WHERE user_id = ? AND updated_at > ? ORDER BY id ASC",
		);
		this.getMaxUpdatedAtStmt = this.db.prepare(
			"SELECT MAX(updated_at) as max_updated_at FROM subscriptions WHERE user_id = ?",
		);
		this.upsertSubscriptionStmt = this.db.prepare(
			`INSERT INTO subscriptions (user_id, podcast_url, is_deleted, updated_at)
			 VALUES (?, ?, 0, ?)
			 ON CONFLICT(user_id, podcast_url) DO UPDATE SET
			   is_deleted = 0,
			   updated_at = excluded.updated_at
			 WHERE subscriptions.is_deleted = 1`,
		);
		this.softDeleteSingleSubscriptionStmt = this.db.prepare(
			"UPDATE subscriptions SET is_deleted = 1, updated_at = ? WHERE user_id = ? AND podcast_url = ? AND is_deleted = 0",
		);
	}

	private getLastTimestamp(userId: number): number {
		const cached = this.lastTimestampByUser.get(userId);
		if (cached !== undefined) {
			return cached;
		}
		const row = this.getMaxUpdatedAtStmt.get(userId) as {
			max_updated_at: number | null;
		} | null;
		const persisted = row?.max_updated_at ?? 0;
		if (persisted > 0) {
			this.lastTimestampByUser.set(userId, persisted);
		}
		return persisted;
	}

	private getWriteTimestamp(userId: number): {
		now: number;
		prev: number;
		writeTs: number;
	} {
		const now = Math.floor(Date.now() / 1000);
		const prev = this.getLastTimestamp(userId);
		// Advance by 1s on same-second collisions so clients polling with `since` see subsequent writes.
		const writeTs = now > prev ? now : prev + 1;
		return { now, prev, writeTs };
	}

	public getSubscriptions(userId: number): string[] {
		const rows = this.getSubscriptionsStmt.all(userId) as {
			podcast_url: string;
		}[];
		return rows.map((r) => r.podcast_url);
	}

	public getSubscriptionChanges(
		userId: number,
		since: number,
	): SubscriptionChanges {
		const now = Math.floor(Date.now() / 1000);
		const prev = this.getLastTimestamp(userId);

		if (!Number.isFinite(since) || since <= 0) {
			const add = this.getSubscriptions(userId);
			const timestamp = Math.max(now, prev);
			this.lastTimestampByUser.set(userId, timestamp);
			return { add, remove: [], timestamp };
		}

		const rows = this.getChangesSinceStmt.all(userId, since) as {
			podcast_url: string;
			is_deleted: number;
			updated_at: number;
		}[];

		const add: string[] = [];
		const remove: string[] = [];
		let maxUpdatedAt = 0;

		for (const row of rows) {
			if (row.updated_at > maxUpdatedAt) {
				maxUpdatedAt = row.updated_at;
			}
			if (row.is_deleted === 1) {
				remove.push(row.podcast_url);
			} else {
				add.push(row.podcast_url);
			}
		}

		const timestamp = Math.max(now, prev, maxUpdatedAt);
		this.lastTimestampByUser.set(userId, timestamp);
		return { add, remove, timestamp };
	}

	public setSubscriptions(userId: number, urls: string[]): number {
		const targetUrls = new Set(
			urls.filter((url) => typeof url === "string" && url.length > 0),
		);
		return this.db.transaction(() => {
			const { now, prev, writeTs } = this.getWriteTimestamp(userId);
			let changed = false;

			for (const url of this.getSubscriptions(userId)) {
				if (!targetUrls.has(url)) {
					const res = this.softDeleteSingleSubscriptionStmt.run(
						writeTs,
						userId,
						url,
					);
					if (res.changes > 0) {
						changed = true;
					}
				}
			}

			for (const url of targetUrls) {
				const res = this.upsertSubscriptionStmt.run(userId, url, writeTs);
				if (res.changes > 0) {
					changed = true;
				}
			}

			const timestamp = changed ? writeTs : Math.max(now, prev);
			this.lastTimestampByUser.set(userId, timestamp);
			return timestamp;
		})();
	}

	public updateSubscriptions(
		userId: number,
		addList: string[],
		removeList: string[],
	): number {
		const removeSet = new Set(
			removeList.filter((url) => typeof url === "string" && url.length > 0),
		);
		return this.db.transaction(() => {
			const { now, prev, writeTs } = this.getWriteTimestamp(userId);
			let changed = false;

			for (const url of addList) {
				if (typeof url === "string" && url.length > 0 && !removeSet.has(url)) {
					const res = this.upsertSubscriptionStmt.run(userId, url, writeTs);
					if (res.changes > 0) {
						changed = true;
					}
				}
			}

			for (const url of removeSet) {
				const res = this.softDeleteSingleSubscriptionStmt.run(
					writeTs,
					userId,
					url,
				);
				if (res.changes > 0) {
					changed = true;
				}
			}

			const timestamp = changed ? writeTs : Math.max(now, prev);
			this.lastTimestampByUser.set(userId, timestamp);
			return timestamp;
		})();
	}
}
