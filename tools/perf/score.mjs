export const PROTOCOL_VERSION = 1;
export const BASELINE_SCORE = 100;

export const SCORE_METRICS = Object.freeze({
  classicNormalFrameCalibrationRatio: { weight: 0.15, warn: 1.08, fail: 1.16, label: 'Classic normal / host calibration' },
  classicHardFrameCalibrationRatio: { weight: 0.15, warn: 1.08, fail: 1.16, label: 'Classic hard / host calibration' },
  percussionHighFrameCalibrationRatio: { weight: 0.20, warn: 1.08, fail: 1.16, label: 'Batucada high / host calibration' },
  percussionMediumFrameCalibrationRatio: { weight: 0.15, warn: 1.10, fail: 1.20, label: 'Batucada medium / host calibration' },
  burstFrameCalibrationRatio: { weight: 0.15, warn: 1.10, fail: 1.20, label: 'Burst frame / host calibration' },
  tickCalibrationRatio: { weight: 0.10, warn: 1.10, fail: 1.20, label: 'Game tick / CPU calibration' },
  bundleBytes: { weight: 0.10, warn: 1.05, fail: 1.08, label: 'Built application bytes' },
});

// Additive ceilings make resource changes reviewable in concrete engine units.
export const RESOURCE_ALLOWANCE = Object.freeze({
  drawCalls: 1,
  triangles: 2500,
  programs: 1,
  textures: 2,
  geometries: 2,
  domNodes: 8,
});

export function median(values) {
  if (!Array.isArray(values) || !values.length) return null;
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function finiteMetric(metrics, key, source) {
  const value = metrics?.[key];
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${source} metric ${key} must be a positive finite number`);
  }
  return value;
}

export function scoreAgainstBaseline(current, baseline) {
  if (baseline?.protocolVersion !== PROTOCOL_VERSION) {
    throw new Error(`Unsupported performance baseline protocol: ${baseline?.protocolVersion ?? 'missing'}`);
  }

  const components = [];
  let weightedLog = 0;
  for (const [key, definition] of Object.entries(SCORE_METRICS)) {
    const baselineValue = finiteMetric(baseline.metrics, key, 'baseline');
    const currentValue = finiteMetric(current.metrics, key, 'current');
    const regressionRatio = currentValue / baselineValue;
    const componentScore = Math.max(50, Math.min(125, 100 / regressionRatio));
    weightedLog += definition.weight * Math.log(componentScore / 100);
    components.push({
      key,
      label: definition.label,
      baseline: baselineValue,
      current: currentValue,
      deltaPct: +((regressionRatio - 1) * 100).toFixed(2),
      score: +componentScore.toFixed(2),
      status: regressionRatio > definition.fail ? 'fail'
        : regressionRatio > definition.warn ? 'warn' : 'pass',
    });
  }

  const score = +(Math.exp(weightedLog) * 100).toFixed(1);
  const resources = [];
  for (const [key, allowance] of Object.entries(RESOURCE_ALLOWANCE)) {
    const baselineValue = baseline.resources?.[key];
    const currentValue = current.resources?.[key];
    if (!Number.isFinite(baselineValue) || !Number.isFinite(currentValue)) continue;
    const ceiling = baselineValue + allowance;
    resources.push({ key, baseline: baselineValue, current: currentValue, ceiling, status: currentValue > ceiling ? 'fail' : 'pass' });
  }

  const reasons = [];
  for (const component of components) {
    if (component.status !== 'pass') reasons.push(`${component.label} ${component.deltaPct >= 0 ? '+' : ''}${component.deltaPct}%`);
  }
  for (const resource of resources) {
    if (resource.status === 'fail') reasons.push(`${resource.key} ${resource.current} > ${resource.ceiling}`);
  }
  for (const invariant of current.invariants || []) {
    if (!invariant.pass) reasons.push(invariant.message || invariant.name);
  }

  const hardFailure = score < 92
    || components.some((component) => component.status === 'fail')
    || resources.some((resource) => resource.status === 'fail')
    || (current.invariants || []).some((invariant) => !invariant.pass);
  const warning = score < 97 || components.some((component) => component.status === 'warn');
  return {
    score,
    status: hardFailure ? 'fail' : warning ? 'warn' : 'pass',
    reasons,
    components,
    resources,
  };
}

export function validateProfileMatch(current, baseline) {
  const expected = baseline?.profile;
  const actual = current?.profile;
  const matches = expected?.rendererClass === actual?.rendererClass
    && expected?.angle === actual?.angle
    && JSON.stringify(expected?.viewport) === JSON.stringify(actual?.viewport);
  if (!matches) {
    throw new Error(`Performance profile mismatch: baseline=${JSON.stringify(expected)}, current=${JSON.stringify(actual)}`);
  }
}

export function formatReport(result, current, baseline) {
  const icon = result.status === 'pass' ? 'PASS' : result.status === 'warn' ? 'WARN' : 'FAIL';
  const lines = [
    `# Mobile performance: ${icon} (${result.score.toFixed(1)})`,
    '',
    `Commit: \`${current.commit}\`  `,
    `Baseline: \`${baseline.commit}\` (score ${BASELINE_SCORE.toFixed(1)})  `,
    `Profile: ${current.profile.viewport.width}x${current.profile.viewport.height} @ DPR ${current.profile.viewport.dpr}, ${current.profile.rendererClass}`,
    '',
    '| Metric | Baseline | Current | Delta | Status |',
    '| --- | ---: | ---: | ---: | --- |',
  ];
  for (const metric of result.components) {
    lines.push(`| ${metric.label} | ${formatValue(metric.key, metric.baseline)} | ${formatValue(metric.key, metric.current)} | ${signed(metric.deltaPct)}% | ${metric.status.toUpperCase()} |`);
  }
  lines.push('', '| Resource | Baseline | Current | Ceiling | Status |', '| --- | ---: | ---: | ---: | --- |');
  for (const resource of result.resources) {
    lines.push(`| ${resource.key} | ${resource.baseline} | ${resource.current} | ${resource.ceiling} | ${resource.status.toUpperCase()} |`);
  }
  lines.push('', 'Raw synchronized frame costs:', '');
  for (const fixture of current.fixtures || []) {
    lines.push(`- ${fixture.name}: ${fixture.frameMs.toFixed(3)} ms/frame, empty ${fixture.emptyFrameMs.toFixed(3)} ms, tick p95 ${fixture.tickP95Ms.toFixed(3)} ms, normalized spread ${fixture.frameCalibrationSpreadPct.toFixed(2)}%`);
  }
  if (result.reasons.length) lines.push('', 'Reasons: ' + result.reasons.join('; '));
  return `${lines.join('\n')}\n`;
}

function signed(value) { return `${value >= 0 ? '+' : ''}${value.toFixed(2)}`; }
function formatValue(key, value) {
  if (key === 'bundleBytes') return `${(value / 1024).toFixed(1)} KiB`;
  return Number(value).toFixed(3);
}
