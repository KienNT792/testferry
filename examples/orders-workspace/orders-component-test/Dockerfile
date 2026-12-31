FROM maven:3.9-eclipse-temurin-17
WORKDIR /tests
COPY pom.xml run-tests.sh ./
COPY src src
RUN mvn -q -B test-compile
CMD ["sh", "run-tests.sh"]
