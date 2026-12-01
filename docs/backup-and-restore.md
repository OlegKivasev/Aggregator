# Резервное копирование и бесшовное восстановление CD Agregator

Документ описывает настроенную систему автоматического резервного копирования агрегатора на сервере (`aggregator.kovlab.com`) и порядок переноса на новый сервер с сохранением всех данных, поставщиков и автоматическим переподключением 1С.

---

## Что попадает в каждый бэкап

Скрипт `/usr/local/bin/aggregator-backup.sh` **3 раза в день (04:15, 13:15, 21:15)** создаёт единый зашифрованный архив `aggregator-YYYY-MM-DD_HH-MM-SS.tar.zst.gpg` и загружает его сразу в **два независимых облака** через `rclone`:

```text
yadisk:Backups/91.184.246.232/aggregator-backups/
gdrive:Backups/91.184.246.232/aggregator-backups/
```

Если одно из облаков временно недоступно, загрузка во второе всё равно выполняется. В каждом облаке хранятся последние **21 копия** (7 дней, старые удаляются автоматически после успешной загрузки и проверки размера новой копии).

Аналогично настроен бэкап **Vaultwarden** (`/usr/local/bin/vaultwarden-backup.sh`, **3 раза в день в 04:05, 13:05, 21:05**, хранятся последние **21 копия**):

```text
yadisk:Backups/91.184.246.232/vaultwarden-backups/
gdrive:Backups/91.184.246.232/vaultwarden-backups/
```

Внутри архива:
1. **`db/garage.sqlite`** — консистентный онлайн-снапшот БД, созданный через встроенный `node:sqlite` (`backup()`) **без остановки сервиса**, проверенный `PRAGMA integrity_check`. Содержит пользователей, сессии, рабочие/тестовые заказ-наряды, ключ номенклатуры 1С (`nomenclature_sources`), корзину, историю заказов, гараж, уведомления VK и кэш применимости.
2. **`state/`** — полное содержимое `STATE_DIR` (`/var/lib/autoservice-aggregator`): зашифрованные учётные данные поставщиков, ключ и прокси PartsAPI, настройки VK, cookies/сессии Mladov и Armtek.
3. **`etc/autoservice-aggregator/credentials.env`** — мастер-ключ шифрования `SUPPLIER_CREDENTIALS_ENCRYPTION_KEY`, секрет 1С `ONEC_REPAIRS_INTEGRATION_SECRET` и начальные учётные данные администратора.
4. **`etc/systemd/system/`** — `autoservice-aggregator.service` и drop-in конфиги (`autoservice-aggregator.service.d/*`).
5. **`etc/caddy/Caddyfile`** — маршрутизация HTTPS для `aggregator.kovlab.com`.
6. **`manifest.json`** — дата, ветка и коммит Git, версии Node.js/pnpm, пути и SHA-256 снимка БД (плюс `code/git.patch`, если были незакоммиченные правки).

**Шифрование:** архив шифруется `gpg` (AES-256) в потоке (`tar | zstd -3 -T1 | gpg`) без записи незашифрованного архива на диск. Парольная фраза хранится на сервере в `/etc/autoservice-aggregator/backup.passphrase` (`chmod 600`) и **не включается в архив**. Обязательно храните копию парольной фразы вне сервера (например, в Vaultwarden и локально).

---

## Повседневное обслуживание и ручной запуск

- **Запустить бэкап вручную:**
  ```bash
  sudo /usr/local/bin/aggregator-backup.sh
  ```
- **Посмотреть лог бэкапов:**
  ```bash
  tail -n 50 /var/log/aggregator-backup.log
  ```
- **Посмотреть список копий в облаках:**
  ```bash
  rclone lsl yadisk:Backups/91.184.246.232/aggregator-backups/
  rclone lsl gdrive:Backups/91.184.246.232/aggregator-backups/
  ```
- **Проверить расписание cron:** `/etc/cron.d/aggregator-backup` (`15 4 * * *`).

---

## Переезд на новый сервер (аварийное восстановление)

### Предварительно (делается один раз заранее)
В Cloudflare → `kovlab.com` → **DNS → Records** у A-записи `aggregator` должен быть выставлен **TTL: 5 min** (или `Auto` при режиме `DNS only` — серое облачко). Это гарантирует переключение IP за несколько минут.

### Шаги восстановления на чистой Ubuntu

1. **Скачайте последний бэкап** `aggregator-*.tar.zst.gpg` с Яндекс.Диска (`Backups/91.184.246.232/aggregator-backups/`) и скрипт `restore-aggregator.sh` (лежит в этой же папке на Яндекс.Диске и в репозитории `scripts/restore-aggregator.sh`) на новый сервер.
2. **Запустите восстановление от `root`:**
   ```bash
   sudo bash restore-aggregator.sh --archive /root/aggregator-YYYY-MM-DD_HH-MM-SS.tar.zst.gpg
   ```
   Скрипт запросит парольную фразу GPG (либо передайте `--passphrase-file /path/to/passphrase`). Он автоматически:
   - поставит Node.js 26, `pnpm`, `caddy`, `gpg`, `zstd`, `git`;
   - расшифрует архив и проверит SHA-256 + `PRAGMA integrity_check` у `garage.sqlite`;
   - склонирует репозиторий на точный коммит из `manifest.json`, установит зависимости и Chromium Playwright;
   - восстановит `garage.sqlite` (удалив старые `-wal`/`-shm`), `STATE_DIR`, `credentials.env`, systemd-юниты и `Caddyfile`;
   - запустит `autoservice-aggregator` и `caddy` и проверит `/api/health` и `/api/integration/1c/repairs/status`.
3. **Переключите DNS:** в Cloudflare → **DNS → Records** измените IP в A-записи `aggregator` на IP нового сервера (режим `DNS only`, серое облачко).
4. **Проверьте работу:**
   - через 1–5 минут откройте `https://aggregator.kovlab.com` — Caddy сам выпустит TLS-сертификат Let's Encrypt;
   - проверьте вход пользователей, список поставщиков, заказ-наряды и номенклатуру;
   - **в 1С менять ничего не нужно:** оба секрета (`ONEC_REPAIRS_INTEGRATION_SECRET` и ключ номенклатуры в `garage.sqlite`) восстановлены, регламентные задания 1С автоматически продолжат обмен по `https://aggregator.kovlab.com`.
   - *Примечание:* если между последним бэкапом (04:15) и сбоем в 1С успели создаться или измениться заказ-наряды, после переезда можно в 1С открыть «Интеграция с агрегатором → Для разработчиков» и выполнить повторную выгрузку, чтобы дослать разницу за последние часы.
5. **Настройте бэкапы на новом сервере:** перенесите `/usr/local/bin/aggregator-backup.sh`, `/etc/cron.d/aggregator-backup`, `/etc/logrotate.d/aggregator-backup`, `/etc/autoservice-aggregator/backup.passphrase` и конфиг `rclone` (`~/.config/rclone/rclone.conf`).
