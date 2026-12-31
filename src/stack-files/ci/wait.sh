#!/bin/sh
# Runs in the cluster. Waits until each host:port answers. A part answers when it is ready, not when it starts.
open() {
  if command -v bash >/dev/null; then
    bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null
  elif command -v nc >/dev/null; then
    nc -z "$1" "$2" 2>/dev/null
  else
    echo "The image of the tests needs bash or nc" && exit 1
  fi
}
for address in "$@"; do
  echo "waiting for $address"
  until open "${address%:*}" "${address##*:}"; do sleep 2; done
done
