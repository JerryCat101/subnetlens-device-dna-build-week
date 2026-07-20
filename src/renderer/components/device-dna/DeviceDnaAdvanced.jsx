import React, { useMemo } from 'react';
import { AnimatedDisclosure, Icon, StatusBadge } from './DeviceDnaPrimitives';
import {
  asArray,
  displayText,
  firstValue,
  percent,
  privacyLists,
  redactForAi,
} from './deviceDnaUtils';

function DetailCard({ icon, title, subtitle, children, className = '' }) {
  return (
    <section className={`dna-detail-card ${className}`.trim()}>
      <div className="dna-detail-title">
        <span className="dna-detail-icon"><Icon name={icon} className="h-4 w-4" /></span>
        <div className="min-w-0">
          <h3>{title}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function IdentityDetails({ activeCase }) {
  const localLabel = activeCase?.localLabel || activeCase?.name || 'Unlabelled device';
  const localAddress = activeCase?.localAddress || activeCase?.address || 'Address retained locally';
  const alias = activeCase?.alias || 'private-device';
  const recordedReplay = activeCase?.source === 'recorded';
  return (
    <DetailCard icon="lock" title="Identity boundary" subtitle="The mapping exists only on this computer">
      <div className="dna-identity-details">
        <div>
          <span>Local device</span>
          <strong title={displayText(localLabel)}>{displayText(localLabel)}</strong>
          <code title={displayText(localAddress)}>{displayText(localAddress)}</code>
        </div>
        <Icon name="arrow" className="h-6 w-6 flex-none text-violet-300" />
        <div>
          <span>{recordedReplay ? 'Recorded reference' : 'Private reference'}</span>
          <strong className="font-mono">{alias}</strong>
          <small>{recordedReplay ? 'Synthetic replay only - not sent to AI' : 'Used by the AI'}</small>
        </div>
      </div>
    </DetailCard>
  );
}

function evidenceItems(activeCase) {
  return asArray(activeCase?.evidence).map((item, index) => ({
    ...item,
    _key: `evidence-${item?.id || index}`,
    _kind: 'Existing scan',
  }));
}

function EvidenceDetails({ activeCase }) {
  const items = useMemo(() => evidenceItems(activeCase), [activeCase]);
  return (
    <DetailCard icon="radar" title="Evidence" subtitle={`${items.length} observation${items.length === 1 ? '' : 's'} recorded`}>
      {items.length === 0 ? (
        <p className="dna-detail-empty">No evidence has been recorded yet.</p>
      ) : (
        <ol className="dna-evidence-list">
          {items.map((item) => {
            const title = displayText(firstValue(item, ['title', 'label', 'name', 'type'], 'Observation'));
            const summary = displayText(firstValue(item, ['summary', 'description', 'result', 'value', 'detail', 'error'], 'Recorded locally'));
            const status = firstValue(item, ['status', 'state'], 'complete');
            return (
              <li key={item._key}>
                <div className="dna-evidence-head">
                  <div>
                    <strong>{title}</strong>
                    <span>{item._kind}</span>
                  </div>
                  <StatusBadge status={status} />
                </div>
                <p>{summary}</p>
                {item?.facts && typeof item.facts === 'object' && (
                  <div className="dna-fact-list">
                    {Object.entries(item.facts).slice(0, 8).map(([name, value]) => (
                      <code key={name}><span>{name}:</span> {displayText(value, 'none')}</code>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </DetailCard>
  );
}

function CheckDetails({ activeCase }) {
  const checks = asArray(activeCase?.probes);
  const subtitle = checks.length + ' check request' + (checks.length === 1 ? '' : 's') + ' recorded separately from evidence';
  return (
    <DetailCard icon="shield" title="Permissioned checks" subtitle={subtitle}>
      {checks.length === 0 ? (
        <p className="dna-detail-empty">No additional local check has been requested.</p>
      ) : (
        <ol className="dna-evidence-list dna-check-list">
          {checks.map((item, index) => {
            const title = displayText(firstValue(item, ['title', 'label', 'name', 'type'], 'Local check ' + (index + 1)));
            const status = firstValue(item, ['status', 'state'], 'recorded');
            const result = displayText(firstValue(item, ['summary', 'description', 'result', 'detail', 'error'], 'The request was recorded locally.'));
            return (
              <li key={item?.id || 'check-' + index}>
                <div className="dna-evidence-head">
                  <div><strong>{title}</strong><span>Permissioned local action</span></div>
                  <StatusBadge status={status} />
                </div>
                <p>{result}</p>
                {item?.evidenceId && <small className="dna-check-evidence-link">Produced evidence: {item.evidenceId}</small>}
              </li>
            );
          })}
        </ol>
      )}
    </DetailCard>
  );
}

function HypothesisDetails({ hypotheses }) {
  const items = asArray(hypotheses);
  return (
    <DetailCard icon="brain" title="Possible matches" subtitle="Alternatives considered before the conclusion">
      {items.length === 0 ? (
        <p className="dna-detail-empty">Possible matches will appear during an investigation.</p>
      ) : (
        <ol className="dna-hypothesis-list">
          {items.map((item, index) => {
            const label = typeof item === 'string'
              ? item
              : displayText(firstValue(item, ['label', 'name', 'deviceType', 'type', 'title'], `Possibility ${index + 1}`));
            const scoreValue = typeof item === 'object' ? Number(firstValue(item, ['confidence', 'score', 'probability'], Number.NaN)) : Number.NaN;
            const score = Number.isFinite(scoreValue) ? Math.max(0, Math.min(100, Math.round(scoreValue))) : null;
            const reason = typeof item === 'object' ? displayText(firstValue(item, ['reasoning', 'reason', 'summary', 'evidence'], '')) : '';
            return (
              <li key={item?.id || `${label}-${index}`}>
                <div><strong>{label}</strong>{score != null && <span>{score}%</span>}</div>
                {score != null && <div className="dna-confidence-track"><span style={{ width: `${score}%` }} /></div>}
                {reason && <p>{reason}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </DetailCard>
  );
}

function PrivacyDetails({ workspace, activeCase }) {
  const privacy = workspace?.privacy || {};
  const { shared, blocked } = privacyLists(privacy);
  const supplied = firstValue(privacy, ['preview', 'sharingPreview', 'payloadPreview', 'payload'], null);
  const fallback = {
    device_reference: activeCase?.alias || null,
    observations: asArray(activeCase?.evidence).slice(-4).map((item) => ({
      type: displayText(firstValue(item, ['type', 'name', 'label'], 'observation')),
      summary: displayText(firstValue(item, ['summary', 'value', 'result'], 'recorded')),
    })),
  };
  const preview = redactForAi(supplied || fallback);
  return (
    <DetailCard icon="shield" title="Privacy details" subtitle="A preview of the boundary enforced before AI access">
      <div className="dna-privacy-columns">
        <div>
          <h4>May be shared</h4>
          <ul>{shared.map((item, index) => <li key={`${item}-${index}`}><Icon name="check" className="h-3.5 w-3.5" />{item}</li>)}</ul>
        </div>
        <div>
          <h4>Always kept here</h4>
          <ul>{blocked.map((item, index) => <li key={`${item}-${index}`}><Icon name="lock" className="h-3.5 w-3.5" />{item}</li>)}</ul>
        </div>
      </div>
      <AnimatedDisclosure
        className="dna-payload-details"
        summary={<span>View sanitized data preview</span>}
      >
        <pre>{JSON.stringify(preview, null, 2)}</pre>
      </AnimatedDisclosure>
    </DetailCard>
  );
}

function readableModel(status) {
  const supplied = displayText(status?.modelLabel || status?.modelName || status?.model).trim();
  if (!supplied) return '';
  return supplied
    .replace(/^gpt-/i, 'GPT-')
    .replace(/-(terra|sol)$/i, (_, name) => ' ' + name.charAt(0).toUpperCase() + name.slice(1).toLowerCase());
}

function ConnectionDetails({ server, codexStatus }) {
  const connected = codexStatus?.ready === true;
  const listening = String(server?.state).toLowerCase() === 'listening';
  const provider = codexStatus?.provider === 'openai-api' ? 'OpenAI API' : codexStatus?.provider === 'local-codex' ? 'Local Codex' : 'Not selected';
  return (
    <DetailCard icon="server" title="AI connection details" subtitle="The provider and local privacy boundary">
      <div className="dna-connection-details">
        <div><span>Provider</span><code>{provider}</code></div>
        <div><span>Connection</span><StatusBadge status={connected ? 'complete' : codexStatus?.state || 'waiting'}>{connected ? 'Ready' : undefined}</StatusBadge></div>
        <div><span>Local privacy guard</span><StatusBadge status={listening ? 'complete' : server?.state || 'waiting'}>{listening ? 'Ready' : undefined}</StatusBadge></div>
        {codexStatus?.version && <div><span>Version</span><code>{codexStatus.version}</code></div>}
        {readableModel(codexStatus) && <div><span>AI model</span><code>{readableModel(codexStatus)}</code></div>}
        {server?.url && <div className="is-stacked"><span>Local MCP address</span><code>{server.url}</code></div>}
      </div>
    </DetailCard>
  );
}

function RuleDetails({ activeCase }) {
  const ruleTest = activeCase?.ruleTest;
  const installedRule = activeCase?.installedRule;
  if (!ruleTest && !installedRule) return null;
  const test = ruleTest && typeof ruleTest === 'object' ? ruleTest : {};
  const candidate = installedRule?.candidate || test.candidate || installedRule || test;
  const title = displayText(firstValue(candidate, ['name', 'title', 'ruleName'], 'Proposed recognition rule'));
  const summary = displayText(firstValue(test, ['summary', 'description', 'result'], installedRule
    ? 'Saved locally. Future matches do not need AI.'
    : 'The recognition rule was checked against local comparison data.'));
  const matches = firstValue(test, ['matches', 'matchCount', 'matchedDevices', 'truePositives'], null);
  const falsePositives = firstValue(test, ['falsePositives', 'collisionCount', 'conflicts'], null);
  return (
    <DetailCard icon="dna" title="Local recognition rule" subtitle={installedRule ? 'Saved on this computer' : 'Verification result'}>
      <div className="dna-rule-details">
        <strong>{title}</strong>
        <p>{summary}</p>
        {(matches != null || falsePositives != null) && (
          <div>
            {matches != null && <span><small>Matches</small><b>{displayText(matches, '—')}</b></span>}
            {falsePositives != null && <span><small>False positives</small><b>{displayText(falsePositives, '—')}</b></span>}
          </div>
        )}
      </div>
    </DetailCard>
  );
}

export default function DeviceDnaAdvanced({ workspace, activeCase, codexStatus }) {
  return (
    <AnimatedDisclosure
      className="dna-technical-details"
      summary={(
        <>
          <span><Icon name="info" className="h-5 w-5" />Technical details</span>
          <span className="dna-details-hint">Evidence, privacy and connection information</span>
        </>
      )}
      panelInnerClassName="dna-details-grid"
      chevronClassName="dna-disclosure-chevron dna-details-chevron h-5 w-5"
    >
      <IdentityDetails activeCase={activeCase} />
      <EvidenceDetails activeCase={activeCase} />
      <CheckDetails activeCase={activeCase} />
      <HypothesisDetails hypotheses={activeCase?.hypotheses} />
      <PrivacyDetails workspace={workspace} activeCase={activeCase} />
      <ConnectionDetails server={workspace?.server || {}} codexStatus={codexStatus} />
      <RuleDetails activeCase={activeCase} />
    </AnimatedDisclosure>
  );
}
