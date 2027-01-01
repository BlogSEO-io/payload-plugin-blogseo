import type { Config, Plugin } from "payload";

import type { BlogSEOPluginOptions, PluginSettings } from "./types.js";
import { createDataEndpoints } from "./dataEndpoints.js";
import { createPageEndpoints } from "./pageEndpoints.js";

const DEFAULT_APP_URL = "https://app.blogseo.io";

function readSettings({ appUrl, collections }: BlogSEOPluginOptions): PluginSettings {
  return {
    appUrl: new URL(appUrl || DEFAULT_APP_URL).origin,
    collections: collections?.length ? [...collections] : null,
  };
}

/**
 * Connects a Payload project to BlogSEO. It adds endpoints under `<api>/blogseo` and nothing else: no collection, no
 * field, no admin component. Open `<your site>/api/blogseo` to connect.
 */
export const blogseoPlugin =
  (options: BlogSEOPluginOptions = {}): Plugin =>
  (config: Config): Config => {
    if (options.enabled === false) return config;
    const settings = readSettings(options);
    return {
      ...config,
      endpoints: [
        ...(config.endpoints ?? []),
        ...createPageEndpoints(settings),
        ...createDataEndpoints(settings),
      ],
    };
  };
