import {snapshot,readText,ciFiles} from './snapshot.mjs';
import {reviewWithRegistries,incomplete,validChange} from './review.mjs';
import {createReport,digest,policyFor} from './report.mjs';
import {checkCI} from './ci-review.mjs';
import {checkSources} from './source-checks.mjs';
import {checkManifest} from './manifest.mjs';
import {record} from './locks.mjs';

const planPath = '.guardcycle/review.json';

export function readPlan(base) {
  const text = readText(base,planPath,true);
  return text === undefined ? undefined : JSON.parse(text);
}

function checkModule(control,subject,policy,now,evaluate) {
  let result;
  try { result = evaluate(); }
  catch { result = {checked:0,findings:[{rule:control+'-unreadable',decision:'incomplete'}]}; }
  return createReport({control,subject,policy,now,evidence:{sources:['git']},...result});
}

// Only the protected base supplies the plan and all external metadata.
// Recheck every configured path even when only the shared policy changed.
export async function reviewChange({repository,base,head,kind='pull_request',fork=false,
  lockfile,lookup=false,now=Date.now(),hours=72,catalogPath='.guardcycle/releases.json'}) {
  const subject = {kind,repository,base,head,path:planPath};
  if (!validChange(subject)) return incomplete('invalid-subject');
  const plan = readPlan(base);
  if (!record(plan) || !Array.isArray(plan.locks) || !plan.locks.length || plan.locks.length > 32 ||
      new Set(plan.locks).size !== plan.locks.length || (lockfile && !plan.locks.includes(lockfile)) ||
      plan.locks.some(path => !validChange({...subject,path})) ||
      (plan.manifests !== undefined && (!record(plan.manifests) ||
        Object.keys(plan.manifests).some(path => !plan.locks.includes(path)))) ||
      (plan.ci !== undefined && !record(plan.ci)) ||
      (plan.sources !== undefined && (!record(plan.sources) || !Array.isArray(plan.sources.paths) ||
        plan.sources.paths.length > 128))) return incomplete('invalid-review-plan',{subject,now});

  if (![hours,plan.hours ?? 72].every(n => Number.isInteger(n) && n >= 1 && n <= 8760)) {
    return incomplete('invalid-policy',{subject,now});
  }
  const minimum = Math.max(hours,plan.hours ?? hours);
  // Invalid base data must disable lookups without suppressing independent controls.
  function baseData(path, optional = false) {
    try { return snapshot(base,path,optional); }
    catch { return null; }
  }
  const catalog = baseData(catalogPath);
  const privatePackages = baseData('.guardcycle/private.json',true);
  const publicPackages = lookup ? baseData('.guardcycle/public-packages.json') : undefined;
  const policy = policyFor({plan_digest:digest(plan),minimum_age_hours:minimum,catalogPath,
    sources_digest:digest({publicPackages,privatePackages})});
  const reviews = [], controls = [], exclusions = [];
  for (const path of plan.locks) {
    const input = {subject:{...subject,path},now,hours:minimum,catalog,privatePackages,publicPackages,
      exceptions:plan.exceptions,advisories:plan.advisories};
    try {
      const before = snapshot(base,path), after = snapshot(head,path);
      const decision = await reviewWithRegistries({...input,before,after});
      reviews.push(decision);
      if (plan.manifests && Object.hasOwn(plan.manifests,path)) {
        const manifest = plan.manifests[path];
        controls.push(checkModule('manifest-review',input.subject,policy,now,() =>
          checkManifest({ecosystem:decision.ecosystem,before,after,
            beforeManifest:snapshot(base,manifest),afterManifest:snapshot(head,manifest)})));
      } else exclusions.push('manifest-review:'+path);
    } catch { reviews.push(incomplete('unreadable-git-input',input)); }
  }
  if (plan.ci) controls.push(checkModule('ci-review',subject,policy,now,() =>
    checkCI({before:ciFiles(base),after:ciFiles(head),required:plan.ci.required,external:plan.ci.external})));
  else exclusions.push('ci-review');
  if (plan.sources) controls.push(checkModule('source-checks',subject,policy,now,() => {
    const files = Object.fromEntries(plan.sources.paths.map(path => [path,readText(head,path,true)]));
    return checkSources({files,required:plan.sources.required});
  }));
  else exclusions.push('source-checks');

  const findings = reviews.flatMap(r => r.findings.map(f => ({...f,path:r.subject.path})));
  for (const module of controls) {
    for (const finding of module.findings) findings.push({path:module.subject.path,...finding});
    exclusions.push(...module.exclusions);
  }
  if (fork && plan.requires_private_build) findings.push({rule:'private-build-unavailable',decision:'incomplete'});
  const checked = reviews.reduce((sum,r) => sum+r.checked,0);
  return {...createReport({control:'change-review',subject,policy,now,checked,findings,exclusions,
    exceptions_applied:reviews.flatMap(r => r.exceptions_applied),evidence:{sources:['git','base-policy']}}),reviews,controls};
}
