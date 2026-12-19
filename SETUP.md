# Настоящие платежи и отчёты

Нужны двое: один берёт ключ Overpay, другой поднимает кошелёк. Кошелёк и сайт работают на одном компьютере (Linux x86-64).

## 1. Ключ Overpay

1. Откройте https://overpay.com/zcash-build#claim, подключите GitHub (аккаунт старше 30 дней) и подтвердите email. На счёт придёт $50. Успеть до конца воскресенья по UTC, пока кредиты не кончились.
2. Откройте https://overpay.com/account/api_keys и создайте ключ: имя `keyguard`, срок 30 дней, общий лимит $10.
3. Сразу скопируйте ключ: он показывается один раз.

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
REPORT_PRICE_ZEC=0.01
REPORT_LANGUAGE=en
```

Затем `cd web && npm install && npx next dev -p 3100`.

## 4. Проверить

1. На http://localhost:3100 загрузите пример и купите отчёт.
2. Оплатите QR с другого кошелька (Zingo, Zodl). Нужно чуть больше 0.01 ZEC, с запасом на комиссию.
3. После трёх подтверждений, обычно 4–6 минут, появится отчёт.

## Безопасность

- 24 слова, пароль и ключ не отправляйте в Telegram, GitHub и нейросети. Передавайте через менеджер паролей.
- Держите в кошельке только деньги для демо: сид хранится на диске так, что zecd открывает его без пароля.
- Не меняйте `127.0.0.1` на `0.0.0.0`.
- Если ключ Overpay утёк, отзовите его на той же странице.
