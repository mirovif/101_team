import { buildPlan } from '../src/strategy.mjs';
import { PILOT_PRICE_RUBLES, buildFaqPost, normalizeFaqBrief, postsFor } from '../src/pilot-content.mjs';

export default async function handle(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Используйте POST.' });
  }

  let brief = request.body;
  if (typeof brief === 'string') {
    try {
      brief = JSON.parse(brief);
    } catch {
      return response.status(400).json({ error: 'Передайте бриф в формате JSON.' });
    }
  }
  if (!brief || typeof brief !== 'object' || Array.isArray(brief)) {
    return response.status(400).json({ error: 'Передайте бриф в формате JSON.' });
  }
  if (Buffer.byteLength(JSON.stringify(brief)) > 16 * 1024) {
    return response.status(413).json({ error: 'Бриф слишком длинный.' });
  }

  const faq = normalizeFaqBrief(brief);
  if (faq.errors.length) return response.status(422).json({ errors: faq.errors });
  const plan = await buildPlan({ ...brief, strategyCost: PILOT_PRICE_RUBLES });
  if (plan.errors) return response.status(422).json({ errors: plan.errors });

  const post = buildFaqPost(faq, plan.brief.channel);
  return response.status(200).json({ status: 'plan_ready', plan, posts: postsFor(plan, 'B', post) });
}
