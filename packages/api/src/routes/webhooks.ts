import { Hono } from "hono";
import Stripe from "stripe";
import type { Env } from "../types.js";

const webhooks = new Hono<{ Bindings: Env }>();

// Stripe can deliver subscription events out of order. Read the current prices
// because subscription metadata can still refer to the original plan.
async function customerPlan(stripe: Stripe, customer: string) {
  let plan = "community";
  for await (const sub of stripe.subscriptions.list({ customer, status: "all", limit: 100 })) {
    if (sub.status !== "active" && sub.status !== "trialing") continue;
    for (const item of sub.items.data) {
      const itemPlan = item.price.metadata.tome_plan ?? sub.metadata.tome_plan;
      if (itemPlan === "team") return "team";
      if (itemPlan === "cloud") plan = "cloud";
    }
  }
  return plan;
}

// ── POST /stripe — receive Stripe webhook events ───────
webhooks.post("/stripe", async (c) => {
  const stripe = new Stripe(c.env.STRIPE_SECRET_KEY);
  const signature = c.req.header("Stripe-Signature");

  if (!signature) {
    return c.json({ error: "Missing Stripe-Signature header" }, 400);
  }

  const body = await c.req.text();
  let event: Stripe.Event;

  try {
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      c.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    return c.json({ error: "Invalid webhook signature" }, 400);
  }

  let customer: string | Stripe.Customer | Stripe.DeletedCustomer | null = null;
  switch (event.type) {
    case "checkout.session.completed":
      if (event.data.object.subscription) customer = event.data.object.customer;
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      customer = event.data.object.customer;
      break;
  }

  if (customer) {
    const customerId = typeof customer === "string" ? customer : customer.id;
    let step = "list Stripe subscriptions";
    try {
      const plan = await customerPlan(stripe, customerId).catch((err) => {
        if (err?.code === "resource_missing") return "community";
        throw err;
      });
      // Checkout stores the customer ID before it creates a session.
      step = "save subscription plan";
      const result = await c.env.TOME_DB.prepare(
        "UPDATE users SET plan = ?, updated_at = datetime('now') WHERE stripe_customer_id = ?"
      ).bind(plan, customerId).run();
      if (plan !== "community" && result.meta.changes === 0) {
        console.error("No account for paid Stripe customer", customerId);
      }
    } catch (err) {
      const error = err as Stripe.errors.StripeError;
      console.error(`Failed to ${step}`, { customerId, name: error?.name, code: error?.code, requestId: error?.requestId });
      return c.json({ error: "Could not sync subscription status" }, 500);
    }
  }

  return c.json({ type: event.type, handled: true });
});

export { webhooks };
