#!/bin/sh
# Runs once in the PostgreSQL container, at its first start. /schema holds the init schema: init.sql, which may start
# more files.
cd /schema || exit 1
if [ ! -f init.sql ]; then
  find . -name '*.sql' | sort | sed "s/.*/\\\\ir '&'/" >init.sql
fi
if ! psql -X -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f init.sql >/tmp/schema.log 2>&1; then
  cat /tmp/schema.log
  echo "cannot load the init schema"
  exit 1
fi
grep -E '(ERROR|FATAL): ' /tmp/schema.log
echo "init schema loaded, $(grep -cE '(ERROR|FATAL): ' /tmp/schema.log) errors"
touch /tmp/schema-loaded
