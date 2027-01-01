import type { PresentationSpec } from './types';

function fields(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
}
function label(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 320) : '';
}

function swatches(input: unknown) {
  const palette = Array.isArray(input) ? input : fields(input);
  return Object.entries(palette).flatMap(([key, value]) => {
    const hex = label(value);
    return /^#[\da-f]{6}$/i.test(hex) ? [{ role: Array.isArray(palette) ? '' : key, hex }] : [];
  }).slice(0, 8);
}

export function GameArtBoard({ visual }: { visual: PresentationSpec['visualSystem'] }) {
  const tokens = fields(visual?.tokens);
  const colors = swatches(tokens.palette);
  const focus = label(visual?.hierarchy);
  const references = (Array.isArray(visual?.references) ? visual.references : []).slice(0, 4).map(raw => {
    const ref = fields(raw);
    return [label(ref.source) || label(raw), label(ref.learn)].filter(Boolean).join(' · ');
  }).filter(Boolean);
  const ideas = (Array.isArray(tokens.concepts) ? tokens.concepts : []).map(fields)
    .filter(item => label(item.name) && label(item.brief)).slice(0, 3);
  if (!ideas.length && !references.length && !colors.length && !focus) return null;

  return <div className="tf-art-board" data-testid="game-art-board">
    {focus && <div><strong>视线顺序</strong>　{focus}</div>}
    {!!colors.length && <div className="tf-art-colors">
      {colors.map(({ role, hex }, i) => <div key={i}>
        <span style={{ backgroundColor: hex }} />
        <small>{role}</small> <code>{hex}</code>
      </div>)}
    </div>}
    {!!ideas.length && <details className="tf-fold">
      <summary>查看构图与配色提案（{ideas.length}）</summary>
      <div className="tf-pres-grid">{ideas.map((item, i) => <section key={i} className="tf-pres-box">
        <strong>{label(item.name)}</strong>
        <div className="tf-art-strip">{swatches(item.palette).map(({ hex }, n) =>
          <span key={n} style={{ backgroundColor:hex }} title={hex} />)}</div>
        <div>{label(item.brief)}</div>
      </section>)}</div>
    </details>}
    {!!references.length && <div><strong>参考与学习点</strong>
      <ul className="tf-pres-list">{references.map((ref, i) => <li key={i}>{ref}</li>)}</ul>
    </div>}
  </div>;
}
