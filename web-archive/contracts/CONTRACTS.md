# API method/path inventory

Generated from all request call sites in `contracts.json`. `{param}` is a display placeholder; that file preserves each exact JavaScript constructor, source hash, offset, credentials, response evidence and local classification. `+dynamic` means additional fields are supplied by callers; inspect `caller_evidence` and `editor-invocations.json`.

| Method | Path | Query fields | Body fields | Class | Captured GET queries |
|---|---|---|---|---|---|
| GET | `/api/account/bio` | — | — | protected | 0 |
| POST | `/api/account/bio` | — | body, mono | protected | 0 |
| GET | `/api/account/discord` | — | — | protected | 0 |
| POST | `/api/account/discord` | — | action, token | protected | 0 |
| GET | `/api/account/summary` | server | — | simulated | 0 |
| POST | `/api/account/unstick` | server | playerId | protected | 0 |
| GET | `/api/admin/assetkey` | — | — | protected | 0 |
| POST | `/api/admin/bio` | — | accountId, decision | protected | 0 |
| GET | `/api/admin/bios` | — | — | protected | 0 |
| POST | `/api/admin/cards` | — | browser | protected | 0 |
| GET | `/api/admin/catalog` | — | — | protected | 0 |
| GET | `/api/admin/chat/search` | q | — | protected | 0 |
| GET | `/api/admin/chat/tail` | after | — | protected | 0 |
| POST | `/api/admin/comment` | — | action, id, source | protected | 0 |
| GET | `/api/admin/comments` | kind, page, q | — | protected | 0 |
| GET | `/api/admin/effecteditor/effects` | — | — | protected | 0 |
| GET | `/api/admin/effecteditor/mannequin` | gender | — | protected | 0 |
| POST | `/api/admin/effecteditor/new` | — | base, doc, name | protected | 0 |
| POST | `/api/admin/effecteditor/props` | — | doc, id | protected | 0 |
| GET | `/api/admin/effecteditor/textures` | — | — | protected | 0 |
| POST | `/api/admin/effecteditor/textures` | — | data, name | protected | 0 |
| GET | `/api/admin/findplayers` | q | — | protected | 0 |
| GET | `/api/admin/forum/categories` | — | — | protected | 0 |
| POST | `/api/admin/forum/categories` | — |  +dynamic | protected | 0 |
| DELETE | `/api/admin/forum/categories/{param}` | force | — | protected | 0 |
| POST | `/api/admin/forum/post` | — | action, body, id | protected | 0 |
| GET | `/api/admin/forum/posts` | category, only, page, q | — | protected | 0 |
| POST | `/api/admin/forum/topic` | — | action, categoryId, id, on, title | protected | 0 |
| GET | `/api/admin/forum/topic/{param}` | — | — | protected | 0 |
| GET | `/api/admin/forum/topics` | category, page, q | — | protected | 0 |
| GET | `/api/admin/history` | kind, page, q | — | protected | 0 |
| GET | `/api/admin/inventory` | player, q | — | protected | 0 |
| GET | `/api/admin/itemowners` | id, page, sort, type, where | — | protected | 0 |
| GET | `/api/admin/items` | limit, q, type | — | protected | 0 |
| POST | `/api/admin/mail` | — | body, items, senderFirst, senderLast, subject, taros, to | protected | 0 |
| POST | `/api/admin/mapeditor/collision/{param}` | — | doc | protected | 0 |
| GET | `/api/admin/mapeditor/custom/props` | — | — | protected | 0 |
| POST | `/api/admin/mapeditor/custom/props` | — | mesh, meta, name | protected | 0 |
| DELETE | `/api/admin/mapeditor/custom/props/{param}` | — | — | protected | 0 |
| GET | `/api/admin/mapeditor/custom/textures` | — | — | protected | 0 |
| POST | `/api/admin/mapeditor/custom/textures` | — | data, name | protected | 0 |
| DELETE | `/api/admin/mapeditor/custom/textures/{param}` | — | — | protected | 0 |
| GET | `/api/admin/mapeditor/npcs` | — | — | protected | 0 |
| POST | `/api/admin/mapeditor/npcs` | — | npcs | protected | 0 |
| GET | `/api/admin/mapeditor/overlays` | — | — | protected | 0 |
| DELETE | `/api/admin/mapeditor/overlays/{param}` | — | — | protected | 0 |
| GET | `/api/admin/mapeditor/overlays/{param}` | — | — | protected | 0 |
| POST | `/api/admin/mapeditor/overlays/{param}` | — | doc | protected | 0 |
| POST | `/api/admin/mapeditor/restart` | — | — | protected | 0 |
| GET | `/api/admin/mapeditor/status` | — | — | protected | 0 |
| GET | `/api/admin/me` | — | — | protected | 0 |
| GET | `/api/admin/media` | — | — | protected | 0 |
| POST | `/api/admin/media` | — | file | protected | 0 |
| DELETE | `/api/admin/media/{param}` | — | — | protected | 0 |
| GET | `/api/admin/modeleditor/accessory` | aniStyle, equipType, level, model, name, sex, slot | — | protected | 0 |
| GET | `/api/admin/modeleditor/characters` | — | — | protected | 0 |
| GET | `/api/admin/modeleditor/custom/icons` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/custom/icons` | — | data, name | protected | 0 |
| DELETE | `/api/admin/modeleditor/custom/icons/{param}` | — | — | protected | 0 |
| GET | `/api/admin/modeleditor/custom/props` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/custom/props` | — | mesh, meta, name | protected | 0 |
| DELETE | `/api/admin/modeleditor/custom/props/{param}` | — | — | protected | 0 |
| GET | `/api/admin/modeleditor/custom/textures` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/custom/textures` | — | data, name | protected | 0 |
| DELETE | `/api/admin/modeleditor/custom/textures/{param}` | — | — | protected | 0 |
| GET | `/api/admin/modeleditor/dress` | gender, hair, id, rigref, type | — | protected | 0 |
| GET | `/api/admin/modeleditor/hairstyle` | female, male, model, name | — | protected | 0 |
| GET | `/api/admin/modeleditor/hairstyles` | gender | — | protected | 0 |
| GET | `/api/admin/modeleditor/hnpc` | num, panel, type | — | protected | 0 |
| GET | `/api/admin/modeleditor/hnpccustom` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/hnpccustom` | — |  +dynamic | protected | 0 |
| POST | `/api/admin/modeleditor/hnpclook` | — | edit, from, id, num, preview, scope | protected | 0 |
| GET | `/api/admin/modeleditor/iconpresets` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/iconpresets` | — | name, post | protected | 0 |
| DELETE | `/api/admin/modeleditor/iconpresets/{param}` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/itemclone` | — | id, name, type | protected | 0 |
| GET | `/api/admin/modeleditor/itemfit` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/itemfit` | — | also, fit, gender, id, type | protected | 0 |
| POST | `/api/admin/modeleditor/itemicon` | — | data, file, id, type | protected | 0 |
| POST | `/api/admin/modeleditor/itemrig` | — | also, gender, id, ref, type | protected | 0 |
| GET | `/api/admin/modeleditor/items` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/itemtags` | — | id, tags, type | protected | 0 |
| POST | `/api/admin/modeleditor/itemtex` | — | file, gender, id, type | protected | 0 |
| POST | `/api/admin/modeleditor/itemtrail` | — | id, trail, type | protected | 0 |
| GET | `/api/admin/modeleditor/modelprops` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/modelprops` | — | doc, name | protected | 0 |
| GET | `/api/admin/modeleditor/npcprops` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/npcprops` | — | id, scope +dynamic | protected | 0 |
| GET | `/api/admin/modeleditor/palettes` | — | — | protected | 0 |
| GET | `/api/admin/modeleditor/publish` | — | — | protected | 0 |
| POST | `/api/admin/modeleditor/publish` | — | icons, names, token, url | protected | 0 |
| POST | `/api/admin/modeleditor/texswap` | — | file, from +dynamic | protected | 0 |
| GET | `/api/admin/modeleditor/textureuses` | file | — | protected | 0 |
| POST | `/api/admin/moderate` | — | action, minutes, player, reason | protected | 0 |
| POST | `/api/admin/namecheck` | — | decision, playerId | protected | 0 |
| GET | `/api/admin/namechecks` | — | — | protected | 0 |
| GET | `/api/admin/nanoeditor/model` | full, id | — | protected | 0 |
| POST | `/api/admin/nanoeditor/model` | — |  +dynamic | protected | 0 |
| GET | `/api/admin/nanoeditor/nanos` | — | — | protected | 0 |
| POST | `/api/admin/nanoeditor/props` | — | file, from, id | protected | 0 |
| GET | `/api/admin/nanoeditor/textures` | — | — | protected | 0 |
| POST | `/api/admin/nanoeditor/textures` | — | data, name | protected | 0 |
| GET | `/api/admin/news` | — | — | protected | 0 |
| POST | `/api/admin/news/save` | — | body, date, draft, image, imageInPost, kind, original, slug, summary, title | protected | 0 |
| DELETE | `/api/admin/news/{param}` | — | — | protected | 0 |
| GET | `/api/admin/news/{param}` | — | — | protected | 0 |
| POST | `/api/admin/news/{param}/publish` | — | publish | protected | 0 |
| POST | `/api/admin/notice` | — | message | protected | 0 |
| GET | `/api/admin/notices` | — | — | protected | 0 |
| GET | `/api/admin/online` | — | — | protected | 0 |
| GET | `/api/admin/players` | page, q | — | protected | 0 |
| GET | `/api/admin/population` | bucket, hours | — | protected | 0 |
| POST | `/api/admin/preview` | — | body | protected | 0 |
| GET | `/api/admin/punished` | — | — | protected | 0 |
| GET | `/api/admin/spam` | — | — | protected | 0 |
| POST | `/api/admin/spam` | — | accountId, action, addr | protected | 0 |
| GET | `/api/admin/stalls` | — | — | protected | 0 |
| GET | `/api/admin/status` | — | — | protected | 0 |
| POST | `/api/admin/teleport` | — | playerId, x, y | protected | 0 |
| GET | `/api/admin/uilayouts` | — | — | protected | 0 |
| POST | `/api/admin/uilayouts` | — | doc, name | protected | 0 |
| DELETE | `/api/admin/uilayouts/{param}` | — | — | protected | 0 |
| GET | `/api/admin/uilayouts/{param}` | — | — | protected | 0 |
| GET | `/api/admin/videos` | — | — | protected | 0 |
| POST | `/api/admin/videos` | — | title, url | protected | 0 |
| DELETE | `/api/admin/videos/{param}` | — | — | protected | 0 |
| POST | `/api/admin/videos/{param}` | — | pinned, title | protected | 0 |
| POST | `/api/auth/email` | — | current, email | protected | 0 |
| POST | `/api/auth/login` | — | login, password | simulated | 0 |
| POST | `/api/auth/logout` | — | — | simulated | 0 |
| GET | `/api/auth/me` | — | — | simulated | 0 |
| POST | `/api/auth/password` | — | confirm, current, password | protected | 0 |
| POST | `/api/auth/playtoken` | server | — | protected | 0 |
| POST | `/api/auth/register` | — | captchaAnswer, captchaToken, confirm, email, login, password | simulated | 0 |
| GET | `/api/avatar/{param}` | server | — | captured | 476 |
| GET | `/api/boosters` | ids, server | — | captured | 21 |
| GET | `/api/captcha` | — | — | simulated | 0 |
| DELETE | `/api/comment/{param}` | — | — | unknown | 0 |
| POST | `/api/comment/{param}/react` | — | emoji | unknown | 0 |
| GET | `/api/forum` | — | — | captured | 1 |
| GET | `/api/forum/category/{param}` | page | — | captured | 10 |
| POST | `/api/forum/category/{param}/topic` | — | body, playerId, title | unknown | 0 |
| DELETE | `/api/forum/post/{param}` | page | — | unknown | 0 |
| POST | `/api/forum/post/{param}/edit` | — | body, page | unknown | 0 |
| POST | `/api/forum/post/{param}/react` | — | emoji, page | unknown | 0 |
| POST | `/api/forum/preview` | — | body | unknown | 0 |
| DELETE | `/api/forum/topic/{param}` | — | — | unknown | 0 |
| GET | `/api/forum/topic/{param}` | page | — | captured | 10 |
| POST | `/api/forum/topic/{param}/reply` | — | body, playerId | unknown | 0 |
| POST | `/api/forum/topic/{param}/view` | — | — | unknown | 0 |
| POST | `/api/forum/video` | — | file, poster | unknown | 0 |
| GET | `/api/gearscore` | limit, page, server | — | captured | 41 |
| GET | `/api/leaderboard` | epid, limit, page, range, server | — | captured | 8 |
| GET | `/api/newcomers` | limit | — | captured | 1 |
| GET | `/api/news` | limit | — | captured | 3 |
| GET | `/api/news/stats` | — | — | captured | 1 |
| GET | `/api/news/{param}` | — | — | captured | 2 |
| POST | `/api/news/{param}/comment` | — | body, playerId | unknown | 0 |
| GET | `/api/news/{param}/meta` | — | — | simulated | 13 |
| POST | `/api/news/{param}/react` | — | emoji | simulated | 0 |
| POST | `/api/news/{param}/view` | — | — | simulated | 0 |
| GET | `/api/player/{param}` | server | — | captured | 476 |
| GET | `/api/player/{param}/bio` | server | — | captured | 952 |
| POST | `/api/player/{param}/comment` | — | body, playerId | unknown | 0 |
| GET | `/api/player/{param}/comments` | — | — | captured | 952 |
| GET | `/api/player/{param}/gear` | server | — | captured | 476 |
| GET | `/api/player/{param}/nanos` | server | — | captured | 476 |
| GET | `/api/player/{param}/online` | server | — | captured | 476 |
| GET | `/api/player/{param}/tags` | server | — | captured | 476 |
| POST | `/api/player/{param}/view` | — | — | unknown | 0 |
| DELETE | `/api/profile-comment/{param}` | — | — | unknown | 0 |
| POST | `/api/profile-comment/{param}/react` | — | emoji | unknown | 0 |
| GET | `/api/ranking` | limit, page, server | — | captured | 22 |
| GET | `/api/servers` | — | — | captured | 1 |
| GET | `/api/servers/status` | — | — | captured | 1 |
| GET | `/api/status` | — | — | captured | 1 |
| GET | `/api/tags` | ids, server | — | captured | 20 |
| GET | `/api/videos` | limit | — | captured | 2 |
| GET | `/api/wiki/item/{param}` | — | — | captured | 718 |
| GET | `/api/wiki/items` | — | — | captured | 1 |
| GET | `/api/wiki/mission/{param}` | — | — | captured | 146 |
| GET | `/api/wiki/missions` | — | — | captured | 1 |
| GET | `/api/wiki/mob/{param}` | — | — | captured | 110 |
| GET | `/api/wiki/mobs` | — | — | captured | 1 |
| GET | `/api/wiki/nano/{param}` | — | — | captured | 8 |
| GET | `/api/wiki/nanos` | — | — | captured | 1 |
| GET | `/api/wiki/npc/{param}` | — | — | captured | 354 |
| GET | `/api/wiki/npcs` | — | — | captured | 1 |
| GET | `/api/zones` | — | — | captured | 1 |
