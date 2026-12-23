# Compare a resolved dependency set with build outputs

Use [checkResolved](../src/resolved.mjs) in an offline job with independently collected artifacts. Pass already resolved text and raw bytes from the same trusted build. Supply the approved Gradle verification file, pip index and platform tag from outside the proposed changes. Comparing two inputs controlled by the same PR cannot authenticate either one.

```js
import { checkResolved } from './src/resolved.mjs';

const java = checkResolved({ ecosystem: 'maven', tree, jar });
const runtime = checkResolved({ ecosystem: 'gradle', lock, verification,
  artifacts: { 'app-1.jar': jar } });
const python = checkResolved({ ecosystem: 'pip', requirements,
  index: 'https://packages.example.invalid/simple',
  tag: 'cp312-cp312-manylinux_2_17_x86_64',
  artifacts: { 'demo_lib-2.0-cp312-cp312-manylinux_2_17_x86_64.whl': wheel } });
```

The offline tests in the full source checkout build synthetic ZIP files in memory. Run `node --test test/resolved.test.mjs` with Node.js 24 and the Linux system Python 3 at `/usr/bin/python3`. These profiles use its isolated standard library for XML and ZIP input. No file is installed, written or executed from an archive. Unavailable tooling produces incomplete coverage.

## Supported profiles

- **Maven** accepts a [JSON dependency tree](https://maven.apache.org/plugins/maven-dependency-plugin/examples/tree-mojo.html) as text. Supply the project and at least one compile or runtime dependency, all unclassified JARs. The shaded JAR must retain the project's and dependencies' `META-INF/maven/<group>/<artifact>/pom.properties` descriptors with plain `groupId`, `artifactId` and `version` assignments. Either an absent or an extra coordinate blocks. A POM alone is insufficient. Descriptor comparison cannot detect undeclared bytecode without metadata.
- **Gradle** selects `runtimeClasspath` from [gradle.lockfile](https://docs.gradle.org/current/userguide/dependency_locking.html). Supply each runtime JAR by filename and the namespaced [verification XML](https://docs.gradle.org/current/userguide/securing_dependencies.html#verifying-dependencies) with one SHA-256 per matching group, name, version and JAR filename. Missing evidence is incomplete. An extra JAR or a checksum discrepancy blocks. XML declarations are supported. Comments and DTDs are outside the profile.
- **pip** accepts [requirements text](https://pip.pypa.io/en/stable/reference/requirements-file-format/) with one explicit HTTPS index, numeric `==` pins and a single `--hash=sha256:<hex>` per distribution. A changed or additional index, unexpected file, hash mismatch or [wheel](https://packaging.python.org/en/latest/specifications/binary-distribution-format/) identity mismatch blocks. The selected filename, internal name, version and single three-part tag must agree. Missing hashes and unreadable wheels leave coverage incomplete. RECORD must exist. This check compares the complete wheel's digest and does not verify each RECORD entry or resolve dependencies.

Use `Buffer` or `Uint8Array` for bytes. ZIP inspection supports up to 32 MiB per archive, 8,192 members and 512 KiB of selected metadata. The XML limit is 1,048,576 characters. Keep inputs small.

The [version 1.1 report](reports.md#consume-the-result) has control `resolved-review`. A `jar` subject carries the SHA-256 of the JAR bytes. An `artifact-set` subject hashes sorted pairs of filenames and prefixed SHA-256 digests. The pip subject includes the platform tag. Policy binds the resolution input plus the Gradle verification file or pip index where applicable.

`checked` counts completed checks. The optional zero-based `entry` identifies a unique Maven coordinate in traversal order or a logical non-comment line of the lock or requirements. Names, URLs, archive content and parser diagnostics stay out of reports. Read both decision and coverage, including when a changed index blocks alongside a missing hash.
