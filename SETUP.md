# Настоящие платежи и отчёты

Нужны двое: один берёт ключ Overpay, другой поднимает кошелёк. Кошелёк и сайт работают на одном компьютере (Linux x86-64).

## 1. Ключ Overpay

1. Откройте https://overpay.com/zcash-build#claim, подключите GitHub (аккаунт старше 30 дней) и подтвердите email. На счёт придёт $50. Успеть до конца воскресенья по UTC, пока кредиты не кончились.
2. Откройте https://overpay.com/account/api_keys и создайте ключ: имя `keyguard`, срок 30 дней, общий лимит $10.
3. Сразу скопируйте ключ: он показывается один раз.

## Быстрый путь: Docker

Заменяет шаги 2 и 3. Нужен только ключ из шага 1. Кошелёк создаётся новый, в томе Docker.

```bash
git clone https://github.com/Nurswizz/zec-keyguard && cd zec-keyguard
echo "OVERPAY_TOKEN=ваш_ключ" > .env
echo "ZECD_RPC_PASSWORD=$(openssl rand -hex 24)" >> .env
export COMPOSE_FILE=compose.yaml:compose.live.yaml

docker compose run --rm zecd init --wallet default   # один раз, запишите 24 слова на бумагу
docker compose up -d
docker compose logs -f zecd                          # кошелёк догоняет сеть
```

Сайт откроется на http://localhost:3100. Остановить: `docker compose down`. **Не добавляйте `-v`**: это удалит кошелёк вместе с деньгами.

## 2. Кошелёк zecd

Нужна именно версия **0.11.0-rc1**. Стабильная 0.10.0 запускается, но не понимает текущие правила сети.

```bash
mkdir -p ~/zecd && cd ~/zecd
U=https://github.com/zecrocks/zecd/releases/download/v0.11.0-rc1
curl -fLO $U/zecd-0.11.0-rc1-linux-amd64.tar.gz -fLO $U/SHA256SUMS
sha256sum -c --ignore-missing SHA256SUMS     # должно быть OK
tar xzf zecd-0.11.0-rc1-linux-amd64.tar.gz --strip-components=1

./zecd --network main --server zecrocks chain-info   # в конце должно быть OK
```

Создайте кошелёк. Команда один раз покажет 24 слова: запишите их на бумагу.

```bash
./zecd --datadir ~/zecd/wallet --network main --server zecrocks init --wallet default
```

Придумайте пароль и запустите. Терминал не закрывайте.

```bash
openssl rand -hex 24        # это пароль, сохраните его
read -rs ZECD_RPC_PASSWORD && export ZECD_RPC_PASSWORD    # вставьте пароль, Enter
./zecd --datadir ~/zecd/wallet --network main --server zecrocks \
  --rpcuser keyguard --rpcbind 127.0.0.1 --rpcport 8232
```

Проверка из второго терминала (curl спросит пароль). `result` должен быть больше нуля:

```bash
curl --user keyguard http://127.0.0.1:8232 -d '{"jsonrpc":"1.0","id":"1","method":"getblockcount","params":[]}'
```

## 3. Подключить к сайту

Замените содержимое `web/.env.local`. Строки `DEMO_MODE` быть не должно.

```
ZECD_RPC_URL=http://127.0.0.1:8232
ZECD_RPC_USER=keyguard
ZECD_RPC_PASSWORD=пароль из шага 2
OVERPAY_TOKEN=ключ из шага 1
REPORT_PRICE_ZEC=0.001
REPORT_LANGUAGE=en
AUTO_TOPUP=false
```

Затем `cd web && npm install && npx next dev -p 3100`.

## 4. Проверить

1. На http://localhost:3100 загрузите пример и купите отчёт.
2. Оплатите QR с другого кошелька (Zingo, Zodl). Нужно чуть больше 0.001 ZEC, с запасом на комиссию.
3. После трёх подтверждений, обычно 4–6 минут, появится отчёт.

## 5. Автопополнение кредитов

Когда кредиты Overpay заканчиваются, сайт сам отправляет часть ZEC из кошелька на постоянный адрес счёта Overpay. **Это настоящие деньги без подтверждения человеком, вернуть кредиты в ZEC нельзя.** Включайте после шага 4: `AUTO_TOPUP=true`.

| Настройка | По умолчанию | Что значит |
|---|---|---|
| `TOPUP_THRESHOLD_CENTS` | 100 | пополнять, если кредитов меньше (в центах) |
| `TOPUP_AMOUNT_ZEC` | 0.001 | сумма одного пополнения |
| `TOPUP_DAILY_CAP_ZEC` | 0.003 | предел за сутки по UTC без комиссий сети, не больше 1 |
| `TOPUP_RESERVE_ZEC` | 0.002 | всегда остаётся в кошельке |

- Проверка идёт после каждого отчёта. Нужны доступные `резерв + сумма + 0.0025` ZEC. Оплату от клиента zecd разрешает тратить после 10 подтверждений.
- Следующее пополнение возможно только после 10 подтверждений прошлого.
- В логе `last_outcome_unknown`: ответ кошелька потерян, и отправка в нём не найдена. Подождите час и проверьте `listtransactions` в zecd. Если этого платежа точно нет, снимите блокировку из папки `web`:

```bash
node -e "new (require('node:sqlite').DatabaseSync)('data/orders.db').exec(\"UPDATE topups SET status = 'failed' WHERE status = 'unknown'\")"
```

- В логе `allowance_address_changed`: Overpay прислал другой адрес, чего быть не должно. Сначала узнайте причину у Overpay, потом:

```bash
node -e "new (require('node:sqlite').DatabaseSync)('data/orders.db').exec('DELETE FROM allowance')"
```

Если сайт стоит за своим прокси (nginx, Caddy) или туннелем (cloudflared), добавьте `TRUST_PROXY=true`: лимит в 30 заказов и 300 проверок заказа в минуту станет отдельным для каждого IP. Без прокси не включайте.

## Сайт на Railway

Сайт и кошелёк работают в одном контейнере (`docker/railway.Dockerfile`). Там только ключ просмотра: сервер видит оплаты, но потратить их не может. Поэтому автопополнение на сервере выключено.

1. [railway.com](https://railway.com) → New Project → Deploy from GitHub repo → ваш репозиторий. Первый запуск упадёт, это нормально: нет переменных. Без GitHub: `railway up` из папки проекта.
2. Правая кнопка на сервисе → Attach volume, путь `/data`. Без него при каждом обновлении пропадут заказы.
3. Ключ просмотра выведите у себя. Он показывает всю историю кошелька, поэтому вставляйте его только в Railway:

```bash
~/zecd/zecd --datadir ~/zecd/wallet --network main --server zecrocks export-ufvk
```

4. Variables сервиса: `ZECD_UFVK` (ключ просмотра), `OVERPAY_TOKEN` (ключ Overpay), `TRUST_PROXY=x-real-ip`, `RAILWAY_DOCKERFILE_PATH=docker/railway.Dockerfile`. Нажмите Deploy.
5. Settings → Networking → Generate Domain.

Больше одной копии сервиса не запускайте: заказы лежат в файле на диске.

## Безопасность

- 24 слова, пароль и ключ не отправляйте в Telegram, GitHub и нейросети. Передавайте через менеджер паролей.
- Держите в кошельке только деньги для демо: сид хранится на диске так, что zecd открывает его без пароля.
- Не меняйте `127.0.0.1` на `0.0.0.0`.
- Если ключ Overpay утёк, отзовите его на той же странице.
