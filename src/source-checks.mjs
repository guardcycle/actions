import {record} from './locks.mjs';

// Keep selectors and patterns in reviewed code. No candidate file defines a rule.
const analyzers = {
  secrets: {
    rule: 'literal-credential',
    applies: () => true,
    pattern: /(?<![\w$])(?:api[_-]?(?:token|key)|_authToken)["']?[ \t]*[:=][ \t]*(?:["'](?!\$)([^"'\r\n]+)["']|([\w+./~=-]+)(?=[ \t]*(?:$|[#;])))/gim,
  },
  config: {
    rule: 'npm-strict-ssl',
    applies: path => /(?:^|\/)\.npmrc$/.test(path),
    pattern: /^[ \t]*strict-ssl[ \t]*=[ \t]*false[ \t]*(?:[#;].*)?$/im,
  },
  sast: {
    rule: 'javascript-eval',
    applies: path => /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/i.test(path),
    pattern: /(?<![\w$.])eval\s*\(/,
  },
};

function validPath(path) {
  return /^[a-zA-Z0-9._/-]+$/.test(path) && !path.split('/').some(part => ['', '.', '..'].includes(part));
}

function incomplete(rule, path = null) {
  return {rule, decision: 'incomplete', path};
}

export function checkSources({files, required = Object.keys(analyzers)} = {}) {
  const findings = [];
  const exclusions = [];
  const sources = [];
  const paths = record(files) ? Object.keys(files).sort() : [];
  if (!paths.length) findings.push(incomplete('source-files-unavailable'));
  for (const path of paths) {
    const text = files[path];
    if (!validPath(path)) findings.push(incomplete('source-path-invalid'));
    else if (typeof text !== 'string' || /[\0\ufffd]/.test(text)) findings.push(incomplete('source-unreadable', path));
    else sources.push({path, text});
  }

  let checked = 0;
  const hidden = new Set();
  if (!Array.isArray(required) || !required.length) findings.push(incomplete('source-policy-invalid'));
  for (const analyzer of new Set(Array.isArray(required) ? required : [])) {
    if (typeof analyzer !== 'string' || !Object.hasOwn(analyzers, analyzer)) {
      findings.push(incomplete('source-analyzer-unavailable'));
      continue;
    }
    const {rule, applies, pattern} = analyzers[analyzer];
    const applicable = sources.filter(({path}) => applies(path));
    if (sources.length && !applicable.length) exclusions.push(analyzer + ':no-applicable-file');
    for (const {path, text} of applicable) {
      checked++;
      let match;
      if (analyzer === 'secrets') {
        // Also hide a path if a matched value occurs in its name.
        for (const hit of text.matchAll(pattern)) {
          const [, quoted, bare] = hit;
          if (bare && /^(?:process|import\.meta)\.env\.\w+$/.test(bare)) continue;
          match ??= hit;
          for (const name of paths) if (name.includes(quoted ?? bare)) hidden.add(name);
        }
      } else {
        match = pattern.exec(text);
      }
      if (match) {
        const line = 1 + (text.slice(0, match.index).match(/\r\n|[\r\n]/g)?.length ?? 0);
        findings.push({analyzer, rule, path, decision: 'block', line});
      } else {
        findings.push({analyzer, rule, path, decision: 'pass'});
      }
    }
  }
  if (!checked && !findings.length) findings.push(incomplete('source-no-applicable-files'));
  for (const finding of findings) if (hidden.has(finding.path)) finding.path = '[redacted]';
  return {findings, checked, exclusions};
}
