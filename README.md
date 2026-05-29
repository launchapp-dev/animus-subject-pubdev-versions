# animus-subject-pubdev-versions

pub.dev package version subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-pubdev-versions --signature-policy strict
```

## Configuration

Required environment:

- `PUBDEV_PACKAGE`

Optional environment:

- `PUBDEV_HOSTED_URL` defaults to `https://pub.dev`.
- `PUBDEV_VERSION` filters a specific package version locally.
- `PUBDEV_QUERY` applies a local text query to list calls.
- `PUBDEV_LIMIT` caps list calls between 1 and 500 versions.
- `PUBDEV_INCLUDE_METADATA` controls score and publisher metadata fetches.

## Subject Kind

This plugin serves `pubdev.version` subjects. Subject ids are shaped as:

```text
pubdev.version:http:1.6.0
```

The plugin lists and reads pub.dev package versions. Published timestamps,
retraction/discontinuation state, archive checksums, pubspec metadata,
publisher IDs, score metadata, platform/runtime/license tags, dependencies,
topics, and advisory timestamps are preserved in `custom`.
