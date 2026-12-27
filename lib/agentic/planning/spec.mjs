import { separateLatencyProposals } from '../latency-targets.mjs';
import { normalizeExperienceContract } from '../spec/experience-contract.mjs';
import { nfrChannelFields } from '../spec/nfr-channel.mjs';
import { normalizePresentationSpec } from '../spec/presentation-spec.mjs';
import { hash, normalizeStringList } from './fields.mjs';

function requirementIntent(item) {
  const intent={};
  for (const key of ['kind','category','statement']) {
    if (typeof item[key]==='string') intent[key]=item[key].trim();
  }
  if (item.requiresBoundary===true) intent.requiresBoundary=true;
  if (typeof item.acceptance==='string') intent.acceptance=[item.acceptance];
  if (Array.isArray(item.acceptance)) intent.acceptance=normalizeStringList(item.acceptance);
  return intent;
}

function normalizeSpecRequirementItem(item, idx) {
  if (!item || typeof item !== 'object') return null;
  const title = String(item.title || item.summary || '').trim();
  const description = String(item.description || item.detail || item.statement || title).trim();
  if (!title && !description) return null;
  const id = typeof item.id === 'string' && /^REQ-\d+$/u.test(item.id.trim())
    ? item.id.trim()
    : `REQ-${String(idx + 1).padStart(3, '0')}`;
  return {
    id,
    ...requirementIntent(item),
    title: title || description.slice(0, 40),
    description,
    sourceQuote: String(item.sourceQuote || description).trim(),
    ...(/^PRD-\d+$/u.test(item.prdId) ? { prdId: item.prdId } : {}),
  };
}

function buildFallbackSpecRequirements(features, requirements) {
  const bullets = features.length ? features : [String(requirements || '').trim().slice(0, 200) || '实现用户需求的核心功能'];
  return bullets.map((line, idx) => ({
    id: `REQ-${String(idx + 1).padStart(3, '0')}`,
    title: line.length > 36 ? `${line.slice(0, 36)}…` : line,
    description: line,
    sourceQuote: line,
  }));
}

function normalizeSpecNfrs(rawNfrs) {
  return (Array.isArray(rawNfrs) ? rawNfrs : [])
    .filter(item => item && typeof item === 'object')
    .map((item, idx) => {
      const requirement = String(item.requirement || item.description || '').trim();
      const metric = String(item.metric || '').trim();
      const testableClause = String(item.testableClause || metric || requirement).trim();
      if (!requirement && !testableClause) return null;
      const id = typeof item.id === 'string' && /^NFR-\d+$/u.test(item.id.trim())
        ? item.id.trim()
        : `NFR-${String(idx + 1).padStart(3, '0')}`;
      return {
        id,
        category: String(item.category || 'usability').trim().toLowerCase(),
        requirement: requirement || testableClause,
        metric: metric || testableClause,
        testableClause,
        ...nfrChannelFields(item),
      };
    })
    .filter(Boolean);
}

export function normalizeSpec(parsed, requirements = '', metricBasis = requirements) {
  const raw = parsed && typeof parsed === 'object' ? parsed : {};
  const presentationSpec = normalizePresentationSpec(raw.presentationSpec);
  const features = normalizeStringList(raw.features);
  const rawReqs = Array.isArray(raw.requirements) ? raw.requirements : [];
  let structuredReqs = rawReqs.map(normalizeSpecRequirementItem).filter(Boolean);
  if (!structuredReqs.length) structuredReqs = buildFallbackSpecRequirements(features, requirements);

  const seenIds = new Set();
  structuredReqs = structuredReqs.map((req, idx) => {
    const id = seenIds.has(req.id) ? `REQ-${String(idx + 1).padStart(3, '0')}` : req.id;
    seenIds.add(id);
    return { ...req, id };
  });

  const { accepted: nonFunctionalRequirements } = separateLatencyProposals(normalizeSpecNfrs(raw.nonFunctionalRequirements), metricBasis);
  const spec = {
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Web Application',
    summary: typeof raw.summary === 'string' ? raw.summary.trim() : '',
    persistenceRequired: Boolean(raw.persistenceRequired),
    features,
    dataModel: normalizeStringList(raw.dataModel),
    apiRoutes: normalizeStringList(raw.apiRoutes),
    ...(Array.isArray(raw.protectedRoutes) ? { protectedRoutes: normalizeStringList(raw.protectedRoutes) } : {}),
    ...(Array.isArray(raw.publicRoutes) ? { publicRoutes: normalizeStringList(raw.publicRoutes) } : {}),
    ...(presentationSpec ? {presentationSpec} : {}),
    ...(raw.experienceContract ? { experienceContract: normalizeExperienceContract(raw.experienceContract) } : {}),
    uiFlows: normalizeStringList(raw.uiFlows),
    edgeCases: normalizeStringList(raw.edgeCases),
    requirements: structuredReqs,
    ...(nonFunctionalRequirements.length ? { nonFunctionalRequirements } : {}),
  };
  return { spec, specHash: hash(JSON.stringify(spec)) };
}
