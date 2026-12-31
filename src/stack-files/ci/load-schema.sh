#!/bin/sh
# Runs once in the Oracle container, at its first start.
if [ "$SCHEMA_RUN_AS" = sys ]; then
  set -- / as sysdba
else
  set -- "$APP_USER/$APP_USER_PASSWORD@//localhost:1521/$DB_SERVICE"
fi
if ! sqlplus -s -L "$@" >/tmp/schema.log 2>&1 <<SQL
SET DEFINE OFF SQLBLANKLINES ON
@/schema/init.sql
EXIT
SQL
then
  cat /tmp/schema.log
  echo "cannot load the init schema"
  exit 1
fi
grep -E '^(ORA|SP2|PLS)-|compilation errors' /tmp/schema.log | sort | uniq -c
echo "init schema loaded, $(grep -cE '^(ORA|SP2)-' /tmp/schema.log) errors"
touch /tmp/schema-loaded
