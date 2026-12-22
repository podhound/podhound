import type { SubscriptionService } from "../../services";
import type { ApiSubRouter, User } from "../../types";
import type { ApiAuthenticator } from "./authenticator";

export class SubscriptionsApiRouter implements ApiSubRouter {
	public readonly domain = "subscriptions";

	constructor(
		private authenticator: ApiAuthenticator,
		private subscriptionService: SubscriptionService,
	) {}

	/**
	 * Main handler for the 'subscriptions' domain.
	 */
	public async handle(req: Request, parts: string[]): Promise<Response> {
		let username = "";
		if (parts.length === 1) {
			username = parts[0].replace(".json", "");
		} else if (parts.length === 2) {
			username = parts[0];
		} else {
			return Response.json({ error: "Not Found" }, { status: 404 });
		}

		const routes: Record<string, (user: User) => Promise<Response> | Response> =
			{
				GET: (user) => this.getSubscriptions(req, user),
				POST: (user) => this.updateSubscriptions(req, user),
				PUT: (user) => this.setSubscriptions(req, user),
			};

		const handler = routes[req.method];
		if (!handler) {
			return Response.json({ error: "Method Not Allowed" }, { status: 405 });
		}

		return this.authenticator.withAuth(req, username, handler);
	}

	/**
	 * Retrieves subscriptions for the authenticated user.
	 * If ?since parameter is present, returns gPodder delta object { add, remove, timestamp }.
	 * Otherwise returns array of URLs.
	 */
	public getSubscriptions(req: Request, user: User): Response {
		const url = new URL(req.url);
		const sinceParam = url.searchParams.get("since");

		if (sinceParam !== null) {
			const parsedSince = Number(sinceParam);
			const since =
				Number.isFinite(parsedSince) && parsedSince > 0
					? Math.floor(parsedSince)
					: 0;
			return Response.json(
				this.subscriptionService.getSubscriptionChanges(user.id, since),
			);
		}

		const urls = this.subscriptionService.getSubscriptions(user.id);
		return Response.json(urls);
	}

	private isStringArray(value: unknown): value is string[] {
		return (
			Array.isArray(value) && value.every((item) => typeof item === "string")
		);
	}

	private isHttpUrl(value: string): boolean {
		try {
			const parsed = new URL(value);
			return parsed.protocol === "http:" || parsed.protocol === "https:";
		} catch {
			return false;
		}
	}

	/**
	 * Overwrites subscriptions with a full list for the authenticated user (PUT or POST array).
	 */
	public async setSubscriptions(req: Request, user: User): Promise<Response> {
		try {
			let urls: string[] = [];
			const text = await req.text();
			const trimmed = text.trim();
			if (!trimmed) {
				return Response.json({ error: "Invalid payload" }, { status: 400 });
			}

			if (trimmed.startsWith("[")) {
				const parsed = JSON.parse(text) as unknown;
				if (!this.isStringArray(parsed)) {
					return Response.json({ error: "Invalid payload" }, { status: 400 });
				}
				urls = parsed;
			} else if (trimmed.startsWith("{")) {
				const body = JSON.parse(text) as Record<string, unknown>;
				const rawUrls = body.urls ?? body.add;
				if (!this.isStringArray(rawUrls)) {
					return Response.json({ error: "Invalid payload" }, { status: 400 });
				}
				urls = rawUrls;
			} else {
				const pathname = new URL(req.url).pathname;
				const contentType = req.headers.get("content-type") ?? "";
				if (
					pathname.endsWith(".json") ||
					contentType.toLowerCase().includes("application/json")
				) {
					return Response.json({ error: "Invalid payload" }, { status: 400 });
				}

				urls = text
					.split("\n")
					.map((s) => s.trim())
					.filter(Boolean);
				if (urls.length === 0 || !urls.every((item) => this.isHttpUrl(item))) {
					return Response.json({ error: "Invalid payload" }, { status: 400 });
				}
			}

			const timestamp = this.subscriptionService.setSubscriptions(
				user.id,
				urls,
			);

			return Response.json({
				timestamp,
				update_urls: [],
			});
		} catch {
			return Response.json({ error: "Invalid payload" }, { status: 400 });
		}
	}

	/**
	 * Updates subscriptions (add/remove or full set) for the authenticated user.
	 */
	public async updateSubscriptions(
		req: Request,
		user: User,
	): Promise<Response> {
		try {
			const text = await req.text();
			if (text.trim().startsWith("[")) {
				const parsed = JSON.parse(text) as unknown;
				if (!this.isStringArray(parsed)) {
					return Response.json({ error: "Invalid JSON body" }, { status: 400 });
				}
				const timestamp = this.subscriptionService.setSubscriptions(
					user.id,
					parsed,
				);
				return Response.json({
					timestamp,
					update_urls: [],
				});
			}

			const parsed = JSON.parse(text) as unknown;
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
				return Response.json({ error: "Invalid JSON body" }, { status: 400 });
			}

			const body = parsed as Record<string, unknown>;
			const add = body.add ?? [];
			const remove = body.remove ?? [];
			if (!this.isStringArray(add) || !this.isStringArray(remove)) {
				return Response.json({ error: "Invalid JSON body" }, { status: 400 });
			}

			const timestamp = this.subscriptionService.updateSubscriptions(
				user.id,
				add,
				remove,
			);

			return Response.json({
				timestamp,
				update_urls: [],
			});
		} catch {
			return Response.json({ error: "Invalid JSON body" }, { status: 400 });
		}
	}
}
