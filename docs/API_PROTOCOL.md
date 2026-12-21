# GameHub v2 — Протокол REST API и WebSocket (`API_PROTOCOL.md`)

**OpenAPI 3.1 (REST):** генерируется из Rust-типов (`utoipa` → `apps/api --export-openapi` → `packages/api-client`).  
**WebSocket & WASM типы:** генерируются из Rust-типов (`ts-rs` → `packages/game-sdk/src/generated/`).

---

## 1. Общие соглашения REST API

- **Базовый префикс:** `/api/v1`
- **Авторизация:**
  - `Authorization: Bearer <token>` — JWT из `@idwick/sdk` (или токен сессии, выданный после `/auth/telegram-miniapp`).
  - Публичные эндпоинты кэшируются на Cloudflare Edge через `Cache-Control: public, s-maxage=15, stale-while-revalidate=30`.
  - Клиентский IP извлекается строго из доверенного заголовка `CF-Connecting-IP` (от `infra-ingress`), при отсутствии — peer IP.
- **Единый конверт ошибок (`ErrorEnvelope`):**
```json
{
  "error": {
    "code": "save_revision_conflict",
    "message": "Cloud save has a newer revision from another device",
    "request_id": "0194b7d2-...",
    "details": { "server_revision": 12, "server_device": "iPhone Safari", "server_updated_at": "2026-12-21T16:10:00Z" }
  }
}
```
- **Стандартные коды ошибок:** `unauthorized` (401), `forbidden` (403), `user_banned` (403), `chat_muted` (403), `server_authoritative_only` (403), `not_found` (404), `save_revision_conflict` (409), `payload_too_large` (413), `validation_failed` (422), `rate_limited` (429), `maintenance_mode` (503).

---

## 2. Каталог REST-эндпоинтов

### 2.1 Система, Auth и Профиль
| Метод и путь | Доступ | Назначение |
|---|---|---|
| `GET /api/v1/health` | Public | Проверка живости `apps/api`, PostgreSQL 18 и Valkey 9 (`200` / `503`). |
| `GET /api/v1/bootstrap` | Public (`s-maxage=15`) | Публичный статус платформы: `maintenance_mode`, `feature_flags`, активный `banner`, `ads_config` (без секретов), `current_season_id`, `ws_protocol_version`. |
| `POST /api/v1/auth/telegram-miniapp` | Public (TMA) | Обмен подписанной `Telegram.WebApp.initData` через `idwick-sdk::exchange_telegram_miniapp` → выдача API-сессии для единого аккаунта. |
| `POST /api/v1/ws/ticket` | User | Выдача одноразового `ws_ticket` (TTL 15s, потребляется через `GETDEL`). |
| `GET /api/v1/me` | User | Текущий пользователь, `role`, вечный/сезонный XP, `daily_streak`, `streak_freezes_left`, `profile_json`, список `user_unlocks`, счётчик непрочитанных `notifications`. |
| `PATCH /api/v1/me/profile` | User | Обновление `profile_json` (витрина ачивок, титул/рамка, приватность, управление, доступность, избранные игры, per-game настройки). |
| `GET /api/v1/users/{username}` | OptionalAuth | Публичный профиль игрока (уважает тумблеры приватности), витрина, `user_game_stats` (`playtime_sec`), рейтинги, **H2H** против текущего пользователя. |
| `POST /api/v1/redeem` | User | Активация промокода (`redeem_codes`) → атомарное начисление в `user_unlocks` / `streak_freezes_left`. |

### 2.2 Каталог, Заезды, Античит, Лидерборды и Облачные сейвы
| Метод и путь | Доступ | Назначение |
|---|---|---|
| `GET /api/v1/games` | Public (`s-maxage=30`) | Список активных игр (с учётом админских оверрайдов, режимов, `sort_order`, `rating.strategy`, `achievements`). |
| `GET /api/v1/games/{slug}` | Public (`s-maxage=30`) | Полный манифест и метаданные игры. |
| `POST /api/v1/runs/start` | User | Выдаёт одноразовый `run_token` + детерминированный `seed` (обычный, Daily или из `challenge_run_id`). |
| `POST /api/v1/runs/submit` | User | Принимает `run_token`, `score`, `duration_ms`, `metadata`, `replay_blob` (до 64 КБ). Валидирует через `GameValidator`, обновляет `best_scores` + Valkey `ZSET`, публикует `DomainEvent::RunVerified`. Возвращает `run_id`, `rank`, `total_players`, `xp_gained`, `unlocked_achievements`. |
| `GET /api/v1/runs/{run_id}` | OptionalAuth | Детали `GameRun` (проверяет приватность владельца и статус `verified`). |
| `GET /api/v1/runs/{run_id}/replay` | OptionalAuth | Отдаёт сжатый `replay_blob` (скрыт для чужих Daily-заездов до 00:00 UTC следующего дня). |
| `POST /api/v1/games/{slug}/playtime` | User | Дельта активного игрового времени (`delta_sec <= wall_clock_elapsed`, макс. раз в 60с). |
| `GET /api/v1/leaderboards/{slug}/{mode}` | OptionalAuth (`s-maxage=15` для `scope=all`) | Параметры: `device=all\|desktop\|mobile`, `period=all_time\|weekly\|daily`, `season`, `scope=all\|friends\|around_me`, `limit`. Читает из Valkey `ZSET` (`O(log N)`). |
| `GET /api/v1/leaderboards/platform/season` | Public (`s-maxage=15`) | Сезонный лидерборд по уровню и XP (`lb:platform:season:{id}:xp`). |
| `GET /api/v1/games/{slug}/save` | User | Возвращает `{ schema_version, revision, payload_json, updated_at, elapsed_sec }`. |
| `PUT /api/v1/games/{slug}/save` | User | Принимает `{ schema_version, expected_revision, device_label, payload_json, force? }`. При несовпадении `revision` → `409 save_revision_conflict` с метаданными обеих версий. |
| `DELETE /api/v1/games/{slug}/save` | User | Сброс облачного сохранения. |

### 2.3 Daily Challenge, Прогрессия, PvP-лобби, Друзья и Уведомления
| Метод и путь | Доступ | Назначение |
|---|---|---|
| `GET /api/v1/daily/today` | OptionalAuth | Игры дня, таймер до 00:00 UTC, лучший результат и место текущего игрока, текущий `daily_streak`. |
| `GET /api/v1/daily/{date}/archive` | OptionalAuth | Тренировочный `seed` прошедшего Daily (без записи в дневной рейтинг). |
| `GET /api/v1/achievements` | OptionalAuth | Каталог ачивок (секретные скрыты до получения) + `%` редкости из Valkey + прогресс текущего игрока. |
| `POST /api/v1/rooms` | OptionalAuth | Создание комнаты (`game_slug`, `mode_id`, `is_public`, `is_ranked`, `settings`). Гости могут создавать только Casual-комнаты (строгий IP rate-limit). |
| `GET /api/v1/rooms/public` | OptionalAuth | Список открытых публичных лобби (`lobby:public:*`). |
| `GET /api/v1/rooms/{code}` | OptionalAuth | Краткое превью комнаты для страницы `/join/{code}` (игра, места `1/2`, Casual/Ranked). |
| `GET /api/v1/friends` | User | Друзья с live-presence из Valkey, входящие/исходящие заявки, чёрный список. |
| `POST /api/v1/friends/request` / `accept` / `remove` / `block` | User | Управление дружбой и чёрным списком. |
| `POST /api/v1/invites` | User | Отправка инвайта другу в комнату (пишет в `notifications`, пушит в `/ws`, ставит задачу в Web Push и Telegram-бота). |
| `GET /api/v1/notifications` / `POST /api/v1/notifications/read` | User | История «Колокольчика» и отметка прочитанных. |
| `PUT /api/v1/notifications/channels` | User | Настройка каналов уведомлений и подписка Web Push (проверка SSRF allowlist). |
| `POST /api/v1/notifications/telegram/link-token` | User | Генерация 128-бит CSPRNG deep-link `t.me/<bot>?start=<token>` (TTL 10m). |
| `POST /api/v1/webhooks/telegram` | Telegram Secret | Webhook бота с constant-time проверкой `X-Telegram-Bot-Api-Secret-Token`. |
| `POST /api/v1/reports` | User | Жалоба на игрока / сообщение чата / `game_run` (автоматически снимает immutable `evidence_snapshot_json`). |
| `GET /og/{kind}/{id}.png` | Public (`s-maxage=900`) | Кэшированная PNG OG-карточка (`resvg` + кириллица) для комнат, вызовов и профилей. |

### 2.4 Модульная админ-панель (`/api/v1/admin/*`)
- **Moderator + Admin:** `GET /admin/anticheat/flags`, `POST /admin/anticheat/{run_id}/resolve`, `GET /admin/reports`, `POST /admin/reports/{id}/resolve`, `GET /admin/rooms/live`, `POST /admin/rooms/{code}/close`, `PUT /admin/settings/chat-stopwords`, `POST /admin/users/{id}/sanctions` (мут чата / бан лидербордов / бан).
- **Admin only:** `GET /admin/overview`, `PUT /admin/settings/{key}` (Maintenance, Feature Flags, `ads_config`, `xp_event_config`), `POST /admin/ops/rebuild-leaderboards`, `POST /admin/ops/sync-games`, `POST /admin/ops/flush-og-cache`, `POST /admin/ops/test-telegram`, `PATCH /admin/games/{slug}`, `POST /admin/seasons/advance`, `POST /admin/daily/regenerate`, `POST /admin/announcements`, `POST /admin/redeem-codes`, `POST /admin/users/{id}/purge-scores`, `POST /admin/users/{id}/grant`, `GET|DELETE /admin/users/{id}/saves/{slug}`, `POST /admin/users/{id}/anonymize`, `GET /admin/audit-logs`.

---

## 3. Мультиплексированный WebSocket-протокол (`/ws`, `v: 1`)

### 3.1 Подключение и безопасность
- **Авторизованный пользователь:** `GET /ws?ticket=<ws_ticket>` (потребляется через `GETDEL`, 1 сокет на вкладку, регистрация `conn_id` в `presence:user:{id}:conns` с `HEXPIRE 90s`).
- **Гость (только на время комнаты):** `GET /ws?guest_id=<uuid>&guest_name=<name>` (опционально `&seat_token=<hmac>` при реконнекте).
- **Проверки на upgrade:** строгий `Origin`, проверка `is_banned`, лимит подключений на IP (`CF-Connecting-IP`).
- **Лимиты соединения:** `max_message_size = 16 KiB`, bounded outbound channel (`capacity = 64` — slow client отключается, не раздувая RAM).

### 3.2 Версионированный конверт
Все сообщения — JSON с обязательным `v: 1`:
```json
{ "v": 1, "type": "room.state", "seq": 42, "payload": { ... } }
```

### 3.3 События Клиент → Сервер (`WsClientEvent`)
| `type` | Payload | Назначение |
|---|---|---|
| `ping` | `{ ts }` | Heartbeat раз в 35с (продлевает `HEXPIRE` presence). |
| `presence.set` | `{ status, game_slug?, mode_id?, room_code? }` | Обновление статуса игрока («Играет в Tetris»). |
| `room.subscribe` | `{ code, seat_token? }` | Вход в комнату (или зритель); проверяет права, кик и чёрный список. |
| `room.unsubscribe` | `{ code }` | Выход из комнаты. |
| `room.sit` / `room.spectate` | `{ code, seat?, queue_next? }` | Занять место, уйти в зрители или встать в очередь на следующий матч. |
| `room.ready` | `{ code, ready: bool }` | Ready Check перед стартом. |
| `room.action` | `{ code, action: Value }` | Игровой ход / событие в `RoomGameHandler::apply_action`. |
| `room.rematch` | `{ code, vote: bool }` | Голосование за рематч. |
| `room.host` | `{ code, op: "change_game"\|"kick"\|"transfer"\|"settings", ... }` | Действия хоста (смена игры прямо в комнате, кик, передача прав). |
| `room.chat` | `{ code, text }` | Мини-чат (≤ 200 символов, NFC + strip BiDi/zero-width, без URL/HTML, `aho-corasick`, rate-limit). |
| `room.emoji` | `{ code, emoji_id }` | Whitelisted эмодзи-реакция (rate-limit). |
| `mm.join` / `mm.leave` | `{ game_slug, mode_id, ranked: bool }` | Вход/выход из очереди Quick Match. |

### 3.4 События Сервер → Клиент (`WsServerEvent`)
| `type` | Payload | Назначение |
|---|---|---|
| `hello` | `{ protocol_version: 1, server_time_ms, conn_id, seat_token? }` | Подтверждение handshake (гость получает HMAC `seat_token`). |
| `pong` | `{ ts, server_time_ms }` | Ответ на heartbeat. |
| `reload_required` | `{ min_client_version, reason }` | Сигнал старым вкладкам обновить страницу после несовместимого релиза. |
| `presence.friend` | `{ user_id, status, game_slug?, room_code? }` | Живое обновление статуса друга. |
| `notify.invite` | `{ invite_id, from_user, game_slug, mode_id, room_code }` | Мгновенный тост-инвайт с кнопкой «Принять». |
| `notify.achievement` | `{ achievement_id, tier, xp_reward, icon }` | Тост о разблокированной ачивке. |
| `notify.level_up` | `{ level, is_seasonal, unlocks }` | Тост о новом уровне и открытой косметике. |
| `room.state` | `{ code, seq, meta, seats, projected_state, deadlines }` | Персонализированный снимок состояния (**после `project_state(viewer_seat)` — Fog of War**). |
| `room.chat` | `{ code, id, sender, text, ts }` | Сообщение чата (отфильтровано по чёрному списку получателя). |
| `room.emoji` | `{ code, seat, emoji_id }` | Всплывающая реакция. |
| `room.finished` | `{ code, match_id, outcome, rating_deltas, xp_gained }` | Итоги матча + обновление рейтинга. |
| `mm.matched` | `{ room_code, game_slug, mode_id, is_ranked }` | Quick Match нашёл соперников — клиент сразу шлёт `room.subscribe`. |
| `error` | `{ code, message, ref_type? }` | Нефатальная ошибка команды (не рвёт сокет). |

---

## 4. Dual-Launch Link Resolver (Web ↔ Telegram Mini App)

| Веб-маршрут (`gamehub.nvclab.com`) | `startapp` в Telegram (`t.me/<bot>/<app>?startapp=...`) |
|---|---|
| `/join/<CODE>` | `j_<CODE>` |
| `/games/<slug>` | `g_<slug>` |
| `/games/<slug>?mode=<mode>` | `g_<slug>__<mode>` |
| `/games/<slug>?challenge=<runId>` | `c_<slug>__<base64url(runId)>` |
| `/daily` | `d` |
| `/u/<username>` | `u_<username>` |

- Сервер перехватывает HTML-запросы SPA-роутов `/join/:code`, `/games/:slug`, `/u/:username` для краулеров (`TelegramBot`, `Discordbot`, `Twitterbot`, `Slackbot`) и подставляет `<meta property="og:*">` со ссылкой на `/og/{kind}/{id}.png`.
