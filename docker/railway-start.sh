#!/usr/bin/env bash
# Starts the watch-only wallet and the site. If either one stops, so does the container, and the host restarts it.
set -euo pipefail

if [ "$(id -u)" = 0 ]; then
  mkdir -p /data/site /data/wallet
  chown -R node:node /data
  exec setpriv --reuid=node --regid=node --init-groups bash "$0"
fi

: "${OVERPAY_TOKEN:?set it in the variables of the service}"
zecd=(zecd --datadir /data/wallet --network main --server zecrocks)
if [ ! -d /data/wallet/default ]; then
  : "${ZECD_UFVK:?set it in the variables of the service}"
  # Only payments from now on matter. Without this the wallet first reads months of blocks and answers nothing.
  birthday=$("${zecd[@]}" chain-info | awk '/^birthday for new/ { print $NF }')
  "${zecd[@]}" init --wallet default --ufvk "$ZECD_UFVK" --birthday "${birthday:?the Zcash server does not answer}" > /dev/null
fi

# The wallet answers only inside this container, so a new password at every start is enough.
ZECD_RPC_PASSWORD=$(node -p 'crypto.randomBytes(24).toString("hex")')
export ZECD_RPC_PASSWORD ZECD_RPC_USER=keyguard ZECD_RPC_URL=http://127.0.0.1:8232
# A viewing key cannot send.
export AUTO_TOPUP=false
unset ZECD_UFVK

"${zecd[@]}" --rpcuser keyguard --rpcbind 127.0.0.1 --rpcport 8232 &
node_modules/.bin/next start -p "${PORT:-3100}" &
wait -n
exit 1
