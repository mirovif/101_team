import test from "node:test";
import assert from "node:assert/strict";
import { summarizeProgress } from "../deploy/vercel/public/progress-ui.mjs";

test("progress summary distinguishes explicit zero from an unreported metric", () => {
  const campaign = {
    brief: { budget: 5000 },
    progress: [
      { day: 1, orders: 0, inquiries: 3, visits: null, spend: 125.55 },
      { day: 2, orders: null, inquiries: 0, visits: 2, spend: null },
    ],
    videoPlan: [{ limitRub: 300 }, { limitRub: 200 }],
  };
  const result = summarizeProgress(campaign);
  assert.deepEqual(result.totals, { orders: 0, inquiries: 3, visits: 2 });
  assert.deepEqual(result.knownCounts, {
    orders: 1,
    inquiries: 2,
    visits: 1,
    spend: 1,
  });
  assert.equal(result.spent, 125.55);
  assert.equal(result.videoReserved, 500);
  assert.equal(result.remaining, 4374.45);
  assert.equal(result.reportedDays, 2);
  assert.equal(result.lastDay, 2);
});

test("an empty report keeps metrics unknown and overspending leaves zero available", () => {
  const empty = summarizeProgress({ brief: { budget: 0 } });
  assert.equal(empty.knownCounts.orders, 0);
  assert.equal(empty.knownCounts.spend, 0);
  assert.equal(empty.reportedDays, 0);
  const overspent = summarizeProgress({
    brief: { budget: 100 },
    progress: [
      { day: 1, orders: null, inquiries: null, visits: null, spend: 125.55 },
    ],
  });
  assert.equal(overspent.remaining, 0);
  assert.equal(overspent.overspent, 25.55);
});
