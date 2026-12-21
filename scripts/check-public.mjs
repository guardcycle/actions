import assert from 'node:assert/strict';
import {reviewWithRegistries} from '../src/review.mjs';

// Public integration probe only. No inputs, consumer files, tokens or installs.
const reference = 'f16e1d5863e37f8d8c2a01719f5b34baa2b714d3';
const cases = [
  {
    provider:'npm',
    publicPackages:{npm:['is-number']},
    before:{lockfileVersion:3,packages:{'':{}}},
    after:{lockfileVersion:3,packages:{'':{},'node_modules/is-number':{
      version:'7.0.0',resolved:'https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz',
      integrity:'sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==',
    }}},
  },
  {
    provider:'packagist',
    publicPackages:{composer:['psr/log']},
    before:{packages:[],'packages-dev':[]},
    after:{packages:[{
      name:'psr/log',version:'3.0.2',
      source:{type:'git',url:'https://github.com/php-fig/log.git',reference},
      dist:{type:'zip',url:'https://api.github.com/repos/php-fig/log/zipball/'+reference,reference,shasum:''},
    }],'packages-dev':[]},
  },
];

await Promise.all(cases.map(async ({provider,...input}) => {
  const result = await reviewWithRegistries({...input,catalog:{}});
  const [finding] = result.findings;
  assert.equal(finding.evidence_source,provider);
  assert.equal(result.coverage,'complete',provider+' '+finding.rule);
  assert.equal(result.decision,'pass',provider+' '+finding.rule);
  const expected = provider === 'packagist' ? '2024-09-11T13:21:14Z' : '2018-07-04T15:08:58.238Z';
  assert.equal(finding.published_at,expected);
  console.log(provider,finding.component,finding.published_at);
}));
