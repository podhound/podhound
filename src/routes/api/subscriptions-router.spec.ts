import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { SubscriptionService } from "../../services";
import type { User } from "../../types";
import type { ApiAuthenticator } from "./authenticator";
import { SubscriptionsApiRouter } from "./subscriptions-router";

describe("SubscriptionsApiRouter", () => {
	let authenticatorMock: ApiAuthenticator;
	let subServiceMock: SubscriptionService;
	let router: SubscriptionsApiRouter;
	const mockUser: User = { id: 1, username: "alex", password_hash: "hash" };

	beforeEach(() => {
		authenticatorMock = {
			withAuth: mock((_req, _user, handler) => handler(mockUser)),
		} as unknown as ApiAuthenticator;

		subServiceMock = {
			getSubscriptions: mock(() => ["http://feed.xml"]),
			getSubscriptionChanges: mock(() => ({
				add: ["http://new.xml"],
				remove: ["http://old.xml"],
				timestamp: 1700000100,
			})),
			setSubscriptions: mock(() => 1700000200),
			updateSubscriptions: mock(() => 1700000300),
		} as unknown as SubscriptionService;

		router = new SubscriptionsApiRouter(authenticatorMock, subServiceMock);
	});

	it("should return 404 for invalid parts", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device/extra",
		);
		const res = await router.handle(req, ["alex", "device", "extra"]);
		expect(res.status).toBe(404);
	});

	it("should return subscriptions list on GET without since", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device.json",
			{ method: "GET" },
		);
		const res = await router.handle(req, ["alex", "device.json"]);

		expect(res.status).toBe(200);
		const data = await res.json();
		expect(data).toEqual(["http://feed.xml"]);
	});

	it("should return subscription deltas on GET with since", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device.json?since=1700000000",
			{ method: "GET" },
		);
		const res = await router.handle(req, ["alex", "device.json"]);

		expect(res.status).toBe(200);
		expect(subServiceMock.getSubscriptionChanges).toHaveBeenCalledWith(
			1,
			1700000000,
		);
		const data = await res.json();
		expect(data).toEqual({
			add: ["http://new.xml"],
			remove: ["http://old.xml"],
			timestamp: 1700000100,
		});
	});

	it("should fall back to since=0 for invalid since query values", async () => {
		for (const query of ["?since=notanumber", "?since=", "?since=-5"]) {
			const req = new Request(
				`http://localhost/api/2/subscriptions/alex/device.json${query}`,
				{ method: "GET" },
			);
			const res = await router.handle(req, ["alex", "device.json"]);

			expect(res.status).toBe(200);
			expect(subServiceMock.getSubscriptionChanges).toHaveBeenLastCalledWith(
				1,
				0,
			);
		}
	});

	it("should floor fractional since query values", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device.json?since=1700000000.9",
			{ method: "GET" },
		);
		const res = await router.handle(req, ["alex", "device.json"]);

		expect(res.status).toBe(200);
		expect(subServiceMock.getSubscriptionChanges).toHaveBeenCalledWith(
			1,
			1700000000,
		);
	});

	it("should set subscriptions on POST with JSON array and return service timestamp", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device.json",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(["http://feed1.xml"]),
			},
		);
		const res = await router.handle(req, ["alex", "device.json"]);

		expect(res.status).toBe(200);
		expect(subServiceMock.setSubscriptions).toHaveBeenCalledWith(1, [
			"http://feed1.xml",
		]);
		expect(await res.json()).toEqual({
			timestamp: 1700000200,
			update_urls: [],
		});
	});

	it("should return 400 on malformed POST subscription payloads", async () => {
		const badPayloads = [
			JSON.stringify({ add: "http://not-an-array.xml" }),
			JSON.stringify({ remove: "http://not-an-array.xml" }),
			JSON.stringify(123),
			JSON.stringify(null),
		];

		for (const body of badPayloads) {
			const req = new Request(
				"http://localhost/api/2/subscriptions/alex/device.json",
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body,
				},
			);
			const res = await router.handle(req, ["alex", "device.json"]);
			expect(res.status).toBe(400);
		}
	});

	it("should return 400 on PUT with non-array urls field", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device.json",
			{
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ urls: "http://not-an-array.xml" }),
			},
		);
		const res = await router.handle(req, ["alex", "device.json"]);
		expect(res.status).toBe(400);
	});

	it("should return 400 on PUT with empty, missing-key, or non-JSON-container payloads", async () => {
		const badPayloads = [
			"",
			"   ",
			JSON.stringify({}),
			JSON.stringify({ feeds: ["http://feed1.xml"] }),
			JSON.stringify({ urls: null }),
			JSON.stringify(null),
			JSON.stringify(123),
			"invalid json",
		];

		for (const body of badPayloads) {
			const req = new Request(
				"http://localhost/api/2/subscriptions/alex/device.json",
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body,
				},
			);
			const res = await router.handle(req, ["alex", "device.json"]);
			expect(res.status).toBe(400);
		}
		expect(subServiceMock.setSubscriptions).not.toHaveBeenCalled();
	});

	it("should accept explicit empty array on PUT", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device.json",
			{
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify([]),
			},
		);
		const res = await router.handle(req, ["alex", "device.json"]);
		expect(res.status).toBe(200);
		expect(subServiceMock.setSubscriptions).toHaveBeenCalledWith(1, []);
	});

	it("should accept valid plain-text URL list on PUT .txt and reject non-URL lines", async () => {
		const validReq = new Request(
			"http://localhost/api/2/subscriptions/alex/device.txt",
			{
				method: "PUT",
				headers: { "Content-Type": "text/plain" },
				body: "https://feed1.xml\nhttp://feed2.xml\n",
			},
		);
		const validRes = await router.handle(validReq, ["alex", "device.txt"]);
		expect(validRes.status).toBe(200);
		expect(subServiceMock.setSubscriptions).toHaveBeenCalledWith(1, [
			"https://feed1.xml",
			"http://feed2.xml",
		]);

		const invalidReq = new Request(
			"http://localhost/api/2/subscriptions/alex/device.txt",
			{
				method: "PUT",
				headers: { "Content-Type": "text/plain" },
				body: "null\nnot-a-url\n",
			},
		);
		const invalidRes = await router.handle(invalidReq, ["alex", "device.txt"]);
		expect(invalidRes.status).toBe(400);
	});

	it("should update subscriptions on POST and return service timestamp", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device.json",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ add: ["http://new.xml"], remove: [] }),
			},
		);
		const res = await router.handle(req, ["alex", "device.json"]);

		expect(res.status).toBe(200);
		expect(subServiceMock.updateSubscriptions).toHaveBeenCalledWith(
			1,
			["http://new.xml"],
			[],
		);
		const data = await res.json();
		expect(data).toEqual({
			timestamp: 1700000300,
			update_urls: [],
		});
	});

	it("should treat null add/remove fields as empty arrays on POST", async () => {
		const cases = [
			{
				body: { add: ["http://new.xml"], remove: null },
				expectedAdd: ["http://new.xml"],
				expectedRemove: [],
			},
			{
				body: { add: null, remove: ["http://old.xml"] },
				expectedAdd: [],
				expectedRemove: ["http://old.xml"],
			},
			{
				body: { add: null, remove: null },
				expectedAdd: [],
				expectedRemove: [],
			},
		];

		for (const testCase of cases) {
			const req = new Request(
				"http://localhost/api/2/subscriptions/alex/device.json",
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(testCase.body),
				},
			);
			const res = await router.handle(req, ["alex", "device.json"]);

			expect(res.status).toBe(200);
			expect(subServiceMock.updateSubscriptions).toHaveBeenLastCalledWith(
				1,
				testCase.expectedAdd,
				testCase.expectedRemove,
			);
		}
	});

	it("should set subscriptions on PUT and return service timestamp", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device.json",
			{
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(["http://feed1.xml", "http://feed2.xml"]),
			},
		);
		const res = await router.handle(req, ["alex", "device.json"]);

		expect(res.status).toBe(200);
		expect(subServiceMock.setSubscriptions).toHaveBeenCalledWith(1, [
			"http://feed1.xml",
			"http://feed2.xml",
		]);
		const data = await res.json();
		expect(data).toEqual({
			timestamp: 1700000200,
			update_urls: [],
		});
	});

	it("should return 400 on invalid JSON body", async () => {
		const req = new Request(
			"http://localhost/api/2/subscriptions/alex/device.json",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: "invalid json",
			},
		);
		const res = await router.handle(req, ["alex", "device.json"]);

		expect(res.status).toBe(400);
	});
});
