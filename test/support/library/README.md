# Library for the tests

An invented library with test helpers in the Screenplay style, as `src/library.js` finds it in a local Maven repository.
`src/framework` has only the signatures that the compiler needs. They are not in the jars.

Rebuild the jars after a change with Java 17:

```sh
cd test/support/library
rm -rf out && mkdir out
javac --release 8 -d out/framework $(find src/framework -name '*.java')
javac --release 8 -cp out/framework -d out/core $(find src/core -name '*.java')
javac --release 11 -cp out/framework:out/core -d out/automation $(find src/automation -name '*.java')
cp src/automation/automation.properties out/automation
jar --create --file core-1.2.jar -C out/core .
jar --create --file automation-3.0.jar -C out/automation .
jar --create --file automation-3.0-sources.jar -C src/automation .
rm -rf out
```
