# The image of the tests. It also carries the init schema and the stubs to the other parts of the release.
FROM @baseImage@
WORKDIR /tests
COPY . .
# Downloads the dependencies now, so that the run in the cluster does not have to.
RUN @mount@@prepare@
CMD ["sh", "@scripts@/run-tests.sh"]
