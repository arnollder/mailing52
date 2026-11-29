# Digital М52 — рассылка

Операторская админка рассылки местности: Telegram, MAX, WhatsApp — по одному общему чату на канал.

**Стек:** Vue 3 + Vite + Vue Router + Tailwind CSS 4 · API Node (MAX / TG / Baileys).

## Dev

```bash
pnpm install
pnpm dev          # UI :3052
pnpm api          # API :3012 — локально WA по умолчанию skip
```

### WhatsApp Baileys — сессии

| Где | Auth dir | Device name |
|-----|----------|-------------|
| Прод (`arnolder.ru`) | `.wa-auth` | `mailing52` |
| Этот ПК | `.wa-auth-local` | `mailing52-dev` |
| Другой ПК | свой каталог | свой QR |

**Не копируй** папку auth между машинами — WhatsApp выкинет другие устройства.

```bash
pnpm wa:login          # QR → третья сессия в .wa-auth-local (прод не трогает)
# в .env: WA_GROUP_JID=xxxx@g.us
pnpm wa:send "тест"    # шлёт с локальной сессии (если ALLOW)
```

Локальный `pnpm api` сам не коннектится к WA (`skip`), пока не `WA_ALLOW_CONNECT=1`. Срочные в прод-группу — с https://arnolder.ru.

### PWA

В шапке кнопка **Установить** (как в литком-м52): `manifest.webmanifest` + `sw.js`, иконки в `public/`.  
На HTTPS (прод) Chrome/Edge покажут нативный prompt; iOS — подсказка «На экран Домой».

### Доступ

Аутентификации в UI пока нет: считаем, что доступ уже есть (для разработки/теста).  
Позже — basic auth / логин; токены мессенджеров по-прежнему только в `.env` на сервере, служащим их не показывают.

### Утро 06:00 → мессенджеры

Каждый день **06:00 Europe/Moscow** уходят **два** сообщения (параллельно): медитация + расписание собраний.

- Медитация: `GET https://na-russia.org/api/daily-meditation/`
- Расписание: `na-russia.org` (locality `45`) + online с `аннн.рф`
- TG/MAX: HTML — **время жирным**, имя группы — ссылка на аннн.рф (без URL в скобках)
- WhatsApp: `*время*` + имя и URL отдельной строкой
- Рабочие собрания (`types: 9`) не включаются
- UI → **Расписание**: превью обоих + **Отправить сейчас** (оба сразу)
- `GET /api/schedule/preview`, `GET /api/schedule/status`, `POST /api/schedule/send`
- `SCHEDULE_DRY_RUN=1` / `SCHEDULE_CRON_DISABLE=1`

### Флаеры

- UI → **Флаеры**: картинка и/или текст + дата мероприятия → очередь
- После утреннего pack в тот же 06:00: окна **D−7 / D−3 / D−0** (не дублируются)
- Кнопка **Отправить сейчас** — принудительно
- `GET/POST /api/flyers`, `PUT/PATCH /api/flyers/:id`, `POST /api/flyers/:id/send`, `DELETE /api/flyers/:id`
- `FLYER_DRY_RUN=1` — не слать флаеры реально (отдельно от `SCHEDULE_DRY_RUN`)
- Файлы в `data/flyers/` (не в git)

## Build / deploy

```bash
pnpm build
bash deploy/deploy.sh
```

Прод: статика + API, nginx → https://arnolder.ru  
`.wa-auth` на сервер **не заливается** (нужны оба флага: `SYNC_WA_AUTH=1 I_KNOW_WA_AUTH_OVERWRITE=1`).
