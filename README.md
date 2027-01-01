# BlogSEO for Payload

Publish articles from [BlogSEO](https://www.blogseo.io) to any collection of your [Payload](https://payloadcms.com) site.

- **Connect with one click.** You approve BlogSEO in your own admin panel. There is no key to copy.
- **Works with your collections as they are.** BlogSEO reads their fields, including the ones inside groups, lists and blocks, and proposes what goes where. You can change every rule.
- **No migration.** The plugin adds endpoints under `/api/blogseo` and nothing else: no collection, no field, no admin component.

## Requirements

- Payload 3.62 or later (4.0 beta works too)
- Node 20.9 or later
- A [BlogSEO](https://www.blogseo.io) account

## Install

```bash
npm install payload-plugin-blogseo
```

```ts
// payload.config.ts
import { blogseoPlugin } from 'payload-plugin-blogseo'

export default buildConfig({
  // ...
  plugins: [blogseoPlugin()],
})
```

Deploy your site, then:

1. Open `https://your-site.com/api/blogseo` while you are signed in to your admin panel.
2. Click **Connect to BlogSEO** and choose the website in BlogSEO.
3. Approve the connection.

You can also start from BlogSEO: **Integrations**, **Payload**, **Connect Payload**.

## Options

```ts
blogseoPlugin({
  // The collections BlogSEO may read and write.
  // Default: all of them, except the ones people log in with and Payload's internal ones.
  collections: ['posts', 'categories', 'media'],

  // Set to false to turn the plugin off and keep it in your config.
  enabled: true,
})
```

If you list `collections`, include the upload collection for images and the collections your posts link to, such as categories.

## What BlogSEO can do on your site

| It can | It can't |
| --- | --- |
| Read the fields of your collections | Delete anything |
| Create and update documents | Read or write the collections people log in with. For an author field, it only sees ids and names |
| Upload images | Do more than the person who approved it. Every request follows your access control |

The key is stored as a hash in Payload's key-value store. To disconnect, open `/api/blogseo` on your site and click **Disconnect**, or delete the integration in BlogSEO.

## Good to know

**Drafts.** With `versions.drafts` on, BlogSEO can save articles as drafts for you to review.

**Editor features.** BlogSEO only uses what the editor of your field accepts. Lists, quotes and tables become plain paragraphs when they are off. To turn them on:

```ts
import {
  BlockquoteFeature,
  EXPERIMENTAL_TableFeature,
  OrderedListFeature,
  UnorderedListFeature,
  UploadFeature,
  lexicalEditor,
} from '@payloadcms/richtext-lexical'

lexicalEditor({
  features: ({ rootFeatures }) => [
    ...rootFeatures,
    OrderedListFeature(),
    UnorderedListFeature(),
    BlockquoteFeature(),
    UploadFeature(),
    EXPERIMENTAL_TableFeature(),
  ],
})
```

**Hooks.** `req.context.blogseo` is `true` while BlogSEO writes, so your own hooks can tell it apart:

```ts
const notifyEditors: CollectionAfterChangeHook = ({ doc, req }) => {
  if (req.context.blogseo) return doc
  // ...
}
```

**Localization.** Translations from BlogSEO go to the locale with the same language.

**Links.** Articles can contain links to the websites of other BlogSEO customers, through its backlink exchange. You can opt out of it in BlogSEO.

## Help

[Documentation](https://www.blogseo.io/docs/integrations/payload) · [Contact](https://www.blogseo.io/contact)

This is a community plugin made by BlogSEO. It is not affiliated with or endorsed by Payload CMS, Inc. Payload, the Payload design, and related marks, designs, and logos are trademarks or registered trademarks of Payload CMS, Inc. in the U.S. and other countries.

## License

MIT
