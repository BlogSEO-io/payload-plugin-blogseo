import type { CollectionSlug } from "payload";

export interface BlogSEOPluginOptions {
  /** Set to `false` to keep the plugin in your config without its endpoints. */
  enabled?: boolean;
  /**
   * The collections BlogSEO may read and write.
   * By default: every collection except the ones people log in with and Payload's internal ones.
   */
  collections?: CollectionSlug[];
  /** The address of the BlogSEO app. You only need it to test against another environment. */
  appUrl?: string;
}

export interface PluginSettings {
  appUrl: string;
  collections: string[] | null;
}

/** An app that an administrator approved, and the person it acts for. */
export interface Connection {
  id: string;
  keyHash: string;
  user: { collection: string; id: number | string };
  website: string;
  connectedAt: string;
}

export interface PendingAuthorization {
  codeHash: string;
  codeChallenge: string;
  redirectUri: string;
  user: Connection["user"];
  website: string;
  expiresAt: number;
}

export interface FieldOption {
  label: string;
  value: string;
}

export interface BlockDescription {
  slug: string;
  label: string;
  fields: FieldDescription[];
}

/** What a rich text field accepts. Payload refuses or cannot open content that uses anything else. */
export interface EditorDescription {
  kind: "lexical" | "other";
  nodes: string[];
  headingSizes: string[];
  uploadCollections: string[];
  blocks: BlockDescription[];
}

export type DescribedFieldType =
  | "array"
  | "blocks"
  | "checkbox"
  | "code"
  | "date"
  | "email"
  | "group"
  | "json"
  | "number"
  | "point"
  | "radio"
  | "relationship"
  | "richText"
  | "select"
  | "text"
  | "textarea"
  | "upload";

/**
 * A field as it is stored: rows, collapsibles and unnamed tabs or groups are flattened, and a named tab is a group.
 */
export interface FieldDescription {
  name: string;
  type: DescribedFieldType;
  label: string;
  description?: string;
  required?: boolean;
  /** The field only applies depending on other fields. It can still be required then. */
  conditional?: boolean;
  localized?: boolean;
  hasMany?: boolean;
  unique?: boolean;
  /** Hidden, disabled or read-only in the admin panel: usually filled by the project's own code. */
  managed?: boolean;
  hasDefault?: boolean;
  options?: FieldOption[];
  relationTo?: string[];
  /** The relationship is stored as `{ relationTo, value }`. */
  polymorphic?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  minRows?: number;
  maxRows?: number;
  language?: string;
  editor?: EditorDescription;
  fields?: FieldDescription[];
  blocks?: BlockDescription[];
  /** The field has more levels than the plugin describes. */
  truncated?: boolean;
}

export interface CollectionDescription {
  slug: string;
  label: string;
  idType: "number" | "text";
  titleField: string | null;
  isUpload: boolean;
  hasDrafts: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  fields: FieldDescription[];
}

export interface SiteDescription {
  schemaVersion: 1;
  pluginVersion: string;
  adminUrl: string;
  user: { label: string };
  localization: {
    defaultLocale: string;
    locales: Array<{ code: string; label: string }>;
  } | null;
  collections: CollectionDescription[];
}
