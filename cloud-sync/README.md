# Облачное сохранение каталога MAX

Серверная часть личного кинотрекера. Каждый аккаунт MAX получает отдельную запись в D1.

## Что нужно создать в Cloudflare

1. Создать D1 database с именем `kinozal-max-data`.
2. Открыть Console базы и выполнить SQL из файла `schema.sql`.
3. Создать Worker с именем `kinozal-max-sync` и вставить код из `worker.js`.
4. В настройках Worker → Bindings добавить D1 database:
   - Variable name: `DB`
   - Database: `kinozal-max-data`
5. В Settings → Variables and Secrets добавить секрет:
   - Name: `MAX_BOT_TOKEN`
   - Value: токен бота MAX из кабинета разработчика.
6. Сохранить и развернуть Worker. Скопировать его HTTPS URL.

## API

Все запросы — POST JSON:
- `{ "action": "load", "initData": "<window.WebApp.initData>" }`
- `{ "action": "save", "initData": "<window.WebApp.initData>", "data": { ...backupData } }`

Worker проверяет подпись MAX на сервере. ID пользователя берётся только из проверенных данных MAX; клиентскому ID не доверяем.

## Безопасность

- Не публикуйте токен MAX в HTML или GitHub.
- Храните его только в Worker Secret `MAX_BOT_TOKEN`.
- Не используйте `initDataUnsafe` для авторизации.
- Для теста открывайте мини-приложение из MAX, чтобы MAX передавал WebAppData.
