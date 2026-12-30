import * as instruments from '../../services/instruments.service.js';
import { COMMODITIES } from '../../services/instruments.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

export const list = asyncHandler(async (req, res) => {
  const items = await instruments.listInstruments(req.query);
  const commodities = Object.entries(COMMODITIES).map(([symbol, c]) => ({ symbol, name: c.name }));
  res.json({ success: true, data: { items, commodities, oandaConfigured: Boolean(process.env.OANDA_API_TOKEN) } });
});

export const create = asyncHandler(async (req, res) => {
  const item = await instruments.addInstrument(req.body, req.user);
  res.status(201).json({ success: true, message: `${item.name || item.symbol} added`, data: item });
});

export const update = asyncHandler(async (req, res) => {
  const item = await instruments.updateInstrument(req.params.id, req.body);
  res.json({ success: true, message: 'Saved', data: item });
});

export const remove = asyncHandler(async (req, res) => {
  const item = await instruments.removeInstrument(req.params.id);
  res.json({ success: true, message: `${item.name || item.symbol} removed` });
});
