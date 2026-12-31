#!/bin/sh
# Runs once in the Oracle container, at its first start. /schema holds the init schema: init.sql, which may start more
# files, and perhaps grants.sql.
cd /schema || exit 1
run() { # file, then the login
  file=$1
  shift
  sqlplus -s -L "$@" <<SQL
SET DEFINE OFF SQLBLANKLINES ON
@$file
EXIT
SQL
}
user="$APP_USER/$APP_USER_PASSWORD@//localhost:1521/$DB_SERVICE"
if [ ! -f init.sql ]; then
  find . -name '*.sql' ! -name grants.sql | sort | sed 's/^/@/' >init.sql
fi
if [ -f grants.sql ]; then
  { echo "ALTER SESSION SET CONTAINER = $DB_SERVICE;"; cat grants.sql; } >/tmp/grants.sql
  run /tmp/grants.sql / as sysdba >/tmp/schema.log 2>&1
fi
if [ "$SCHEMA_RUN_AS" = sys ]; then
  set -- / as sysdba
else
  set -- "$user"
fi
if ! run init.sql "$@" >>/tmp/schema.log 2>&1; then
  cat /tmp/schema.log
  echo "cannot load the init schema"
  exit 1
fi
grep -E '^(ORA|SP2|PLS)-' /tmp/schema.log | sort | uniq -c
errors=$(grep -cE '^(ORA|SP2)-' /tmp/schema.log)

# Objects may need others that came later. Compile once more, then name those that stay broken.
cat >/tmp/check.sql <<'SQL'
SET HEADING OFF FEEDBACK OFF PAGESIZE 0 LINESIZE 300
BEGIN DBMS_UTILITY.COMPILE_SCHEMA(USER, FALSE); END;
/
SELECT 'INVALID ' || O.OBJECT_TYPE || ' ' || O.OBJECT_NAME || ': ' ||
  (SELECT MIN(SUBSTR(E.TEXT, 1, 150)) KEEP (DENSE_RANK FIRST ORDER BY E.SEQUENCE) FROM USER_ERRORS E
    WHERE E.NAME = O.OBJECT_NAME AND E.TYPE = O.OBJECT_TYPE)
FROM USER_OBJECTS O WHERE O.STATUS = 'INVALID' ORDER BY O.OBJECT_NAME;
SQL
run /tmp/check.sql "$user" >/tmp/invalid.log 2>&1
grep '^INVALID' /tmp/invalid.log
echo "init schema loaded, $errors errors, $(grep -c '^INVALID' /tmp/invalid.log) invalid objects"
touch /tmp/schema-loaded
