import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closingLineValue, evaluateTip } from '../src/services/tips.service.js';

const tip = (pick, markets = []) => ({ prediction: { pick, markets } });
const finished = (home, away, winner) => ({ status: { state: 'finished', long: 'Match Finished' }, score: { home, away }, winner });

test('1X2 tips settle on the winner, markets on the score', () => {
  const t = tip({ market: '1x2', outcome: 'home' }, [
    { key: 'total', line: 2.5, outcome: 'over' },
    { key: 'btts', outcome: 'yes' },
  ]);
  const r = evaluateTip(t, finished(2, 0, 'home'));
  assert.equal(r.state, 'won');
  assert.deepEqual(r.markets.map((m) => m.won), [false, false]);
  assert.equal(evaluateTip(t, finished(1, 1, 'draw')).state, 'lost');
});

test('a draw pick wins on a draw', () => {
  assert.equal(evaluateTip(tip({ market: '1x2', outcome: 'draw' }), finished(0, 0, 'draw')).state, 'won');
});

test('a tie voids a two-way winner tip', () => {
  const r = evaluateTip(tip({ market: 'winner', outcome: 'away' }), finished(20, 20, 'draw'));
  assert.equal(r.state, 'void');
});

test('volleyball sets line: 3-1 is over 3.5 sets', () => {
  const r = evaluateTip(tip({ market: 'winner', outcome: 'home' }, [{ key: 'total', line: 3.5, outcome: 'under' }]), finished(3, 1, 'home'));
  assert.equal(r.state, 'won');
  assert.equal(r.markets[0].won, false);
});

test('MMA has no score but still settles on the winner', () => {
  const r = evaluateTip(tip({ market: 'winner', outcome: 'home' }), { status: { state: 'finished' }, score: null, winner: 'away' });
  assert.equal(r.state, 'lost');
});

test('postponed events void; live or scheduled events wait', () => {
  assert.equal(evaluateTip(tip({ market: '1x2', outcome: 'home' }), { status: { state: 'void', long: 'Postponed' } }).state, 'void');
  assert.equal(evaluateTip(tip({ market: '1x2', outcome: 'home' }), { status: { state: 'live' } }), null);
  assert.equal(evaluateTip(tip({ market: '1x2', outcome: 'home' }), undefined), null);
});

test('returns at bookmaker odds: pick and value selection', () => {
  const t = { prediction: { pick: { market: '1x2', outcome: 'home', odds: 2.1 }, value: { outcome: 'away', odds: 4 }, markets: [] } };
  assert.deepEqual(evaluateTip(t, finished(2, 1, 'home')).returns, { pick: 1.1, value: -1 });
  assert.deepEqual(evaluateTip(t, finished(0, 1, 'away')).returns, { pick: -1, value: 3 });
  // model-only tips have no price, so no return is recorded
  assert.equal(evaluateTip(tip({ market: '1x2', outcome: 'home' }), finished(1, 0, 'home')).returns, undefined);
});

test('closing line value: published price against the closing fair chance', () => {
  const prediction = { pick: { outcome: 'home', odds: 2.2 }, value: { outcome: 'away', odds: 4.0 } };
  const closing = { probabilities: { home: 0.5, draw: 0.27, away: 0.23 } };
  // 2.2 × 0.5 − 1 = +0.10 (beat the close); 4.0 × 0.23 − 1 = −0.08 (the market moved against it)
  assert.deepEqual(closingLineValue(prediction, closing), { pick: 0.1, value: -0.08 });
});

test('closing line value needs both a published price and closing chances', () => {
  assert.equal(closingLineValue({ pick: { outcome: 'home' } }, { probabilities: { home: 0.5, away: 0.5 } }), undefined);
  assert.equal(closingLineValue({ pick: { outcome: 'home', odds: 2 } }, null), undefined);
  assert.deepEqual(closingLineValue({ pick: { outcome: 'home', odds: 2 } }, { probabilities: { home: 0.5, away: 0.5 } }), { pick: 0 });
});

test('every goal line and a bookmaker points line settle on the score', () => {
  const t = tip({ market: '1x2', outcome: 'home' }, [
    { key: 'total', line: 1.5, outcome: 'over' },
    { key: 'total', line: 2.5, outcome: 'under', main: true },
    { key: 'total', line: 3.5, outcome: 'under' },
  ]);
  assert.deepEqual(evaluateTip(t, finished(2, 1, 'home')).markets.map((m) => m.won), [true, false, true]);
  const b = tip({ market: 'winner', outcome: 'home' }, [{ key: 'total', line: 224.5, outcome: 'under', main: true }]);
  assert.equal(evaluateTip(b, finished(115, 110, 'home')).markets[0].won, false); // 225 > 224.5
});
