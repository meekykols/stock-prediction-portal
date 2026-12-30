import * as billing from '../../services/billing.service.js';
import { isValidWebhook } from '../../services/flutterwave.client.js';

const HANDLERS = {
  'charge.completed': billing.handleFlutterwaveCharge,
  'subscription.cancelled': billing.handleFlutterwaveSubscriptionCancelled,
};

/**
 * POST /api/webhooks/flutterwave. Flutterwave puts the dashboard "secret hash" in the verif-hash
 * header. Only a 200 counts as delivered; anything else is retried (if retries are on in the
 * dashboard), and handlers are safe to run twice.
 */
export async function flutterwaveWebhook(req, res) {
  if (!isValidWebhook(req.get('verif-hash'))) return res.sendStatus(401);
  let event;
  try {
    event = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body));
  } catch {
    return res.sendStatus(400);
  }
  const handler = HANDLERS[event.event];
  if (!handler) return res.sendStatus(200); // events we don't use
  try {
    await handler(event.data || {});
    return res.sendStatus(200);
  } catch (err) {
    console.error(`[webhook] flutterwave ${event.event} failed:`, err.message);
    return res.sendStatus(500);
  }
}
