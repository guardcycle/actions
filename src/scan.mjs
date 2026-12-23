import {createReport,digest,policyFor} from './report.mjs';
import {inventoryReport} from './delivery.mjs';

function readResults(input) {
  if (input?.SchemaVersion !== 2 || !Array.isArray(input.Results) || !input.Results.length) return;
  const components = [], risks = new Map();
  for (const row of input.Results) {
    if (!row || !Array.isArray(row.Packages ?? []) || !Array.isArray(row.Vulnerabilities ?? [])) return;
    for (const pkg of row.Packages ?? []) {
      components.push({type:row.Type,name:pkg?.Name,version:pkg?.Version});
    }
    for (const v of row.Vulnerabilities ?? []) {
      if (![v?.VulnerabilityID,v?.PkgName,v?.InstalledVersion,v?.Severity].every(x => typeof x === 'string' && x)) return;
      const key = [v.VulnerabilityID,v.PkgName,v.InstalledVersion].join(':');
      risks.set(key,{rule:'vulnerability',id:v.VulnerabilityID,component:v.PkgName+'@'+v.InstalledVersion,
        severity:v.Severity,fixed_version:v.FixedVersion ?? null});
    }
  }
  return {components,risks};
}

// Compare native Trivy JSON against a replay of the matching CycloneDX export.
// This profile is for an isolated demonstration. Callers choose a severity floor.
export function scanReport({build,metadata,direct,sbom,replay,now=Date.now(),maxAgeHours=24,threshold='CRITICAL'}) {
  const native = readResults(direct), repeated = readResults(replay);
  const inventory = inventoryReport({build,components:native?.components,source:'trivy',now});
  const findings = [];
  const missing = rule => findings.push({rule,decision:'incomplete'});
  const levels = ['LOW','MEDIUM','HIGH','CRITICAL'];
  const updated = Date.parse(metadata?.updated_at), scanned = Date.parse(metadata?.scanned_at);
  if (!Number.isInteger(maxAgeHours) || maxAgeHours <= 0 || !levels.includes(threshold)) missing('scan-policy');
  if (metadata?.scanner !== 'trivy' || !metadata.version || metadata.digest !== build?.digest ||
      !/@sha256:[a-f0-9]{64}$/.test(metadata.database) ||
      !(updated <= scanned && scanned <= now && now-updated < maxAgeHours*3600000)) missing('scan-data-unavailable');
  if (inventory.decision !== 'pass' || !repeated) missing('inventory-unavailable');
  const packages = list => list.map(c => JSON.stringify([c.type,c.name,c.version])).sort();
  if (repeated && digest(packages(repeated.components)) !== digest(packages(inventory.components))) {
    missing('replay-inventory-mismatch');
  }
  // The native layer order is authoritative. CycloneDX stores DiffIDs as
  // repeated properties, which may be sorted during export.
  if (build?.config_digest && ([direct,replay].some(r => r?.Metadata?.ImageID !== build.config_digest ||
      !Array.isArray(r.Metadata.DiffIDs) || !r.Metadata.DiffIDs.length ||
      r.Metadata.DiffIDs.some(id => typeof id !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(id))) ||
      direct.Metadata.DiffIDs.at(-1) !== build.artifact_digest ||
      digest(direct.Metadata.DiffIDs.toSorted()) !== digest(replay.Metadata.DiffIDs.toSorted()))) {
    missing('image-identity-mismatch');
  }
  const standard = sbom?.bomFormat === 'CycloneDX' && ['1.4','1.5','1.6','1.7'].includes(sbom.specVersion) &&
    Array.isArray(sbom.components) && sbom.components.length > 0;
  const names = new Set(standard ? sbom.components.map(c => c?.name+'@'+c?.version) : []);
  if (!standard || inventory.components.some(c => !names.has(c.name+'@'+c.version))) missing('sbom-incompatible');
  const risks = new Map([...native?.risks ?? [],...repeated?.risks ?? []]);
  for (const [key,risk] of risks) {
    const other = native?.risks.get(key);
    const severity = levels.indexOf(risk.severity);
    if (!other || !repeated?.risks.has(key) || other.severity !== risk.severity ||
        other.fixed_version !== risk.fixed_version) missing('replay-discrepancy');
    const worst = Math.max(severity,levels.indexOf(other?.severity));
    const decision = worst >= levels.indexOf(threshold) ? 'block' : severity < 0 ? 'incomplete':'pass';
    findings.push({...risk,decision});
  }
  if (!findings.length) findings.push({rule:'no-known-vulnerabilities',decision:'pass'});
  const report = createReport({control:'vulnerability-scan',subject:inventory.subject,now,
    checked:inventory.checked,findings,policy:policyFor({maxAgeHours,threshold}),
    evidence:{sources:['trivy','cyclonedx'],database:metadata?.database,updated_at:metadata?.updated_at,
      scanner_version:metadata?.version,scanned_at:metadata?.scanned_at,sbom_digest:digest([sbom])}});
  return {...report,inventory};
}
