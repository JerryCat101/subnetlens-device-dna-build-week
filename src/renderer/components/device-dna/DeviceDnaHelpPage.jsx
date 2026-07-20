import React from 'react';
import { Icon } from './DeviceDnaPrimitives';
import './device-dna-help.css';

const go = (page) => window.dispatchEvent(new CustomEvent('navigate-to-' + page));

function NavButton({ page, icon, children, secondary = false }) {
  return (
    <button type="button" className={'dna-help-action ' + (secondary ? 'is-secondary' : 'is-primary')} onClick={() => go(page)}>
      <Icon name={icon} className="h-5 w-5" />
      {children}
      <Icon name="arrow" className="h-4 w-4 dna-help-arrow" />
    </button>
  );
}

function HelpCard({ icon, title, tone = 'violet', children }) {
  return (
    <article className={'dna-help-card is-' + tone}>
      <span className="dna-help-card-icon"><Icon name={icon} className="h-6 w-6" /></span>
      <div><h3>{title}</h3>{children}</div>
    </article>
  );
}

const codexSteps = [
  ['Open Device DNA', <>Select Device DNA in the sidebar, then select <strong>Codex on this PC</strong>.</>],
  ['Connect deliberately', <>Press <strong>Connect with Codex</strong>. Nothing connects merely because the app opened.</>],
  ['Sign in once', <>If prompted, open Codex and sign in with ChatGPT. Return here and press <strong>Check again</strong>.</>],
  ['Choose a device and ask', <>In Devices, select an unknown device and choose <strong>Identify this device</strong>.</>],
];

const trouble = [
  ['Codex is not detected', <>Use <strong>Install or update Codex</strong>, finish the installation, then press <strong>Check again</strong>.</>],
  ['Codex needs sign-in', <>Choose <strong>Open Codex</strong>, sign in with ChatGPT, return to Subnetlens, and refresh.</>],
  ['No devices appear', <>Open Network Map, confirm the interface and subnet, then press <strong>Scan Network</strong>.</>],
  ['You only need to see the flow', <>Open the recorded synthetic sample. It uses neither this network nor AI.</>],
];

export default function DeviceDnaHelpPage() {
  return (
    <div className="dna-help-page" data-testid="device-dna-help-page">
      <span className="dna-help-glow one" aria-hidden="true" />
      <span className="dna-help-glow two" aria-hidden="true" />
      <main className="dna-help-content">
        <section className="dna-help-hero" aria-labelledby="dna-help-title">
          <div>
            <p className="dna-help-eyebrow"><Icon name="dna" className="h-4 w-4" />Device DNA guide</p>
            <h1 id="dna-help-title">Understand an unknown device without the guesswork.</h1>
            <p className="dna-help-lead">Scan, choose a device, and ask for a plain-language explanation backed by evidence Subnetlens already recorded.</p>
            <div className="dna-help-actions">
              <NavButton page="device-dna" icon="spark">Open Device DNA</NavButton>
              <NavButton page="map" icon="radar" secondary>Scan the network</NavButton>
            </div>
          </div>
          <div className="dna-help-route" aria-label="Device DNA workflow">
            {[
              ['1', 'Scan', 'Find devices on your network'],
              ['2', 'Select', 'Choose the device to explain'],
              ['3', 'Ask', 'Review the evidence-led answer'],
            ].map(([number, title, text]) => (
              <div key={number}><span>{number}</span><strong>{title}</strong><small>{text}</small></div>
            ))}
          </div>
        </section>

        <section className="dna-help-section" aria-labelledby="dna-help-codex">
          <header>
            <p className="dna-help-eyebrow">Recommended live path</p>
            <h2 id="dna-help-codex">Connect with Codex on this PC</h2>
            <p>Device DNA waits for you to choose a connection and press Connect.</p>
          </header>
          <ol className="dna-help-steps">
            {codexSteps.map(([title, text], index) => (
              <li key={title}><span>{index + 1}</span><div><h3>{title}</h3><p>{text}</p></div></li>
            ))}
          </ol>
          <div className="dna-help-api-note"><Icon name="key" className="h-5 w-5" /><p><strong>Prefer your own API key?</strong> The optional connection is available from Device DNA and is not required for the judge walkthrough. A successfully validated key is encrypted with Windows safeStorage and is never sent to a Subnetlens server.</p></div>
        </section>

        <section className="dna-help-split" aria-label="Fallback and privacy">
          <HelpCard icon="flask" title="No connection? Use the safe sample" tone="cyan">
            <p>The recorded sample is synthetic. Opening it does not scan the current network, contact Codex, or send a request to AI.</p>
            <ol>
              <li>Open Device DNA.</li>
              <li>Expand <strong>Cannot connect right now?</strong></li>
              <li>Choose <strong>View recorded sample</strong>.</li>
            </ol>
            <button type="button" onClick={() => go('device-dna')}>Open the sample area <Icon name="arrow" className="h-4 w-4" /></button>
          </HelpCard>
          <HelpCard icon="shield" title="What stays private" tone="emerald">
            <p>Subnetlens minimizes evidence before it reaches your chosen AI connection.</p>
            <ul className="dna-help-checks">
              <li><Icon name="check" className="h-4 w-4" />Raw device identifiers, including addresses and names, remain on this PC.</li>
              <li><Icon name="check" className="h-4 w-4" />Credentials are excluded from the AI evidence package.</li>
              <li><Icon name="check" className="h-4 w-4" />Model processing still uses OpenAI through Codex.</li>
              <li><Icon name="check" className="h-4 w-4" />Optional extra network checks ask for permission first.</li>
            </ul>
          </HelpCard>
        </section>

        <section className="dna-help-section" aria-labelledby="dna-help-places">
          <header><p className="dna-help-eyebrow">Three focused surfaces</p><h2 id="dna-help-places">Know where to go</h2></header>
          <div className="dna-help-places">
            <HelpCard icon="dna" title="Device DNA"><p>Connect, ask questions, and review the evidence receipt.</p><button type="button" onClick={() => go('device-dna')}>Open Device DNA <Icon name="arrow" className="h-4 w-4" /></button></HelpCard>
            <HelpCard icon="radar" title="Network Map"><p>Choose the interface and subnet, scan, and see the discovered network.</p><button type="button" onClick={() => go('map')}>Open Network Map <Icon name="arrow" className="h-4 w-4" /></button></HelpCard>
            <HelpCard icon="device" title="Devices"><p>Search results, inspect details, and send one device to Device DNA.</p><button type="button" onClick={() => go('devices')}>Open Devices <Icon name="arrow" className="h-4 w-4" /></button></HelpCard>
          </div>
        </section>

        <section className="dna-help-section dna-help-trouble" aria-labelledby="dna-help-trouble">
          <header><p className="dna-help-eyebrow">Quick recovery</p><h2 id="dna-help-trouble">If something is not ready</h2></header>
          <div>{trouble.map(([title, text]) => <article key={title}><h3>{title}</h3><p>{text}</p></article>)}</div>
        </section>
      </main>
    </div>
  );
}

