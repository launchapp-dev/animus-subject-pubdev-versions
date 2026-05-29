import { describe, expect, it } from "vitest";
import {
  isPrerelease,
  labelsFromVersion,
  matchesFilters,
  nativeStatus,
  packagePath,
  parseVersionId,
  publisherPath,
  scorePath,
  statusFromVersion,
  subjectFromVersion,
  toIso,
  versionSubjectId,
  versionsFromPackage,
} from "./index";

const config = {
  hostedUrl: "https://pub.dev",
  packageName: "http",
  limit: 100,
  includeMetadata: true,
};

const metadata = {
  publisher: { publisherId: "dart.dev" },
  score: {
    grantedPoints: 160,
    maxPoints: 160,
    likeCount: 8443,
    downloadCount30Days: 8835622,
    tags: ["publisher:dart.dev", "sdk:dart", "sdk:flutter", "platform:web", "license:bsd-3-clause"],
  },
};

const pkg = {
  name: "http",
  advisoriesUpdated: "2026-05-04T16:03:47.124153Z",
  latest: {
    version: "1.6.0",
    archive_sha256: "87721a4a50b19c7f1d49001e51409bddc46303966ce89a65af4f4e6004896412",
    published: "2026-05-20T09:00:00.000000Z",
    pubspec: {
      name: "http",
      version: "1.6.0",
      description: "A composable, multi-platform, Future-based API for HTTP requests.",
      repository: "https://github.com/dart-lang/http/tree/master/pkgs/http",
      topics: ["http", "network", "protocols"],
      environment: { sdk: "^3.4.0" },
      dependencies: {
        async: "^2.5.0",
        http_parser: "^4.0.0",
      },
      dev_dependencies: {
        test: "^1.21.2",
      },
    },
  },
  versions: [
    {
      version: "0.2.7+0",
      archive_sha256: "cc4fedb40b3c48d1a7558fcfe8d0f479046f017337d7b6b883208d65dbf8724d",
      published: "2012-11-30T20:40:39.500320Z",
      pubspec: {
        name: "http",
        version: "0.2.7+0",
        description: "A composable, Future-based API for making HTTP requests.",
      },
    },
    {
      version: "1.6.0",
      archive_sha256: "87721a4a50b19c7f1d49001e51409bddc46303966ce89a65af4f4e6004896412",
      published: "2026-05-20T09:00:00.000000Z",
      pubspec: {
        name: "http",
        version: "1.6.0",
        description: "A composable, multi-platform, Future-based API for HTTP requests.",
        repository: "https://github.com/dart-lang/http/tree/master/pkgs/http",
        topics: ["http", "network", "protocols"],
        environment: { sdk: "^3.4.0" },
        dependencies: {
          async: "^2.5.0",
          http_parser: "^4.0.0",
        },
        dev_dependencies: {
          test: "^1.21.2",
        },
      },
    },
    {
      version: "2.0.0-beta.1",
      published: "2026-05-29T10:00:00Z",
      pubspec: {
        name: "http",
        version: "2.0.0-beta.1",
        description: "Beta release",
      },
    },
    {
      version: "0.13.0",
      retracted: true,
      published: "2021-01-01T00:00:00Z",
      pubspec: {
        name: "http",
        version: "0.13.0",
        description: "Retracted release",
      },
    },
  ],
};

describe("pub.dev helpers", () => {
  it("builds API paths and parses subject ids", () => {
    expect(packagePath("http")).toBe("/api/packages/http");
    expect(scorePath("http")).toBe("/api/packages/http/score");
    expect(publisherPath("http")).toBe("/api/packages/http/publisher");
    expect(versionSubjectId("http", "1.6.0")).toBe("pubdev.version:http:1.6.0");
    expect(parseVersionId("pubdev.version:http:1.6.0", "fallback")).toEqual({ packageName: "http", version: "1.6.0" });
    expect(parseVersionId("1.6.0", "http")).toEqual({ packageName: "http", version: "1.6.0" });
  });

  it("maps package versions to subjects", () => {
    const versions = versionsFromPackage(pkg, metadata);
    const latest = versions.find((item) => item.version.version === "1.6.0")!;
    const subject = subjectFromVersion(config, latest);

    expect(latest.latest).toBe(true);
    expect(nativeStatus(latest)).toBe("latest");
    expect(statusFromVersion(latest)).toBe("done");
    expect(subject.id).toBe("pubdev.version:http:1.6.0");
    expect(subject.kind).toBe("pubdev.version");
    expect(subject.assignee).toBe("dart.dev");
    expect(subject.created_at).toBe("2026-05-20T09:00:00.000Z");
    expect(subject.url).toBe("https://pub.dev/packages/http/versions/1.6.0");
    expect(subject.custom?.archive_sha256).toBe("87721a4a50b19c7f1d49001e51409bddc46303966ce89a65af4f4e6004896412");
  });

  it("maps labels and metadata", () => {
    const latest = versionsFromPackage(pkg, metadata).find((item) => item.version.version === "1.6.0")!;
    expect(labelsFromVersion(latest)).toEqual(["http", "1.6.0", "latest", "publisher:dart.dev", "sdk:dart", "sdk:flutter", "platform:web", "license:bsd-3-clause", "topic:http", "topic:network", "topic:protocols", "dep:async", "dep:http_parser", "dep:test", "sdk:^3.4.0"]);
  });

  it("maps prerelease, retracted, and discontinued statuses", () => {
    const versions = versionsFromPackage(pkg, metadata);
    const prerelease = versions.find((item) => item.version.version === "2.0.0-beta.1")!;
    const retracted = versions.find((item) => item.version.version === "0.13.0")!;
    const discontinued = versionsFromPackage({ ...pkg, isDiscontinued: true }, metadata).find((item) => item.version.version === "1.6.0")!;

    expect(isPrerelease(prerelease.version.version)).toBe(true);
    expect(nativeStatus(prerelease)).toBe("prerelease");
    expect(statusFromVersion(prerelease)).toBe("in-progress");
    expect(nativeStatus(retracted)).toBe("retracted");
    expect(statusFromVersion(retracted)).toBe("cancelled");
    expect(nativeStatus(discontinued)).toBe("discontinued");
    expect(statusFromVersion(discontinued)).toBe("cancelled");
  });

  it("filters by env and list params", () => {
    const versions = versionsFromPackage(pkg, metadata);
    expect(versions.filter((version) => matchesFilters({ ...config, version: "1.6.0" }, version, {}))).toHaveLength(1);
    expect(versions.filter((version) => matchesFilters({ ...config, query: "flutter" }, version, {}))).toHaveLength(4);
    expect(versions.filter((version) => matchesFilters(config, version, { status: ["in-progress"] }))).toHaveLength(1);
    expect(versions.filter((version) => matchesFilters(config, version, { labels_all: ["http", "latest"] }))).toHaveLength(1);
  });

  it("parses timestamps", () => {
    expect(toIso("2026-05-20T09:00:00.000000Z")).toBe("2026-05-20T09:00:00.000Z");
    expect(toIso(null)).toBeUndefined();
  });
});
