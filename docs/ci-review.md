# Review CI references offline

`checkCI` reads text supplied by a trusted caller. Give it complete Git snapshots of workflows and local action manifests at both revisions. Read `required` and `external` exclusively from the protected base. No step runs and no reference is fetched.

```js
import {checkCI} from './src/ci-review.mjs';

const path = '.github/workflows/check.yml';
const control = 'demo/check@' + 'a'.repeat(40);
const before = {[path]: `on: pull_request
permissions: {}
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: ${control}`};
const after = {[path]: before[path].replace(control, 'demo/check@v1')};
const external = {[control]: 'runs:\n  using: node24\n  main: index.js'};
const result = checkCI({before, after, required: [control], external});
```

The example blocks the mutable tag on line 6 and reports removal of the exact required call. A requirement can also name a workflow path to check file presence. A path alone says nothing about its contents. Direct calls anywhere in local workflows count for presence. Require independent evidence of actual execution on the intended revision before promotion.

The result includes `findings`, a count of candidate and external documents inspected in `checked`, and `exclusions`. Each finding has a rule, decision and path. For reviewed external files the path is the exact reference. Pin changes show the previous and current reference and the current line. Pairing uses job and occurrence order, so reordered steps can appear as changes. Pinning establishes identity only. An explicit permission increase blocks. Removing a permission map makes inheritance uncertain.

## Supported profile

- Block mappings and step lists with simple keys, single-line values, explicit permissions (including simple inline permission maps), literal action and reusable workflow references, and container images. External Git references need 40 or 64 hexadecimal digits. Images need a SHA-256 digest.
- Supply reviewed YAML text for each exact external Git reference. The scanner follows those references once each, including composite children. It scans all supplied local manifests, including unused ones. Missing metadata, external relative calls and unsupported constructs such as aliases, multiline scripts and conditional execution yield incomplete coverage. A confirmed block can coexist with that result.
- Limits per document are 10,000 lines, 8,192 characters per line and 32 parent entries. Use a separate workflow validator. This narrow scanner cannot establish YAML validity, resolve execution order or repository defaults, detect every change in triggers or inspect scripts and image contents.
