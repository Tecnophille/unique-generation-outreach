# Drop Supabase exports here

## Tables → `tables/`

From Supabase **Table Editor** → Export CSV (or JSON), then put files here.

Accepted names (either form):

| Table | Filename |
|--------|----------|
| admins | `admins.csv` or `admins_rows.csv` |
| sessions | `sessions.csv` or `sessions_rows.csv` |
| site_content | `site_content.csv` or `site_content_rows.csv` |
| content_revisions | `content_revisions.csv` or `content_revisions_rows.csv` |
| media_assets | `media_assets.csv` or `media_assets_rows.csv` |
| contact_messages | `contact_messages.csv` or `contact_messages_rows.csv` |

## Media → `media/`

Optional: download Storage objects into `media/` (filenames should match `media_assets.filename`).

## Convert

```bash
npm run migrate:convert-exports
```

Creates `migration-out/ugo-mysql-data.sql` for phpMyAdmin → database `uniqlaqx_ugo`.
