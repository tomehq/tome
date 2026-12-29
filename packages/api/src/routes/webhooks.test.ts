import { describe, it, expect, vi, onTestFinished } from "vitest";
import { Hono } from "hono";
import type { Env } from "../types.js";
import { createLocalEnv } from "../test-support/local-env.js";
import { webhooks } from "./webhooks.js";

// Track DB calls
const dbRunMock = vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } });

const dbBindMock = vi.fn().mockReturnValue({ run: dbRunMock });

function mockDb() {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: dbBindMock,
    }),
  } as unknown as D1Database;
}

// Mock Stripe with controllable constructEvent
const mockConstructEvent = vi.fn();
const listSubscriptions = vi.fn();

function subscription(plan: string, status = "active") {
  return {
    status, metadata: { tome_plan: "cloud" },
    items: { data: [{ price: { metadata: { tome_plan: plan } } }] },
  };
}

vi.mock("stripe", () => {
  return {
    default: vi.fn().mockImplementation(function () {
      return {
        webhooks: {
          constructEvent: mockConstructEvent,
          constructEventAsync: mockConstructEvent,
        },
        subscriptions: { list: listSubscriptions },
      };
    }),
  };
});

function makeApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.route("/", webhooks);
  return app;
}

function makeEnv() {
  return {
    TOME_DB: mockDb(),
    STRIPE_SECRET_KEY: "sk_test_fake",
    STRIPE_WEBHOOK_SECRET: "whsec_test",
  } as Env;
}

describe("webhook routes", () => {
  describe("POST /stripe", () => {
    it("rejects missing Stripe-Signature header", async () => {
      const app = makeApp();
      const env = makeEnv();
      const res = await app.request("/stripe", {
        method: "POST",
        body: "{}",
      }, env);
      expect(res.status).toBe(400);
      const body = await res.json() as any;
      expect(body.error).toContain("Missing Stripe-Signature");
    });

    it("rejects invalid webhook signature", async () => {
      mockConstructEvent.mockRejectedValueOnce(new Error("Invalid signature"));

      const app = makeApp();
      const env = makeEnv();
      const res = await app.request("/stripe", {
        method: "POST",
        headers: { "Stripe-Signature": "invalid_sig" },
        body: "{}",
      }, env);
      expect(res.status).toBe(400);
      const body = await res.json() as any;
      expect(body.error).toContain("Invalid webhook signature");
    });

    it("handles checkout.session.completed", async () => {
      dbRunMock.mockClear();

      mockConstructEvent.mockResolvedValueOnce({
        type: "checkout.session.completed",
        data: {
          object: {
            customer: "cus_123",
            subscription: "sub_123",
            customer_email: "user@test.com",
          },
        },
      });

      listSubscriptions.mockReturnValueOnce([subscription("cloud")]);

      const app = makeApp();
      const env = makeEnv();
      const res = await app.request("/stripe", {
        method: "POST",
        headers: { "Stripe-Signature": "valid_sig" },
        body: JSON.stringify({}),
      }, env);

      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.type).toBe("checkout.session.completed");
      expect(dbBindMock).toHaveBeenLastCalledWith("cloud", "cus_123");
      expect(body.handled).toBe(true);
    });

    it("handles customer.subscription.deleted by reverting to community", async () => {
      dbRunMock.mockClear();
      listSubscriptions.mockReturnValueOnce([]);

      mockConstructEvent.mockResolvedValueOnce({
        type: "customer.subscription.deleted",
        data: {
          object: {
            customer: "cus_123",
          },
        },
      });

      const app = makeApp();
      const env = makeEnv();
      const res = await app.request("/stripe", {
        method: "POST",
        headers: { "Stripe-Signature": "valid_sig" },
        body: JSON.stringify({}),
      }, env);

      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.type).toBe("customer.subscription.deleted");
      expect(body.handled).toBe(true);
      // DB should have been updated to community plan
      expect(dbRunMock).toHaveBeenCalled();
      expect(dbBindMock).toHaveBeenLastCalledWith("community", "cus_123");
    });

    it("handles customer.subscription.updated", async () => {
      mockConstructEvent.mockResolvedValueOnce({
        type: "customer.subscription.updated",
        data: {
          object: {
            customer: "cus_123",
            items: { data: [{ price: { id: "price_team" } }] },
            metadata: { tome_plan: "team" },
            status: "active",
          },
        },
      });

      listSubscriptions.mockReturnValueOnce([subscription("team")]);

      const app = makeApp();
      const env = makeEnv();
      const res = await app.request("/stripe", {
        method: "POST",
        headers: { "Stripe-Signature": "valid_sig" },
        body: JSON.stringify({}),
      }, env);

      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.type).toBe("customer.subscription.updated");
      expect(dbBindMock).toHaveBeenLastCalledWith("team", "cus_123");
    });

    it("reverts to community when subscription status is not active", async () => {
      mockConstructEvent.mockResolvedValueOnce({
        type: "customer.subscription.updated",
        data: {
          object: {
            customer: "cus_123",
            items: { data: [{ price: { id: "price_cloud" } }] },
            metadata: { tome_plan: "cloud" },
            status: "canceled", // not active or trialing
          },
        },
      });

      listSubscriptions.mockReturnValueOnce([subscription("cloud", "canceled")]);

      const app = makeApp();
      const env = makeEnv();
      const res = await app.request("/stripe", {
        method: "POST",
        headers: { "Stripe-Signature": "valid_sig" },
        body: JSON.stringify({}),
      }, env);

      expect(res.status).toBe(200);
      expect(dbBindMock).toHaveBeenLastCalledWith("community", "cus_123");
    });

    it("keeps Team when events for the previous Cloud subscription arrive after an upgrade", async () => {
      const { env, dispose } = await createLocalEnv();
      try {
        await env.TOME_DB.prepare(
          "INSERT INTO users (id, email, stripe_customer_id, plan) VALUES ('u', 'u@example.test', 'cus_123', 'cloud')"
        ).run();
        for (const [type, status] of [
          ["customer.subscription.updated", "active"],
          ["customer.subscription.deleted", "canceled"],
          ["customer.subscription.updated", "past_due"],
          ["checkout.session.completed", "active"],
        ]) {
          mockConstructEvent.mockResolvedValueOnce({
            type, data: { object: { customer: "cus_123", subscription: "sub_old", status } },
          });
          listSubscriptions.mockReturnValueOnce([
            subscription("cloud", status), subscription("team", "trialing"),
          ]);
          const res = await makeApp().request("/stripe", {
            method: "POST", headers: { "Stripe-Signature": "valid_sig" }, body: "{}",
          }, env);
          expect(res.status).toBe(200);
          expect(listSubscriptions).toHaveBeenLastCalledWith(expect.objectContaining({
            customer: "cus_123", status: "all",
          }));
          expect(await env.TOME_DB.prepare("SELECT plan FROM users WHERE id = 'u'").first("plan")).toBe("team");
        }
      } finally {
        await dispose();
      }
    });

    it("logs an unmatched paid customer but ignores unrelated subscriptions", async () => {
      const { env, dispose } = await createLocalEnv();
      onTestFinished(dispose);
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => log.mockRestore());
      for (const plan of ["other", "team"]) {
        mockConstructEvent.mockResolvedValueOnce({
          type: "customer.subscription.created", data: { object: { customer: "cus_" + plan } },
        });
        listSubscriptions.mockReturnValueOnce([subscription(plan)]);
        const res = await makeApp().request("/stripe", {
          method: "POST", headers: { "Stripe-Signature": "valid_sig" }, body: "{}",
        }, env);
        expect(res.status).toBe(200);
      }
      expect(log.mock.calls).toEqual([["No account for paid Stripe customer", "cus_team"]]);
    });

    it("downgrades a deleted Stripe customer without requesting retries", async () => {
      const { env, dispose } = await createLocalEnv();
      onTestFinished(dispose);
      await env.TOME_DB.prepare(
        "INSERT INTO users (id, email, stripe_customer_id, plan) VALUES ('u', 'u@example.test', 'cus_123', 'team')"
      ).run();
      mockConstructEvent.mockResolvedValueOnce({
        type: "customer.subscription.deleted", data: { object: { customer: "cus_123" } },
      });
      listSubscriptions.mockReturnValueOnce((async function* () {
        throw Object.assign(new Error("No such customer"), { code: "resource_missing" });
      })());
      const res = await makeApp().request("/stripe", {
        method: "POST", headers: { "Stripe-Signature": "valid_sig" }, body: "{}",
      }, env);
      expect(res.status).toBe(200);
      expect(await env.TOME_DB.prepare("SELECT plan FROM users WHERE id = 'u'").first("plan")).toBe("community");
    });

    it("requests a retry without writing a plan when Stripe is unavailable", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => log.mockRestore());
      dbRunMock.mockClear();
      mockConstructEvent.mockResolvedValueOnce({
        type: "customer.subscription.deleted", data: { object: { customer: "cus_123" } },
      });
      listSubscriptions.mockImplementationOnce(() => {
        throw Object.assign(new Error("unavailable"), {
          code: "api_error", requestId: "req_2", raw: { email: "private@example.test", token: "private" },
        });
      });
      const res = await makeApp().request("/stripe", {
        method: "POST", headers: { "Stripe-Signature": "valid_sig" }, body: "{}",
      }, makeEnv());
      expect(res.status).toBe(500);
      expect(log.mock.calls).toEqual([["Failed to list Stripe subscriptions", {
        customerId: "cus_123", name: "Error", code: "api_error", requestId: "req_2",
      }]]);
      expect(dbRunMock).not.toHaveBeenCalled();
    });
  });
});
