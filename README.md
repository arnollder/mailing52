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
| Прод (`mailing52.ru`) | `.wa-auth` | `mailing52` |
| Этот ПК | `.wa-auth-local` | `mailing52-dev` |
| Другой ПК | свой каталог | свой QR |

**Не копируй** папку auth между машинами — WhatsApp выкинет другие устройства.

```bash
pnpm wa:login          # QR → третья сессия в .wa-auth-local (прод не трогает)
# в .env: WA_GROUP_JID=xxxx@g.us
pnpm wa:send "тест"    # шлёт с локальной сессии (если ALLOW)
```

Локальный `pnpm api` сам не коннектится к WA (`skip`), пока не `WA_ALLOW_CONNECT=1`. Срочные в прод-группу — с https://mailing52.ru.

### PWA

В шапке кнопка **Установить** (как в литком-м52): `manifest.webmanifest` + `sw.js`, иконки в `public/`.  
На HTTPS (прод) Chrome/Edge покажут нативный prompt; iOS — подсказка «На экран Домой».

### Доступ

Вход **по токену** (`MAILING_TOKEN_*` в `.env`):
- **Digital** — всё (рассылка + «Единый Сайт»)
- **Рассыльщик** (`MAILING_TOKEN_MAILER`) — только рассылка (без «Единый Сайт»)
- **Админ сайта** (`MAILING_TOKEN_SITE_ADMIN`) — только «Единый Сайт»
- **Разработчик** (`MAILING_TOKEN_DEV`) — всё как Digital; открытие чата не помечает прочтение; галочки с двух сторон; все пуши приложения
- **Группы/комитеты** — раздел **Рассылка** (флаеры) / срочные + свой чат на Единый Сайт

Web Push: VAPID + тумблер в шапке. Токены мессенджеров только на сервере.

### Утро 06:00 → мессенджеры

Каждый день **06:00 Europe/Moscow** уходят **два** сообщения (параллельно): медитация + расписание собраний.

- Медитация: `GET https://na-russia.org/api/daily-meditation/`
- Расписание: `na-russia.org` (locality `45`) + online с `аннн.рф`
- TG/MAX: HTML — **время жирным**, имя группы — ссылка на аннн.рф (без URL в скобках)
- WhatsApp: `*время*` + имя и URL отдельной строкой
- Рабочие собрания (`types: 9`) не включаются
- UI → **Расписание**: превью обоих + **Отправить сейчас** (оба сразу)
- `GET /api/schedule/preview`, `GET /api/schedule/status`, `POST /api/schedule/send`
- `SCHEDULE_DRY_RUN=1` · локально cron **выкл.** (иначе дублирует TG/MAX); `SCHEDULE_CRON_ALLOW=1` чтобы включить

### Рассылка (флаеры)

- UI → **Рассылка**: картинка и/или текст + дата мероприятия → очередь
- После утреннего pack в тот же 06:00: окна **D−7 / D−3 / D−0** (не дублируются)
- Кнопка **Отправить сейчас** — принудительно
- `GET/POST /api/flyers`, `PUT/PATCH /api/flyers/:id`, `POST /api/flyers/:id/send`, `DELETE /api/flyers/:id`
- `FLYER_DRY_RUN=1` — не слать флаеры реально (отдельно от `SCHEDULE_DRY_RUN`)
- Файлы в `data/flyers/` (не в git); картинки с диска чистятся утром на **следующий день** после даты мероприятия (`purgeExpiredFlyerImages` в cron)

### Единый Сайт

- UI → **Единый Сайт**: чат группы с админом сайта (текст + фото), отметки «выполнено»
- `GET/POST /api/site-chats`, `GET/POST /api/site-chats/:id/messages`, `POST …/messages/:id/done`
- Файлы в `data/site-chat-files/` (не в git)

## Build / deploy

```bash
pnpm build
bash deploy/deploy.sh
```

Прод: статика + API, nginx → https://mailing52.ru  
`.wa-auth` на сервер **не заливается** (нужны оба флага: `SYNC_WA_AUTH=1 I_KNOW_WA_AUTH_OVERWRITE=1`).
