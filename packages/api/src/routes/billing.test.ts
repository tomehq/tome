import { beforeEach, describe, it, expect, vi, onTestFinished } from "vitest";
import { Hono } from "hono";
import type { Env, User } from "../types.js";
import { createLocalEnv } from "../test-support/local-env.js";
import { billing } from "./billing.js";

const createCustomer = vi.fn().mockResolvedValue({ id: "cus_new" });
const listSubscriptions = vi.fn().mockReturnValue([]);
const listConfigurations = vi.fn(() => [] as { id: string; metadata: { tome_prices: string } }[]);
const createConfiguration = vi.fn().mockResolvedValue({ id: "bpc_test" });
const checkout = vi.fn().mockResolvedValue({ url: "https://checkout.stripe.com/test", id: "cs_test" });
const portal = vi.fn().mockResolvedValue({ url: "https://billing.stripe.com/portal", id: "bps_test" });

// Mock Stripe module
vi.mock("stripe", () => {
  return {
    default: vi.fn().mockImplementation(function () {
      return {
        prices: {
          search: vi.fn().mockResolvedValue({ data: [{ id: "price_team", product: "prod_team" }] }),
          create: vi.fn().mockResolvedValue({ id: "price_new" }),
        },
        products: {
          search: vi.fn().mockResolvedValue({ data: [] }),
          create: vi.fn().mockResolvedValue({ id: "prod_new" }),
        },
        customers: { create: createCustomer },
        subscriptions: { list: listSubscriptions },
        checkout: { sessions: { create: checkout } },
        billingPortal: {
          configurations: { list: listConfigurations, create: createConfiguration },
          sessions: { create: portal },
        },
      };
    }),
  };
});

const testUser: User = {
  id: "u1",
  email: "test@example.com",
  name: "Test",
  avatar_url: null,
  api_token: "tome_abc",
  stripe_customer_id: null,
  plan: "community",
  created_at: "2025-01-01",
  updated_at: "2025-01-01",
};

const paidUser: User = {
  ...testUser,
  plan: "cloud",
  stripe_customer_id: "cus_existing",
};

function mockDb() {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        run: vi.fn().mockResolvedValue({ success: true }),
        first: vi.fn().mockResolvedValue("cus_new"),
      }),
    }),
  } as unknown as D1Database;
}

function makeApp(user: User) {
  const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();
  app.use("*", async (c, next) => {
    c.set("user", user);
    await next();
  });
  app.route("/", billing);
  return app;
}

function makeEnv() {
  return {
    TOME_DB: mockDb(),
    STRIPE_SECRET_KEY: "sk_test_fake",
  } as Env;
}

describe("billing routes", () => {
  describe("POST /checkout", () => {
    beforeEach(() => { vi.clearAllMocks(); });

    const changePlan = (user = paidUser, env = makeEnv()) => makeApp(user).request("/checkout", {
      method: "POST",
      body: JSON.stringify({
        planId: "team", successUrl: "https://example.com/success", cancelUrl: "https://example.com/cancel",
      }),
    }, env);

    it("uses the stored customer for both concurrent first checkouts", async () => {
      const { env, dispose } = await createLocalEnv();
      onTestFinished(dispose);
      await env.TOME_DB.prepare("INSERT INTO users (id, email) VALUES (?, ?)").bind(testUser.id, testUser.email).run();
      // Even if Stripe returns different IDs, the first database write must win.
      createCustomer.mockResolvedValueOnce({ id: "cus_a" }).mockResolvedValueOnce({ id: "cus_b" });
      const responses = await Promise.all([changePlan(testUser, env), changePlan(testUser, env)]);
      expect(responses.map(res => res.status)).toEqual([200, 200]);
      expect(createCustomer.mock.calls.map(([, options]) => options.idempotencyKey))
        .toEqual(["tome-customer:u1", "tome-customer:u1"]);
      const stored = await env.TOME_DB.prepare("SELECT stripe_customer_id FROM users WHERE id = 'u1'")
        .first("stripe_customer_id");
      expect(["cus_a", "cus_b"]).toContain(stored);
      expect(checkout.mock.calls.map(([session]) => session.customer)).toEqual([stored, stored]);
    });

    it("does not start checkout if the user disappeared before the customer was linked", async () => {
      const { env, dispose } = await createLocalEnv();
      onTestFinished(dispose);
      expect((await changePlan(testUser, env)).status).toBe(409);
      expect(checkout).not.toHaveBeenCalled();
    });

    function cloudSubscription(status: string) {
      return {
        id: "sub_cloud", status, metadata: { tome_plan: "cloud" },
        items: { data: [{
          id: "si_cloud", quantity: 1,
          price: { id: "price_cloud", product: "prod_cloud", metadata: { tome_plan: "cloud" } },
        }] },
      };
    }

    it("creates checkout session for valid plan", async () => {
      const app = makeApp(testUser);
      const env = makeEnv();
      const res = await app.request("/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: "cloud",
          successUrl: "https://example.com/success",
          cancelUrl: "https://example.com/cancel",
        }),
      }, env);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.url).toContain("checkout.stripe.com");
      expect(body.sessionId).toBeTruthy();
      expect(checkout).toHaveBeenCalledWith(expect.objectContaining({
        subscription_data: expect.objectContaining({ trial_period_days: 14 }),
      }));
    });

    it.each(["active", "trialing", "past_due"])("confirms a change to an existing %s subscription", async status => {
      listSubscriptions.mockReturnValueOnce([cloudSubscription(status)]);
      const res = await changePlan(status === "past_due" ? { ...paidUser, plan: "community" } : paidUser);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ url: "https://billing.stripe.com/portal", sessionId: "bps_test" });
      expect(listSubscriptions).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_existing", status: "all" }));
      expect(createConfiguration).toHaveBeenCalledWith(expect.objectContaining({
        features: {
          subscription_update: {
            enabled: true,
            default_allowed_updates: ["price"],
            products: [
              { product: "prod_cloud", prices: ["price_cloud"] },
              { product: "prod_team", prices: ["price_team"] },
            ],
            proration_behavior: "create_prorations",
            trial_update_behavior: "continue_trial",
          },
        },
      }), expect.objectContaining({ idempotencyKey: expect.any(String) }));
      expect(portal).toHaveBeenCalledWith({
        customer: "cus_existing", configuration: "bpc_test", return_url: "https://example.com/cancel",
        flow_data: {
          type: "subscription_update_confirm",
          subscription_update_confirm: {
            subscription: "sub_cloud", items: [{ id: "si_cloud", price: "price_team", quantity: 1 }],
          },
          after_completion: { type: "redirect", redirect: { return_url: "https://example.com/success" } },
        },
      });
      expect(checkout).not.toHaveBeenCalled();
    });

    it("reuses the portal configuration and never falls back to Checkout on portal failure", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => log.mockRestore());
      listSubscriptions.mockReturnValueOnce([cloudSubscription("active")]);
      listConfigurations.mockReturnValueOnce([{ id: "existing", metadata: { tome_prices: "price_cloud:price_team" } }]);
      portal.mockRejectedValueOnce(Object.assign(new Error("unavailable"), {
        code: "api_error", requestId: "req_1", raw: { email: testUser.email, token: testUser.api_token },
      }));
      expect((await changePlan()).status).toBe(502);
      expect(log.mock.calls).toEqual([["Failed to start Stripe plan change", {
        name: "Error", code: "api_error", requestId: "req_1",
      }]]);
      expect(portal).toHaveBeenCalledWith(expect.objectContaining({ configuration: "existing" }));
      expect(createConfiguration).not.toHaveBeenCalled();
      expect(checkout).not.toHaveBeenCalled();
    });

    it("does not create another subscription when more than one is running", async () => {
      listSubscriptions.mockReturnValueOnce([cloudSubscription("past_due"), cloudSubscription("active")]);
      expect((await changePlan()).status).toBe(409);
      expect(checkout).not.toHaveBeenCalled();
      expect(portal).not.toHaveBeenCalled();
    });

    it("does not start Checkout if Stripe cannot list subscriptions", async () => {
      listSubscriptions.mockImplementationOnce(() => { throw new Error("unavailable"); });
      expect((await changePlan({ ...paidUser, plan: "community" })).status).toBe(502);
      expect(checkout).not.toHaveBeenCalled();
    });

    it("does not grant a new trial to a returning subscriber", async () => {
      listSubscriptions.mockReturnValueOnce([cloudSubscription("canceled")]);
      expect((await changePlan({ ...paidUser, plan: "community" })).status).toBe(200);
      expect(checkout).toHaveBeenCalledOnce();
      expect(checkout.mock.calls[0][0].subscription_data).not.toHaveProperty("trial_period_days");
    });

    it("rejects unknown plan with 400", async () => {
      const app = makeApp(testUser);
      const env = makeEnv();
      const res = await app.request("/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: "enterprise",
          successUrl: "https://example.com/success",
          cancelUrl: "https://example.com/cancel",
        }),
      }, env);
      expect(res.status).toBe(400);
      const body = await res.json() as any;
      expect(body.error).toContain("Unknown plan");
    });

    it.each(["community", "cloud"])("directs past_due customers on %s to the portal for the same plan", async plan => {
      listSubscriptions.mockReturnValueOnce([cloudSubscription("past_due")]);
      const res = await makeApp({ ...paidUser, plan }).request("/checkout", {
        method: "POST", body: JSON.stringify({ planId: "cloud" }),
      }, makeEnv());
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "Your last payment failed. Update your payment details in the billing portal.",
      });
      expect(checkout).not.toHaveBeenCalled();
      expect(portal).not.toHaveBeenCalled();
    });

    it("rejects upgrading to same plan with 400", async () => {
      const app = makeApp(paidUser);
      const env = makeEnv();
      const res = await app.request("/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: "cloud",
          successUrl: "https://example.com/success",
          cancelUrl: "https://example.com/cancel",
        }),
      }, env);
      expect(res.status).toBe(400);
      const body = await res.json() as any;
      expect(body.error).toContain("already on this plan");
    });
  });

  describe("POST /portal", () => {
    it("opens the portal for a Community user with an existing customer", async () => {
      const res = await makeApp({ ...paidUser, plan: "community" }).request("/portal", {
        method: "POST", body: JSON.stringify({ returnUrl: "https://example.com/billing" }),
      }, makeEnv());
      expect(res.status).toBe(200);
      expect(portal).toHaveBeenLastCalledWith({ customer: "cus_existing", return_url: "https://example.com/billing" });
    });

    it("returns portal URL for paying customer", async () => {
      const app = makeApp(paidUser);
      const env = makeEnv();
      const res = await app.request("/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnUrl: "https://example.com/billing" }),
      }, env);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.url).toContain("billing.stripe.com");
    });

    it("logs only the error details needed to trace a portal failure", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => log.mockRestore());
      portal.mockRejectedValueOnce(Object.assign(new Error(testUser.email), {
        code: "portal_error", requestId: "req_3", raw: { token: testUser.api_token },
      }));
      const res = await makeApp(paidUser).request("/portal", {
        method: "POST", body: JSON.stringify({ returnUrl: "https://example.com/billing" }),
      }, makeEnv());
      expect(res.status).toBe(502);
      expect(await res.text()).not.toContain(testUser.email);
      expect(log.mock.calls).toEqual([["Failed to open Stripe billing portal", {
        name: "Error", code: "portal_error", requestId: "req_3",
      }]]);
    });

    it("rejects user without billing account", async () => {
      const app = makeApp(testUser); // no stripe_customer_id
      const env = makeEnv();
      const res = await app.request("/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnUrl: "https://example.com/billing" }),
      }, env);
      expect(res.status).toBe(400);
      const body = await res.json() as any;
      expect(body.error).toContain("No billing account");
    });
  });

  it("does not expose POST /setup to signed-in users", async () => {
    const res = await makeApp(testUser).request("/setup", { method: "POST" }, makeEnv());
    expect(res.status).toBe(404);
  });
});
