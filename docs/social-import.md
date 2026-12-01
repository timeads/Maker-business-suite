# Bringing your photo and video library across

Settings → Social & emails → **Bring your library across** brings photos and videos from the app you used before into Social → Assets, with their tags, folders and projects. It is for owners and admins, and it can be run as often as you like: what is already here is skipped.

It works from one CSV file: a list of your files, one row per file, each with its address. This page says what the list needs, and gives the query that makes it from the Content Hub's database.

## How it works

1. **Pick the list.** It is read in your browser. Only the files' old ids go to our server (to see which are already here); the addresses never do.
2. **Look before anything happens.** You see how many photos and videos would come across and roughly how big they are, how many are already here, which folders and projects would be made, and every row left out, by line, with the reason (not an https address, a kind we don't take, too big, the same file twice). Untick any tag or folder to leave its files out: this is how you leave behind the old app's own working copies (say, files tagged as compressed or replaced). Nothing in the suite decides that from a tag's name.
3. **Press "Bring these in".** Your browser fetches each file from its address and adds it the way any upload is added, a few at a time: it goes straight to storage, then our server reads back what arrived and checks it (its type from its own first bytes, its size, where it went), exactly as for a file you drop in by hand. **Our server never fetches a file from an address on your list.**
4. **Then each file is filed**: its tags, its folder (folders are one level here; one is made the first time a name is seen, capitals aside), and its project with its role (process, finished or artwork). A project is made once: found by the old project's id if the list gives one, else by its name.
5. **Pause, close, come back.** "Pause" stops after the files in hand. Closing the page stops it too. Pick the same list again later and only what isn't here yet is brought in. A file that arrived but wasn't filed (the page closed between the two steps) is filed without being uploaded again.
6. **Failures** are listed with the reason in plain words, with **Try these again**. When your browser couldn't read a file from its address (the site doesn't share its files with other sites, the file has gone, or it took too long), **Pick these files from your computer** matches the files you pick to the rows still left by file name (capitals aside) and uploads those instead. A name two rows share is left for you to add by hand.

Things that hold every time:

- **Nothing is posted, scheduled or drafted.** The import only fills Assets and Projects.
- **Twice is the same as once.** Each file is kept under its old id (`library:<id>`, apart from shop product photos' own references), so the same file never comes in twice. Each batch is filed under its own request key, so a repeated press files nothing twice.
- **Your changes stand.** A file already filed is never filed again, so moving it, retagging it or taking it out of a project here isn't undone by another run.
- **When it was taken.** For a photo that says so in its own bytes (a camera's time), that wins. Otherwise the list's `taken_at`, else its `created_at` (when it was added to the old app), so a project's photos stay in the old order. A video's time comes from the list. The results say which one each file got.
- **Limits.** Photos are JPEG or PNG up to 8 MB; videos MP4 or MOV up to 50 MB. WebP, GIF and HEIC pictures are left out with a note: save them as JPEG first. There is no limit on how much a workspace's library holds in all. A list can be 8 MB and 20,000 rows.
- **One project per file.** Here a file sits in one project. A file the list puts in two keeps the first and the preview says so.
- **Projects' kind and status.** A project marked `archived` is made put away; `kind` and other statuses are shown in the list but not kept (projects here have no kind).

## The list

CSV with the column names on the first line. Capitals and spaces in the names don't matter, the order doesn't matter, and columns that aren't listed here are ignored. Commas, semicolons or tabs between cells all work.

| Column              | Needed | What goes in it                                                                                                            |
| ------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------- |
| `source_id`         | yes    | The file's id in the old app, up to 100 characters. `id` and `asset_id` work too.                                          |
| `url`               | yes    | The file's https address. `public_url` works too.                                                                          |
| `file_name`         |        | Its name, which becomes its title and is how picked files are matched. Else the end of its address.                        |
| `kind`              |        | `image` or `video`. `category` works too. Blank: worked out from `mime_type` or the name's ending.                         |
| `mime_type`         |        | `image/jpeg`, `image/png`, `video/mp4` or `video/quicktime`. `file_type` works too.                                        |
| `size_bytes`        |        | Its size in bytes, for the total and to leave out what's too big before fetching. `file_size` works too. 0 is "not known". |
| `tags`              |        | Separated by `\|` or `,` (or a database list, `{a,b}`). Up to 30 letters, numbers, spaces, `-` or `_` each.                |
| `folder`            |        | A folder name.                                                                                                             |
| `created_at`        |        | When it was added to the old app. Used for ordering only when there's no taken time.                                       |
| `taken_at`          |        | When it was taken.                                                                                                         |
| `project`           |        | The project's name.                                                                                                        |
| `project_source_id` |        | The project's id in the old app, so a renamed project is still found.                                                      |
| `project_kind`      |        | Shown, not kept.                                                                                                           |
| `project_status`    |        | `archived` makes the project put away.                                                                                     |
| `project_note`      |        | What the project is: Claude reads it when drafting from the project.                                                       |
| `project_topic`     |        | A topic from your content plan, if the names match yours.                                                                  |
| `project_role`      |        | `process`, `finished` or `artwork` (`final` and `design` read as finished and artwork). A video can only be process.       |
| `project_position`  |        | The file's place in its project: files arrive in this order, which orders those with no taken time.                        |

Times like `2026-03-04T15:00:00Z` or `2026-03-04 15:00:00+00` are read exactly; a time with no zone is read on your workspace's own clock.

## From the Content Hub

Run these in the Content Hub's own database. They only read; nothing in the Content Hub changes.

**Where:** the Content Hub's Supabase project → **SQL Editor** → New query. Paste, press **Run**, then use **Export → Download CSV** above the results. (With psql instead: `\copy ( <query without the final semicolon> ) to 'library.csv' with (format csv, header)`.)

### Count first

How many photos and videos there are, how much they come to, and how many won't fit:

```sql
select a.category as kind,
       count(*) as files,
       pg_size_pretty(sum(a.file_size)) as total_size,
       count(*) filter (where a.file_size = 0) as size_not_known,
       count(*) filter (
         where a.file_size > case when a.category = 'video' then 52428800 else 8388608 end
       ) as too_big,
       count(*) filter (
         where a.file_type not in ('image/jpeg', 'image/png', 'video/mp4', 'video/quicktime')
       ) as other_types,
       count(*) filter (where a.project_id is not null) as in_a_project
from public.assets a
group by a.category
order by a.category;
```

### The list

```sql
select a.id::text as source_id,
       a.file_name,
       a.public_url as url,
       a.category as kind,
       a.file_type as mime_type,
       nullif(a.file_size, 0) as size_bytes,
       array_to_string(a.tags, '|') as tags,
       f.name as folder,
       to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at,
       to_char(a.taken_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as taken_at,
       p.name as project,
       p.id::text as project_source_id,
       p.kind as project_kind,
       p.status as project_status,
       p.note as project_note,
       case a.role
         when 'final' then 'finished'
         when 'design' then 'artwork'
         when 'process' then 'process'
       end as project_role,
       case when p.id is not null then
         row_number() over (
           partition by a.project_id
           order by a.taken_at nulls last, a.created_at
         )
       end as project_position
from public.assets a
left join public.asset_folders f on f.id = a.folder_id
left join public.projects p on p.id = a.project_id
-- To leave the old app's working copies behind here rather than in the preview, add for example:
-- where not (a.tags && array['compressed'])
order by a.created_at;
```

What the query rests on, from the Content Hub's own migrations:

- `assets` holds every photo and video: `id`, `file_name`, `file_type` (the MIME type), `file_size` (0 when not known), `public_url` (the file in its public `post-assets` bucket), `category` (`image` or `video`), `tags` (a text list), `folder_id`, `created_at`, `taken_at`, `project_id` and `role` (`process`, `final` or `design`).
- `asset_folders` holds folder names; folders are one level, as here.
- A file belongs to at most one project (`assets.project_id`); `projects` has `name`, `kind` (`rug`, `workshop`, `series`, `other`), `status` (`active`, `finished`, `archived`) and `note`. There is no stored position: the Content Hub orders a project's files by `taken_at`, then `created_at`, which is what `project_position` repeats.
- The project's `topic` is left out: the Content Hub keeps the topic's id from its settings, not its name.

**To confirm:**

- That the database holds one person's library. If more than one person used the Content Hub, add `where a.user_id = '<their id>'` (the count query can be grouped by `a.user_id` to see).
- That **Export → Download CSV** in the SQL editor gives every row of a large result. If it stops short, run the list in parts (add `where a.created_at < '2026-06-01'`, then `>=`) or use psql.
- That every `public_url` still opens. Avatar videos made elsewhere were saved with that service's own address, which may have expired; they will show as "isn't at its address any more" and can be picked from your computer.
- That the public bucket lets a browser on another site read its files. The Content Hub's own photo editor reads them this way, which suggests it does, but it hasn't been tried from the suite. If it doesn't, every file fails with "couldn't read it from its address", and downloading the files and picking them from your computer is the way round.
- That an edited photo should come across as its edited version: `public_url` is the edit, and the original is kept apart (`assets.original`) and isn't on the list.

## From any other app

Make the same list from whatever the other app can export: at the least each file's id and its https address. If the other app's files can only be downloaded, not linked, download them to your computer, make the list with their names in `file_name` and their old https address in `url`, and use "Pick these files from your computer" when the fetches fail.
