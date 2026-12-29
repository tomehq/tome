import { Hono } from "hono";
import Stripe from "stripe";
import type { Env, User } from "../types.js";
import { PLAN_NAMES } from "../plan-limits.js";

const billing = new Hono<{ Bindings: Env; Variables: { user: User } }>();

// ── Plan pricing (cents) ─────────────────────────────────
const PLAN_PRICES: Record<string, number> = {
  cloud: 1999, // $19.99/mo
  team: 4999, // $49.99/mo
};

// ── Helpers ───────────────────────────────────────────────

/**
 * Ensure a Stripe product + recurring price exist for a given plan.
 * Uses metadata `tome_plan` to find existing products/prices.
 * Creates them if they don't exist.
 */
async function ensureStripePrice(
  stripe: Stripe,
  planId: string,
): Promise<Stripe.Price> {
  const price = PLAN_PRICES[planId];
  if (!price) throw new Error(`No pricing defined for plan: ${planId}`);

  // Search for an existing active price with our metadata
  const existingPrices = await stripe.prices.search({
    query: `metadata["tome_plan"]:"${planId}" active:"true"`,
  });

  if (existingPrices.data.length > 0) {
    return existingPrices.data[0];
  }

  // Search for an existing product
  const existingProducts = await stripe.products.search({
    query: `metadata["tome_plan"]:"${planId}"`,
  });

  let productId: string;
  if (existingProducts.data.length > 0) {
    productId = existingProducts.data[0].id;
  } else {
    // Create the product
    const product = await stripe.products.create({
      name: `Tome ${PLAN_NAMES[planId] ?? planId}`,
      description: `Tome documentation platform — ${PLAN_NAMES[planId] ?? planId} plan`,
      metadata: { tome_plan: planId },
    });
    productId = product.id;
  }

  // Create the recurring monthly price
  return stripe.prices.create({
    product: productId,
    unit_amount: price,
    currency: "usd",
    recurring: { interval: "month" },
    metadata: { tome_plan: planId },
  });
}

// Use a dedicated configuration so plan changes work independently of the default portal.
async function planChangeConfiguration(stripe: Stripe, current: Stripe.Price, next: Stripe.Price) {
  const prices = [current, next].sort((a, b) => a.id.localeCompare(b.id));
  const key = prices.map(price => price.id).join(":");
  for await (const config of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (config.metadata?.tome_prices === key) return config.id;
  }

  const config = await stripe.billingPortal.configurations.create({
    metadata: { tome_prices: key },
    features: {
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        products: prices.map(price => ({
          product: typeof price.product === "string" ? price.product : price.product.id,
          prices: [price.id],
        })),
        proration_behavior: "create_prorations",
        trial_update_behavior: "continue_trial",
      },
    },
  }, { idempotencyKey: "tome-portal:" + key });
  return config.id;
}

async function subscriptionHistory(stripe: Stripe, customer: string) {
  const running: Stripe.Subscription[] = [];
  let firstSubscription = true;
  for await (const sub of stripe.subscriptions.list({ customer, status: "all", limit: 100 })) {
    firstSubscription = false;
    if (sub.status !== "canceled" && sub.status !== "incomplete_expired") running.push(sub);
  }
  return { running, firstSubscription };
}

// ── POST /checkout — start a subscription or confirm a plan change ──────
billing.post("/checkout", async (c) => {
  const user = c.get("user");
  const { planId, successUrl, cancelUrl } = await c.req.json<{
    planId: string;
    successUrl: string;
    cancelUrl: string;
  }>();

  if (planId !== "cloud" && planId !== "team") {
    return c.json({ error: `Unknown plan: ${planId}` }, 400);
  }

  const stripe = new Stripe(c.env.STRIPE_SECRET_KEY);

  let customerId = user.stripe_customer_id;
  let step = "create Stripe customer";
  try {
    if (!customerId && user.plan === "community") {
      const customer = await stripe.customers.create({
        email: user.email,
        metadata: { tome_user_id: user.id },
      }, { idempotencyKey: "tome-customer:" + user.id });

      // A concurrent checkout may have linked the account since authentication.
      step = "link Stripe customer";
      customerId = await c.env.TOME_DB.prepare(
        `UPDATE users SET stripe_customer_id = COALESCE(stripe_customer_id, ?), updated_at = datetime('now')
         WHERE id = ? RETURNING stripe_customer_id`,
      ).bind(customer.id, user.id).first<string>("stripe_customer_id");
      if (!customerId) return c.json({ error: "Account no longer exists" }, 409);
    }

    step = "list Stripe subscriptions";
    const { running, firstSubscription } = customerId
      ? await subscriptionHistory(stripe, customerId)
      : { running: [], firstSubscription: true };

    const [subscription] = running;
    const item = subscription?.items.data[0];
    const currentPlan = item?.price.metadata.tome_plan ?? subscription?.metadata.tome_plan;
    if (subscription) {
      if (running.length > 1 || subscription.items.data.length !== 1 ||
          !["active", "trialing", "past_due"].includes(subscription.status) ||
          (currentPlan !== "cloud" && currentPlan !== "team")) {
        return c.json({ error: "Review your existing subscriptions in the billing portal before changing plans." }, 409);
      }
      if (currentPlan === planId && subscription.status === "past_due") {
        return c.json({ error: "Your last payment failed. Update your payment details in the billing portal." }, 400);
      }
    }
    if (currentPlan === planId || user.plan === planId) {
      return c.json({ error: "You are already on this plan" }, 400);
    }

    if (!customerId || (!subscription && user.plan !== "community")) {
      return c.json({ error: "Could not match your paid plan to a Stripe subscription. Contact support." }, 409);
    }

    step = "load Stripe price";
    const price = await ensureStripePrice(stripe, planId);
    if (subscription) {
      step = "configure Stripe billing portal";
      const configuration = await planChangeConfiguration(stripe, item.price, price);
      step = "start Stripe plan change";
      const session = await stripe.billingPortal.sessions.create({
        customer: customerId,
        configuration,
        return_url: cancelUrl,
        flow_data: {
          type: "subscription_update_confirm",
          subscription_update_confirm: {
            subscription: subscription.id,
            items: [{ id: item.id, price: price.id, quantity: item.quantity }],
          },
          after_completion: { type: "redirect", redirect: { return_url: successUrl } },
        },
      });
      return c.json({ url: session.url, sessionId: session.id });
    }

    step = "start Stripe Checkout";
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: "subscription",
      line_items: [{ price: price.id, quantity: 1 }],
      subscription_data: {
        ...(firstSubscription && { trial_period_days: 14 }),
        metadata: { tome_plan: planId, tome_user_id: user.id },
      },
      success_url: successUrl,
      cancel_url: cancelUrl,
      allow_promotion_codes: true,
    });

    return c.json({ url: session.url, sessionId: session.id });
  } catch (err) {
    const error = err as Stripe.errors.StripeError;
    console.error(`Failed to ${step}`, { name: error?.name, code: error?.code, requestId: error?.requestId });
    return c.json({ error: "Could not start billing. Check your billing details and try again." }, 502);
  }
});

// ── POST /portal — create Stripe Customer Portal session ─
billing.post("/portal", async (c) => {
  const user = c.get("user");
  const { returnUrl } = await c.req.json<{ returnUrl: string }>();

  if (!user.stripe_customer_id) {
    return c.json({ error: "No billing account found" }, 400);
  }

  const stripe = new Stripe(c.env.STRIPE_SECRET_KEY);
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: user.stripe_customer_id,
      return_url: returnUrl,
    });
    return c.json({ url: session.url });
  } catch (err) {
    const error = err as Stripe.errors.StripeError;
    console.error("Failed to open Stripe billing portal", { name: error?.name, code: error?.code, requestId: error?.requestId });
    return c.json({ error: "Could not open the billing portal. Please try again." }, 502);
  }
});

export { billing };
