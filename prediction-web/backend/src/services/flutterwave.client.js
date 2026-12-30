import crypto from 'node:crypto';
import axios from 'axios';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Flutterwave v3 API (Bearer secret key). Unlike Paystack, amounts are in the major unit
 * (naira, not kobo): our prices are stored in the minor unit, so convert at this boundary only.
 * Docs: developer.flutterwave.com (checkout POST /payments, payment plans, subscriptions,
 * transaction verification, webhooks).
 */
const http = axios.create({ timeout: 20_000 });
http.interceptors.request.use((config) => {
  config.baseURL = env.flutterwave.baseUrl;
  config.headers.Authorization = `Bearer ${env.flutterwave.secretKey}`;
  return config;
});

export const flutterwaveEnabled = () => Boolean(env.flutterwave.secretKey && env.flutterwave.webhookHash);
export const toMajor = (minor) => Math.round(minor) / 100;
export const toMinor = (major) => Math.round(Number(major) * 100);

// Our plan intervals -> Flutterwave payment-plan intervals.
const INTERVAL = { monthly: 'monthly', quarterly: 'quarterly', annually: 'yearly' };

async function call(method, url, { data, params } = {}) {
  if (!flutterwaveEnabled()) throw new ApiError(503, 'Flutterwave payments are not available yet.', undefined, 'payments_not_configured');
  try {
    const res = await http.request({ method, url, data, params });
    if (res.data?.status !== 'success') throw new Error(res.data?.message || 'unexpected response');
    return res.data.data;
  } catch (err) {
    const message = err.response?.data?.message || err.message;
    console.error(`[flutterwave] ${method.toUpperCase()} ${url} failed:`, message);
    throw new ApiError(502, 'The payment provider could not complete the request. Please try again.', undefined, 'payment_provider_error');
  }
}

export const flutterwave = {
  createPaymentPlan: ({ name, amountMinor, interval }) =>
    call('post', '/payment-plans', { data: { name, amount: toMajor(amountMinor), interval: INTERVAL[interval] } }),

  /** Hosted checkout; returns the link to send the customer to. */
  createPayment: ({ txRef, amountMinor, currency, redirectUrl, customer, paymentPlanId, title, meta }) =>
    call('post', '/payments', {
      data: {
        tx_ref: txRef,
        amount: toMajor(amountMinor),
        currency,
        redirect_url: redirectUrl,
        customer,
        payment_plan: paymentPlanId,
        customizations: { title },
        meta,
      },
    }),

  verifyById: (id) => call('get', `/transactions/${encodeURIComponent(id)}/verify`),
  verifyByReference: (txRef) => call('get', '/transactions/verify_by_reference', { params: { tx_ref: txRef } }),

  listSubscriptions: ({ email, plan, status }) => call('get', '/subscriptions', { params: { email, plan, status } }),
  cancelSubscription: (id) => call('put', `/subscriptions/${encodeURIComponent(id)}/cancel`),
  activateSubscription: (id) => call('put', `/subscriptions/${encodeURIComponent(id)}/activate`),
};

/** Flutterwave sends the dashboard "secret hash" back in the verif-hash header. */
export function isValidWebhook(header, secret = env.flutterwave.webhookHash) {
  if (!secret || !header) return false;
  const a = Buffer.from(String(header));
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** A verified Flutterwave transaction in the shape our billing code uses (amounts in minor units). Pure. */
export function normalizeTransaction(tx) {
  return {
    reference: tx.tx_ref,
    transactionId: tx.id,
    status: tx.status,
    amount: toMinor(tx.amount),
    currency: tx.currency,
    paidAt: tx.created_at ? new Date(tx.created_at) : new Date(),
    channel: tx.payment_type,
    gatewayResponse: tx.processor_response,
    customerEmail: tx.customer?.email?.toLowerCase(),
    card: tx.card ? { brand: tx.card.type, last4: tx.card.last_4digits, bank: tx.card.issuer } : undefined,
  };
}
