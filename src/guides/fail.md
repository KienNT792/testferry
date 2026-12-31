# A test fails

Never change the expected values. Look for the cause in this order:

1. Compile error: usually the template. Tell the user, because it affects every test.
2. ORA-00001 or a failing second run: rows are left over. Add the table to "cleanup" of the case.
3. ORA-02291: a parent row is missing in the seed.
4. ORA-00942 or ORA-06550: an object is missing in the init schema. Use `schema show <name> --db`.
5. Wrong status code: a stub does not match, a header is missing, or the user in the seed has no right.
6. Wrong body: compare it with the old test. If data and stubs are right, it may be a real bug. Report it.

Connection refused means that the local stack is not running. Ask the user to start it.

If only the build fails and the test passes on this machine, compare the two: data that another test class left behind, the order of the classes, addresses, versions of the images. Use `guide cluster`.
