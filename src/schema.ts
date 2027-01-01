import type { Block, Field, PayloadRequest, SanitizedCollectionConfig } from "payload";

import type {
  BlockDescription,
  CollectionDescription,
  EditorDescription,
  FieldDescription,
  PluginSettings,
  SiteDescription,
} from "./types.js";
import { PLUGIN_VERSION } from "./version.js";
import { getAdminUrl } from "./urls.js";

/** Levels of groups, arrays and blocks described below a collection. Blocks can contain themselves. */
const MAX_NESTING_DEPTH = 4;

const SYSTEM_FIELD_NAMES = new Set([
  "id",
  "createdAt",
  "updatedAt",
  "deletedAt",
  "_status",
  "blockName",
  "blockType",
]);

interface DescribeContext {
  req: PayloadRequest;
  depth: number;
  isParentLocalized: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toText(value: unknown, req: PayloadRequest): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (typeof value === "function")
    try {
      return toText(value({ t: req.t, i18n: req.i18n }), req);
    } catch {
      return undefined;
    }
  if (!isRecord(value)) return undefined;
  const translations = [value[req.i18n.language], value.en, ...Object.values(value)];
  return translations.find((text): text is string => typeof text === "string" && text !== "");
}

function toWords(name: string): string {
  const words = name
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function readStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

function isBlock(value: unknown): value is Block {
  return isRecord(value) && typeof value.slug === "string" && Array.isArray(value.fields);
}

function resolveBlocks(blocks: unknown, req: PayloadRequest): Block[] {
  if (!Array.isArray(blocks)) return [];
  const sharedBlocks = req.payload.config.blocks ?? [];
  return blocks
    .map((block: unknown) =>
      typeof block === "string" ? sharedBlocks.find(({ slug }) => slug === block) : block,
    )
    .filter(isBlock);
}

function describeBlocks(blocks: Block[], context: DescribeContext): BlockDescription[] {
  return blocks.map((block) => ({
    slug: block.slug,
    label: toText(block.labels?.singular, context.req) ?? toWords(block.slug),
    fields: describeFields(block.fields, { ...context, depth: context.depth + 1 }),
  }));
}

interface LexicalNodeClass {
  getType: () => string;
}

function isNodeClass(value: unknown): value is LexicalNodeClass {
  return typeof value === "function" && "getType" in value && typeof value.getType === "function";
}

/** A feature registers a node class, or an object that replaces one class with another. */
function readNodeType(entry: unknown): string | undefined {
  if (!isRecord(entry)) return undefined;
  const node = isRecord(entry.node) ? entry.node.replace : entry.node;
  return isNodeClass(node) ? node.getType() : undefined;
}

/**
 * The Lexical adapter keeps its resolved features on the editor. They say which nodes a field accepts: Payload rejects
 * a heading size, a block or an upload collection that is not enabled, and its admin panel cannot open unknown nodes.
 */
function describeEditor(editor: unknown, context: DescribeContext): EditorDescription {
  const other: EditorDescription = {
    kind: "other",
    nodes: [],
    headingSizes: [],
    uploadCollections: [],
    blocks: [],
  };
  if (!isRecord(editor) || !isRecord(editor.editorConfig)) return other;
  const { features, resolvedFeatureMap } = editor.editorConfig;
  if (!isRecord(features) || !(resolvedFeatureMap instanceof Map)) return other;
  const readProps = (key: string): Record<string, unknown> | null => {
    const feature: unknown = resolvedFeatureMap.get(key);
    if (!isRecord(feature)) return null;
    return isRecord(feature.sanitizedServerFeatureProps) ? feature.sanitizedServerFeatureProps : {};
  };
  const nodes: unknown[] = Array.isArray(features.nodes) ? features.nodes : [];
  const headingProps = readProps("heading");
  const headingSizes = readStrings(headingProps?.enabledHeadingSizes);
  const uploadProps = readProps("upload");
  const canNest = context.depth < MAX_NESTING_DEPTH;
  return {
    kind: "lexical",
    nodes: [...new Set(nodes.map(readNodeType).filter((type) => type !== undefined))],
    headingSizes:
      headingProps && headingSizes.length === 0
        ? ["h1", "h2", "h3", "h4", "h5", "h6"]
        : headingSizes,
    uploadCollections: uploadProps ? listEditorUploads(uploadProps, context.req) : [],
    blocks: canNest
      ? describeBlocks(resolveBlocks(readProps("blocks")?.blocks, context.req), context)
      : [],
  };
}

function listEditorUploads(props: Record<string, unknown>, req: PayloadRequest): string[] {
  if (Array.isArray(props.enabledCollectionSlugs)) return readStrings(props.enabledCollectionSlugs);
  const enabled = readStrings(props.enabledCollections);
  const disabled = readStrings(props.disabledCollections);
  return req.payload.config.collections
    .filter(({ slug, upload, admin }) => {
      if (!upload) return false;
      if (enabled.length > 0) return enabled.includes(slug);
      return admin.enableRichTextRelationship !== false && !disabled.includes(slug);
    })
    .map(({ slug }) => slug);
}

type NamedField = Extract<Field, { name: string }>;

function describeBase(field: NamedField, context: DescribeContext) {
  const admin: Record<string, unknown> = isRecord(field.admin) ? field.admin : {};
  const isManaged =
    admin.hidden === true ||
    admin.disabled === true ||
    admin.readOnly === true ||
    ("hidden" in field && field.hidden === true);
  const isConditional = typeof admin.condition === "function";
  const description = toText(admin.description, context.req);
  return {
    name: field.name,
    label: ("label" in field && toText(field.label, context.req)) || toWords(field.name),
    ...(description && { description }),
    ...("required" in field && field.required && !isConditional && { required: true }),
    ...(isConditional && { conditional: true }),
    ...(isLocalized(field, context) && { localized: true }),
    ...("unique" in field && field.unique && { unique: true }),
    ...(isManaged && { managed: true }),
    ...("defaultValue" in field && field.defaultValue !== undefined && { hasDefault: true }),
  };
}

function isLocalized(field: Field, { req, isParentLocalized }: DescribeContext): boolean {
  const hasFlag = "localized" in field && field.localized === true;
  return hasFlag && !isParentLocalized && Boolean(req.payload.config.localization);
}

function describeChildren({
  field,
  fields,
  context,
}: {
  field: Field;
  fields: Field[];
  context: DescribeContext;
}): Pick<FieldDescription, "fields" | "truncated"> {
  if (context.depth >= MAX_NESTING_DEPTH) return { fields: [], truncated: true };
  return {
    fields: describeFields(fields, {
      ...context,
      depth: context.depth + 1,
      isParentLocalized: context.isParentLocalized || isLocalized(field, context),
    }),
  };
}

function describeField(field: Field, context: DescribeContext): FieldDescription[] {
  if (field.type === "row" || field.type === "collapsible")
    return describeFields(field.fields, context);
  if (field.type === "tabs")
    return field.tabs.flatMap((tab) =>
      "name" in tab && tab.name
        ? describeField({ ...tab, name: tab.name, type: "group", fields: tab.fields }, context)
        : describeFields(tab.fields, context),
    );
  if (field.type === "ui" || field.type === "join") return [];
  if (field.type === "group" && !("name" in field && field.name))
    return describeFields(field.fields, context);
  if (!("name" in field) || SYSTEM_FIELD_NAMES.has(field.name)) return [];
  if ("virtual" in field && field.virtual) return [];
  const base = describeBase(field, context);
  switch (field.type) {
    case "group":
      return [
        { ...base, type: "group", ...describeChildren({ field, fields: field.fields, context }) },
      ];
    case "array":
      return [
        {
          ...base,
          type: "array",
          minRows: field.minRows,
          maxRows: field.maxRows,
          ...describeChildren({ field, fields: field.fields, context }),
        },
      ];
    case "blocks": {
      const isTooDeep = context.depth >= MAX_NESTING_DEPTH;
      const blocks = resolveBlocks(field.blockReferences ?? field.blocks, context.req);
      return [
        {
          ...base,
          type: "blocks",
          minRows: field.minRows,
          maxRows: field.maxRows,
          blocks: isTooDeep
            ? []
            : describeBlocks(blocks, {
                ...context,
                isParentLocalized: context.isParentLocalized || isLocalized(field, context),
              }),
          ...(isTooDeep && { truncated: true }),
        },
      ];
    }
    case "relationship":
    case "upload":
      return [
        {
          ...base,
          type: field.type,
          hasMany: field.hasMany === true,
          relationTo: Array.isArray(field.relationTo) ? field.relationTo : [field.relationTo],
          polymorphic: Array.isArray(field.relationTo),
          minRows: field.minRows,
          maxRows: field.maxRows,
        },
      ];
    case "select":
    case "radio":
      return [
        {
          ...base,
          type: field.type,
          hasMany: field.type === "select" && field.hasMany === true,
          options: field.options.map((option) =>
            typeof option === "string"
              ? { label: option, value: option }
              : { label: toText(option.label, context.req) ?? option.value, value: option.value },
          ),
        },
      ];
    case "text":
    case "textarea":
      return [
        {
          ...base,
          type: field.type,
          minLength: field.minLength,
          maxLength: field.maxLength,
          ...(field.type === "text" && {
            hasMany: field.hasMany === true,
            minRows: field.minRows,
            maxRows: field.maxRows,
          }),
        },
      ];
    case "number":
      return [
        {
          ...base,
          type: "number",
          hasMany: field.hasMany === true,
          min: field.min,
          max: field.max,
          minRows: field.minRows,
          maxRows: field.maxRows,
        },
      ];
    case "code":
      return [{ ...base, type: "code", language: field.admin?.language }];
    case "richText":
      return [{ ...base, type: "richText", editor: describeEditor(field.editor, context) }];
    default:
      // Payload 4 has a field type for slugs. It is stored as text, like the slug field of Payload 3.
      return [{ ...base, type: String(field.type) === "slug" ? "text" : field.type }];
  }
}

function describeFields(fields: Field[], context: DescribeContext): FieldDescription[] {
  return fields.flatMap((field) => describeField(field, context));
}

async function isAllowed(
  access: SanitizedCollectionConfig["access"]["create"],
  req: PayloadRequest,
): Promise<boolean> {
  try {
    return (await access({ req })) !== false;
  } catch {
    return false;
  }
}

export function hasDrafts({ versions }: SanitizedCollectionConfig): boolean {
  return Boolean(versions?.drafts);
}

export function getIdType(req: PayloadRequest, collectionSlug: string): "number" | "text" {
  const { payload } = req;
  const idType = payload.collections[collectionSlug]?.customIDType ?? payload.db.defaultIDType;
  return idType === "number" ? "number" : "text";
}

/** The collections BlogSEO works with: never the ones people log in with, nor Payload's own. */
export function listOpenCollections(
  req: PayloadRequest,
  { collections }: PluginSettings,
): SanitizedCollectionConfig[] {
  return req.payload.config.collections.filter(
    ({ slug, auth }) =>
      !auth && !slug.startsWith("payload-") && (!collections || collections.includes(slug)),
  );
}

async function describeCollection(
  collection: SanitizedCollectionConfig,
  req: PayloadRequest,
): Promise<CollectionDescription> {
  const { slug, labels, admin, upload, fields, access } = collection;
  const [canCreate, canUpdate] = await Promise.all([
    isAllowed(access.create, req),
    isAllowed(access.update, req),
  ]);
  return {
    slug,
    label: toText(labels.plural, req) ?? toWords(slug),
    idType: getIdType(req, slug),
    titleField: admin.useAsTitle && admin.useAsTitle !== "id" ? admin.useAsTitle : null,
    isUpload: Boolean(upload),
    hasDrafts: hasDrafts(collection),
    canCreate,
    canUpdate,
    fields: describeFields(fields, { req, depth: 0, isParentLocalized: false }),
  };
}

export async function describeSite(
  req: PayloadRequest,
  settings: PluginSettings,
): Promise<SiteDescription> {
  const { localization } = req.payload.config;
  const collections = listOpenCollections(req, settings);
  return {
    schemaVersion: 1,
    pluginVersion: PLUGIN_VERSION,
    adminUrl: getAdminUrl(req),
    user: { label: describeUser(req.user) },
    localization: localization
      ? {
          defaultLocale: localization.defaultLocale,
          locales: localization.locales.map(({ code, label }) => ({
            code,
            label: toText(label, req) ?? code,
          })),
        }
      : null,
    collections: await Promise.all(
      collections.map((collection) => describeCollection(collection, req)),
    ),
  };
}

export function describeUser(user: PayloadRequest["user"]): string {
  if (!user) return "";
  const { email, username, id } = user;
  return email || username || String(id);
}
