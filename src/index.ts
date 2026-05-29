import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-pubdev-versions";
const VERSION = "0.1.0";
const SUBJECT_KIND = "pubdev.version";

interface Config {
  hostedUrl: string;
  packageName: string;
  version?: string;
  query?: string;
  limit: number;
  includeMetadata: boolean;
}

interface Pubspec {
  name?: string;
  version?: string;
  description?: string;
  homepage?: string;
  repository?: string;
  issue_tracker?: string;
  documentation?: string;
  topics?: unknown;
  environment?: Record<string, string>;
  dependencies?: Record<string, unknown>;
  dev_dependencies?: Record<string, unknown>;
  [key: string]: unknown;
}

interface PubVersion {
  version: string;
  retracted?: boolean;
  archive_url?: string;
  archive_sha256?: string;
  published?: string;
  pubspec?: Pubspec;
}

interface PubPackage {
  name: string;
  isDiscontinued?: boolean;
  replacedBy?: string;
  advisoriesUpdated?: string;
  latest?: PubVersion;
  versions?: PubVersion[];
}

interface PubScore {
  grantedPoints?: number | null;
  maxPoints?: number | null;
  likeCount?: number | null;
  downloadCount30Days?: number | null;
  tags?: string[];
}

interface PubPublisher {
  publisherId?: string;
}

interface PubMetadata {
  score?: PubScore;
  publisher?: PubPublisher | null;
}

interface PubVersionItem {
  package: PubPackage;
  version: PubVersion;
  latest: boolean;
  metadata: PubMetadata;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (!raw) return fallback;
  const normalized = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function readConfig(): Config {
  const packageName = optionalEnv("PUBDEV_PACKAGE");
  if (!packageName) throw new Error("PUBDEV_PACKAGE is required");
  return {
    hostedUrl: normalizeBaseUrl(optionalEnv("PUBDEV_HOSTED_URL"), "https://pub.dev"),
    packageName,
    version: optionalEnv("PUBDEV_VERSION"),
    query: optionalEnv("PUBDEV_QUERY"),
    limit: readPositiveInt(optionalEnv("PUBDEV_LIMIT"), 100, 500),
    includeMetadata: readBoolean(optionalEnv("PUBDEV_INCLUDE_METADATA"), true),
  };
}

function encodePathSegment(value: string): string {
  return encodeURIComponent(value);
}

function packagePath(packageName: string): string {
  return `/api/packages/${encodePathSegment(packageName)}`;
}

function scorePath(packageName: string): string {
  return `${packagePath(packageName)}/score`;
}

function publisherPath(packageName: string): string {
  return `${packagePath(packageName)}/publisher`;
}

function versionSubjectId(packageName: string, version: string): string {
  return `${SUBJECT_KIND}:${packageName}:${version}`;
}

function parseVersionId(id: string, fallbackPackage: string): { packageName: string; version: string } {
  if (!id.startsWith(`${SUBJECT_KIND}:`)) {
    if (id.trim()) return { packageName: fallbackPackage, version: id.trim() };
    throw new Error(`expected id '${SUBJECT_KIND}:<package>:<version>', got '${id}'`);
  }
  const rest = id.slice(`${SUBJECT_KIND}:`.length);
  const split = rest.lastIndexOf(":");
  if (split < 1 || split === rest.length - 1) throw new Error(`expected id '${SUBJECT_KIND}:<package>:<version>', got '${id}'`);
  return { packageName: rest.slice(0, split), version: rest.slice(split + 1) };
}

function toIso(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function isPrerelease(version: string): boolean {
  return /-[0-9A-Za-z.-]+$/.test(version);
}

function versionsFromPackage(pkg: PubPackage, metadata: PubMetadata, limit = 100): PubVersionItem[] {
  const versions = (pkg.versions ?? []).slice(0, limit);
  const latestVersion = pkg.latest?.version;
  return versions.map((version) => ({
    package: pkg,
    version,
    latest: version.version === latestVersion,
    metadata,
  }));
}

function nativeStatus(item: PubVersionItem): string {
  if (item.version.retracted) return "retracted";
  if (item.package.isDiscontinued) return "discontinued";
  if (isPrerelease(item.version.version)) return "prerelease";
  if (item.latest) return "latest";
  return "released";
}

function statusFromVersion(item: PubVersionItem): SubjectStatus {
  const status = nativeStatus(item);
  if (status === "retracted" || status === "discontinued") return "cancelled";
  if (status === "prerelease") return "in-progress";
  return "done";
}

function priorityFromVersion(item: PubVersionItem): number | undefined {
  const status = nativeStatus(item);
  if (status === "retracted" || status === "discontinued") return 1;
  if (status === "prerelease") return 2;
  if (status === "latest") return 5;
  if (status === "released") return 4;
  return undefined;
}

function topicsFromPubspec(pubspec: Pubspec | undefined): string[] {
  if (!Array.isArray(pubspec?.topics)) return [];
  return pubspec.topics.filter((topic): topic is string => typeof topic === "string");
}

function dependencyNames(pubspec: Pubspec | undefined): string[] {
  return [...Object.keys(pubspec?.dependencies ?? {}), ...Object.keys(pubspec?.dev_dependencies ?? {})];
}

function labelsFromVersion(item: PubVersionItem): string[] {
  const pubspec = item.version.pubspec;
  const labels = new Set<string>([item.package.name, item.version.version, nativeStatus(item)]);
  for (const tag of item.metadata.score?.tags ?? []) labels.add(tag);
  for (const topic of topicsFromPubspec(pubspec)) labels.add(`topic:${topic}`);
  for (const dep of dependencyNames(pubspec)) labels.add(`dep:${dep}`);
  if (pubspec?.environment?.sdk) labels.add(`sdk:${pubspec.environment.sdk}`);
  if (item.metadata.publisher?.publisherId) labels.add(`publisher:${item.metadata.publisher.publisherId}`);
  if (item.version.retracted) labels.add("retracted");
  if (item.package.isDiscontinued) labels.add("discontinued");
  return [...labels];
}

function versionUrl(config: Config, item: PubVersionItem): string {
  return `${config.hostedUrl}/packages/${encodeURIComponent(item.package.name)}/versions/${encodeURIComponent(item.version.version)}`;
}

function subjectFromVersion(config: Config, item: PubVersionItem, fetchedAt = new Date().toISOString()): Subject {
  const pubspec = item.version.pubspec;
  const timestamp = toIso(item.version.published) ?? fetchedAt;
  return {
    id: versionSubjectId(item.package.name, item.version.version),
    kind: SUBJECT_KIND,
    title: `pub.dev package ${item.package.name} ${item.version.version}`,
    description: pubspec?.description ?? `pub.dev package metadata for ${item.package.name} ${item.version.version}`,
    status: statusFromVersion(item),
    created_at: timestamp,
    updated_at: timestamp,
    labels: labelsFromVersion(item),
    assignee: item.metadata.publisher?.publisherId,
    url: versionUrl(config, item),
    native_status: nativeStatus(item),
    priority: priorityFromVersion(item),
    custom: {
      package: item.package.name,
      version: item.version.version,
      latest: item.latest,
      latest_version: item.package.latest?.version,
      published: item.version.published,
      retracted: Boolean(item.version.retracted),
      discontinued: Boolean(item.package.isDiscontinued),
      replaced_by: item.package.replacedBy,
      advisories_updated: item.package.advisoriesUpdated,
      archive_url: item.version.archive_url,
      archive_sha256: item.version.archive_sha256,
      publisher: item.metadata.publisher?.publisherId,
      score: item.metadata.score,
      pubspec,
      description: pubspec?.description,
      homepage: pubspec?.homepage,
      repository: pubspec?.repository,
      issue_tracker: pubspec?.issue_tracker,
      documentation: pubspec?.documentation,
      topics: topicsFromPubspec(pubspec),
      environment: pubspec?.environment ?? {},
      dependencies: pubspec?.dependencies ?? {},
      dev_dependencies: pubspec?.dev_dependencies ?? {},
    },
  };
}

function matchesFilters(config: Config, item: PubVersionItem, params: SubjectListParams): boolean {
  const subject = subjectFromVersion(config, item);
  if (config.version && item.version.version !== config.version) return false;
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = `${subject.title} ${subject.description ?? ""} ${(subject.labels ?? []).join(" ")}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

class PubDevVersionsClient {
  constructor(private readonly config: Config) {}

  async requestJson<T>(path: string, accept = "application/json"): Promise<T> {
    const headers = new Headers();
    headers.set("Accept", accept);
    headers.set("User-Agent", `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`);
    const response = await fetch(`${this.config.hostedUrl}${path}`, { headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`pub.dev API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as T;
  }

  async package(packageName = this.config.packageName): Promise<PubPackage> {
    return this.requestJson<PubPackage>(packagePath(packageName), "application/vnd.pub.v2+json");
  }

  async score(packageName = this.config.packageName): Promise<PubScore | undefined> {
    if (!this.config.includeMetadata) return undefined;
    try {
      return await this.requestJson<PubScore>(scorePath(packageName));
    } catch {
      return undefined;
    }
  }

  async publisher(packageName = this.config.packageName): Promise<PubPublisher | null | undefined> {
    if (!this.config.includeMetadata) return undefined;
    try {
      return await this.requestJson<PubPublisher | null>(publisherPath(packageName));
    } catch {
      return undefined;
    }
  }

  async metadata(packageName = this.config.packageName): Promise<PubMetadata> {
    const [score, publisher] = await Promise.all([this.score(packageName), this.publisher(packageName)]);
    return { score, publisher };
  }

  async list(): Promise<PubVersionItem[]> {
    const [pkg, metadata] = await Promise.all([this.package(), this.metadata()]);
    return versionsFromPackage(pkg, metadata, this.config.limit);
  }

  async get(packageName: string, version: string): Promise<PubVersionItem> {
    const [pkg, metadata] = await Promise.all([this.package(packageName), this.metadata(packageName)]);
    const found = (pkg.versions ?? []).find((item) => item.version === version);
    if (!found) throw new Error(`pub.dev package ${packageName} version ${version} was not found`);
    return { package: pkg, version: found, latest: found.version === pkg.latest?.version, metadata };
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: PubDevVersionsClient; config: Config } | null = null;
  const runtime = (): { client: PubDevVersionsClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new PubDevVersionsClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const versions = await client.list();
      return {
        subjects: versions.filter((version) => matchesFilters(config, version, params)).map((version) => subjectFromVersion(config, version)),
        next_cursor: null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      const parsed = parseVersionId(params.id, config.packageName);
      return subjectFromVersion(config, await client.get(parsed.packageName, parsed.version));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["released", "latest", "prerelease", "retracted", "discontinued"],
        status_dispatch_hints: [
          { native_status: "released", status: "done" },
          { native_status: "latest", status: "done" },
          { native_status: "prerelease", status: "in-progress" },
          { native_status: "retracted", status: "cancelled" },
          { native_status: "discontinued", status: "cancelled" },
        ],
        custom_fields: ["package", "version", "latest", "latest_version", "published", "retracted", "discontinued", "replaced_by", "advisories_updated", "archive_url", "archive_sha256", "publisher", "score", "pubspec", "description", "homepage", "repository", "issue_tracker", "documentation", "topics", "environment", "dependencies", "dev_dependencies"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { PubDevVersionsClient, isPrerelease, labelsFromVersion, matchesFilters, nativeStatus, packagePath, parseVersionId, priorityFromVersion, publisherPath, scorePath, statusFromVersion, subjectFromVersion, toIso, versionSubjectId, versionsFromPackage };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "pub.dev package versions subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "PUBDEV_PACKAGE", description: "pub.dev package name, for example http.", required: true },
    { name: "PUBDEV_HOSTED_URL", description: "Optional hosted pub repository URL. Defaults to https://pub.dev.", required: false },
    { name: "PUBDEV_VERSION", description: "Optional local package version filter.", required: false },
    { name: "PUBDEV_QUERY", description: "Optional local text query applied to list calls.", required: false },
    { name: "PUBDEV_LIMIT", description: "Optional list page size from 1 to 500. Defaults to 100.", required: false },
    { name: "PUBDEV_INCLUDE_METADATA", description: "Optional boolean to fetch pub.dev score and publisher metadata. Defaults to true.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
