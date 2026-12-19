# Архитектура

- `cli/` (Rust): библиотека и команда `keyguard`. Кандидат считается ключом, только если декодируется с верной контрольной суммой (`zcash_address`, `bech32`, `bs58`, `bip39`). Сети не использует.
- `web/` (Next.js): сайт и API платных отчётов. Формат данных: `web/src/lib/contract.ts`.

```
keyguard --json ──> web: POST /api/orders ──> zecd (адрес, платежи)
                                         └──> Overpay (AI-отчёт после оплаты)
```

Заказы хранятся в SQLite. Внешние сервисы: zecd (JSON-RPC, держит ключи кошелька) и Overpay API.
