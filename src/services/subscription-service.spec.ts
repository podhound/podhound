import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { runMigrations } from "../db/migrations";
import { DeviceService } from "./device-service";
import { SubscriptionService } from "./subscription-service";
import { UserService } from "./user-service";

describe("SubscriptionService", () => {
	let db: Database;
	let subService: SubscriptionService;
	let userId: number;

	beforeEach(() => {
		db = new Database(":memory:");
		runMigrations(db);
		const userService = new UserService(db);
		const user = userService.createUser("subuser", "pass");
		userId = user?.id;
		subService = new SubscriptionService(db);
	});

	it("should return empty list initially", () => {
		const subs = subService.getSubscriptions(userId);
		expect(subs).toEqual([]);
	});

	it("should add subscriptions correctly", () => {
		subService.updateSubscriptions(userId, ["url1", "url2"], []);
		const subs = subService.getSubscriptions(userId);
		expect(subs).toEqual(["url1", "url2"]);
	});

	it("should remove subscriptions correctly", () => {
		subService.updateSubscriptions(userId, ["url1", "url2", "url3"], []);
		subService.updateSubscriptions(userId, [], ["url2"]);
		const subs = subService.getSubscriptions(userId);
		expect(subs).toEqual(["url1", "url3"]);
	});

	it("should return all active subscriptions and no removals when since is 0", () => {
		subService.updateSubscriptions(userId, ["url1", "url2"], []);
		subService.updateSubscriptions(userId, [], ["url2"]);

		const changes = subService.getSubscriptionChanges(userId, 0);
		expect(changes.add).toEqual(["url1"]);
		expect(changes.remove).toEqual([]);
		expect(changes.timestamp).toBeGreaterThan(0);
	});

	it("should return empty deltas when nothing changed since last sync", () => {
		const ts1 = subService.updateSubscriptions(userId, ["url1", "url2"], []);

		const changes = subService.getSubscriptionChanges(userId, ts1);
		expect(changes.add).toEqual([]);
		expect(changes.remove).toEqual([]);
	});

	it("should return only additions and removals after since", () => {
		const ts1 = subService.updateSubscriptions(userId, ["url1", "url2"], []);
		const ts2 = subService.updateSubscriptions(userId, ["url3"], ["url2"]);

		const changes = subService.getSubscriptionChanges(userId, ts1);
		expect(changes.add).toEqual(["url3"]);
		expect(changes.remove).toEqual(["url2"]);
		expect(changes.timestamp).toBeGreaterThanOrEqual(ts2);

		const afterTs2 = subService.getSubscriptionChanges(
			userId,
			changes.timestamp,
		);
		expect(afterTs2.add).toEqual([]);
		expect(afterTs2.remove).toEqual([]);
	});

	it("should not re-emit an already-active subscription when added again", () => {
		const ts1 = subService.updateSubscriptions(userId, ["url1"], []);
		const initial = subService.getSubscriptionChanges(userId, ts1);
		expect(initial.add).toEqual([]);

		subService.updateSubscriptions(userId, ["url1"], []);

		const afterDuplicateAdd = subService.getSubscriptionChanges(
			userId,
			initial.timestamp,
		);
		expect(afterDuplicateAdd.add).toEqual([]);
		expect(afterDuplicateAdd.remove).toEqual([]);
	});

	it("should re-emit a subscription when re-added after removal", () => {
		subService.updateSubscriptions(userId, ["url1"], []);
		const tsRemoved = subService.updateSubscriptions(userId, [], ["url1"]);

		subService.updateSubscriptions(userId, ["url1"], []);

		const changes = subService.getSubscriptionChanges(userId, tsRemoved);
		expect(changes.add).toEqual(["url1"]);
		expect(changes.remove).toEqual([]);
		expect(subService.getSubscriptions(userId)).toEqual(["url1"]);
	});

	it("should ignore removals for unknown subscriptions", () => {
		const ts1 = subService.updateSubscriptions(userId, ["url1"], []);
		subService.updateSubscriptions(userId, [], ["https://never-existed.xml"]);

		const changes = subService.getSubscriptionChanges(userId, ts1);
		expect(changes.add).toEqual([]);
		expect(changes.remove).toEqual([]);
	});

	it("should compute deltas on setSubscriptions without touching unchanged URLs", () => {
		const ts1 = subService.updateSubscriptions(userId, ["url1", "url2"], []);
		subService.setSubscriptions(userId, ["url1", "url3"]);

		const changes = subService.getSubscriptionChanges(userId, ts1);
		expect(changes.add).toEqual(["url3"]);
		expect(changes.remove).toEqual(["url2"]);
		expect(subService.getSubscriptions(userId)).toEqual(["url1", "url3"]);
	});

	it("should backfill existing subscriptions from created_at during migration", () => {
		const legacyDb = new Database(":memory:");
		legacyDb.exec(`
			CREATE TABLE _migrations (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				name TEXT UNIQUE NOT NULL,
				applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
			);
			CREATE TABLE users (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				username TEXT UNIQUE NOT NULL,
				password_hash TEXT NOT NULL,
				created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
				settings TEXT NOT NULL DEFAULT '{}'
			);
			CREATE TABLE subscriptions (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id INTEGER NOT NULL,
				podcast_url TEXT NOT NULL,
				created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
				UNIQUE(user_id, podcast_url)
			);
			INSERT INTO _migrations (name) VALUES ('001_initial_schema.sql'), ('002_user_settings.sql');
			INSERT INTO users (id, username, password_hash) VALUES (1, 'orlyk', 'hash');
			INSERT INTO subscriptions (user_id, podcast_url, created_at)
			VALUES (1, 'https://feeds.feedburner.com/ReasonablySound', '2026-10-17 14:43:37');
		`);

		runMigrations(legacyDb);
		const migratedService = new SubscriptionService(legacyDb);

		const decTimestamp = Math.floor(Date.parse("2026-12-19T00:00:00Z") / 1000);
		const deltaAfter = migratedService.getSubscriptionChanges(1, decTimestamp);
		expect(deltaAfter.add).toEqual([]);
		expect(deltaAfter.remove).toEqual([]);

		const initialSync = migratedService.getSubscriptionChanges(1, 0);
		expect(initialSync.add).toEqual([
			"https://feeds.feedburner.com/ReasonablySound",
		]);
		expect(initialSync.remove).toEqual([]);
	});

	it("should exclude soft-deleted subscriptions from DeviceService counts", () => {
		const deviceService = new DeviceService(db);
		deviceService.saveDevice(userId, "pixel9a", "Pixel 9a", "mobile");

		subService.updateSubscriptions(userId, ["url1", "url2"], []);
		subService.updateSubscriptions(userId, [], ["url2"]);

		const devices = deviceService.getDevices(userId);
		expect(devices).toHaveLength(1);
		expect(devices[0]?.subscriptions).toBe(1);
	});

	it("should exclude soft-deleted subscriptions from default DeviceService fallback count", () => {
		const deviceService = new DeviceService(db);

		subService.updateSubscriptions(userId, ["url1", "url2"], []);
		subService.updateSubscriptions(userId, [], ["url2"]);

		const devices = deviceService.getDevices(userId);
		expect(devices).toHaveLength(1);
		expect(devices[0]?.subscriptions).toBe(1);
	});

	it("should preserve timestamp monotonicity across restarts when DB max updated_at is ahead of wall clock", () => {
		const futureTs = Math.floor(Date.now() / 1000) + 10;
		db.prepare(
			"INSERT INTO subscriptions (user_id, podcast_url, is_deleted, updated_at) VALUES (?, ?, 0, ?)",
		).run(userId, "url1", futureTs);

		const restartedService = new SubscriptionService(db);

		const beforeWrite = restartedService.getSubscriptionChanges(
			userId,
			futureTs,
		);
		expect(beforeWrite.add).toEqual([]);
		expect(beforeWrite.timestamp).toBeGreaterThanOrEqual(futureTs);

		const tsNew = restartedService.updateSubscriptions(userId, ["url2"], []);
		expect(tsNew).toBeGreaterThan(futureTs);

		const afterWrite = restartedService.getSubscriptionChanges(
			userId,
			futureTs,
		);
		expect(afterWrite.add).toEqual(["url2"]);
	});

	it("should include tombstone updated_at in initial sync timestamp after restart", () => {
		const futureTs = Math.floor(Date.now() / 1000) + 10;
		db.prepare(
			"INSERT INTO subscriptions (user_id, podcast_url, is_deleted, updated_at) VALUES (?, ?, 1, ?)",
		).run(userId, "deleted-url", futureTs);

		const restartedService = new SubscriptionService(db);

		const initial = restartedService.getSubscriptionChanges(userId, 0);
		expect(initial.add).toEqual([]);
		expect(initial.remove).toEqual([]);
		expect(initial.timestamp).toBeGreaterThanOrEqual(futureTs);

		const followUp = restartedService.getSubscriptionChanges(
			userId,
			initial.timestamp,
		);
		expect(followUp.remove).toEqual([]);
	});

	it("should advance timestamp after a no-op write in the same second", () => {
		const pastTs = Math.floor(Date.now() / 1000) - 60;
		db.prepare(
			"INSERT INTO subscriptions (user_id, podcast_url, is_deleted, updated_at) VALUES (?, ?, 0, ?)",
		).run(userId, "url1", pastTs);

		const freshService = new SubscriptionService(db);
		const tsNoOp = freshService.updateSubscriptions(userId, ["url1"], []);
		const tsNew = freshService.updateSubscriptions(userId, ["url2"], []);

		expect(tsNew).toBeGreaterThan(tsNoOp);
		const delta = freshService.getSubscriptionChanges(userId, tsNoOp);
		expect(delta.add).toEqual(["url2"]);
	});

	it("should not emit phantom removals when the same URL is in both add and remove", () => {
		const ts1 = subService.updateSubscriptions(userId, ["active-url"], []);

		// Unknown URL in both add and remove -> no-op
		subService.updateSubscriptions(userId, ["ghost-url"], ["ghost-url"]);
		const afterGhost = subService.getSubscriptionChanges(userId, ts1);
		expect(afterGhost.add).toEqual([]);
		expect(afterGhost.remove).toEqual([]);

		// Active URL in both add and remove -> remove wins
		const tsRemoved = subService.updateSubscriptions(
			userId,
			["active-url"],
			["active-url"],
		);
		const afterRemove = subService.getSubscriptionChanges(
			userId,
			afterGhost.timestamp,
		);
		expect(afterRemove.add).toEqual([]);
		expect(afterRemove.remove).toEqual(["active-url"]);

		// Already-deleted URL in both add and remove -> no-op (no re-broadcast)
		subService.updateSubscriptions(userId, ["active-url"], ["active-url"]);
		const afterRepeat = subService.getSubscriptionChanges(userId, tsRemoved);
		expect(afterRepeat.add).toEqual([]);
		expect(afterRepeat.remove).toEqual([]);
	});

	it("should not miss writes after restart and backward clock jump following GET ?since=", () => {
		const nowSpy = spyOn(Date, "now");
		try {
			nowSpy.mockReturnValue(1_700_001_000 * 1000);
			const ts1 = subService.updateSubscriptions(userId, ["url1"], []);

			// Read-only GET at a later wall clock time
			nowSpy.mockReturnValue(1_700_002_000 * 1000);
			const beforeRestart = subService.getSubscriptionChanges(userId, ts1);
			expect(beforeRestart.add).toEqual([]);

			// Server restarts and system clock jumps backward
			const restartedService = new SubscriptionService(db);
			nowSpy.mockReturnValue(1_700_001_500 * 1000);
			const tsNew = restartedService.updateSubscriptions(userId, ["url2"], []);

			expect(tsNew).toBeGreaterThan(beforeRestart.timestamp);
			const delta = restartedService.getSubscriptionChanges(
				userId,
				beforeRestart.timestamp,
			);
			expect(delta.add).toEqual(["url2"]);
		} finally {
			nowSpy.mockRestore();
		}
	});

	it("should not miss writes after restart and backward clock jump on an empty account", () => {
		const nowSpy = spyOn(Date, "now");
		try {
			nowSpy.mockReturnValue(1_700_002_000 * 1000);
			const beforeRestart = subService.getSubscriptionChanges(userId, 0);
			expect(beforeRestart.add).toEqual([]);

			const restartedService = new SubscriptionService(db);
			nowSpy.mockReturnValue(1_700_001_500 * 1000);
			restartedService.updateSubscriptions(userId, ["url1"], []);

			const delta = restartedService.getSubscriptionChanges(
				userId,
				beforeRestart.timestamp,
			);
			expect(delta.add).toEqual(["url1"]);
		} finally {
			nowSpy.mockRestore();
		}
	});

	it("should not miss writes after restart and backward clock jump following a no-op write", () => {
		const nowSpy = spyOn(Date, "now");
		try {
			nowSpy.mockReturnValue(1_700_001_000 * 1000);
			subService.updateSubscriptions(userId, ["url1"], []);

			nowSpy.mockReturnValue(1_700_002_000 * 1000);
			const tsNoOp = subService.updateSubscriptions(userId, ["url1"], []);

			const restartedService = new SubscriptionService(db);
			nowSpy.mockReturnValue(1_700_001_500 * 1000);
			const tsNew = restartedService.updateSubscriptions(userId, ["url2"], []);

			expect(tsNew).toBeGreaterThan(tsNoOp);
			const delta = restartedService.getSubscriptionChanges(userId, tsNoOp);
			expect(delta.add).toEqual(["url2"]);
		} finally {
			nowSpy.mockRestore();
		}
	});
});
