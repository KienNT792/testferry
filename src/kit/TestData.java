package @package@;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

/** Puts the rows of a CSV file into the database of the test. The first column names the case, the others hold SQL. */
final class TestData {

    private TestData() {
    }

    static void load(String file, String url, String user, String password) throws IOException, SQLException {
        List<List<String>> rows = read(file);
        try (Connection connection = DriverManager.getConnection(url, user, password)) {
            connection.setAutoCommit(false);
            try (Statement statement = connection.createStatement()) {
                // The first row holds the names of the columns.
                for (List<String> row : rows.subList(1, rows.size())) {
                    for (String sql : row.subList(1, row.size())) {
                        if (!sql.trim().isEmpty()) {
                            run(statement, sql, file, row.get(0));
                        }
                    }
                }
            }
            connection.commit();
        }
    }

    private static void run(Statement statement, String sql, String file, String id) throws SQLException {
        try {
            statement.execute(sql);
        } catch (SQLException e) {
            throw new SQLException(file + ", row of " + id + ": " + e.getMessage() + "\n" + sql, e.getSQLState(), e.getErrorCode(), e);
        }
    }

    /** Values may be quoted. Inside of quotes, commas and line breaks belong to the value, and "" is a quote. */
    static List<List<String>> read(String file) throws IOException {
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder value = new StringBuilder();
        boolean quoted = false;
        try (InputStream in = TestData.class.getResourceAsStream("/" + file)) {
            if (in == null) {
                throw new IOException("Not on the class path: " + file);
            }
            BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
            int c = reader.read();
            while (c != -1) {
                int next = reader.read();
                if (quoted) {
                    if (c == '"' && next == '"') {
                        value.append('"');
                        next = reader.read();
                    } else if (c == '"') {
                        quoted = false;
                    } else {
                        value.append((char) c);
                    }
                } else if (c == '"') {
                    quoted = true;
                } else if (c == ',') {
                    row.add(value.toString());
                    value.setLength(0);
                } else if (c == '\n') {
                    row.add(value.toString());
                    value.setLength(0);
                    rows.add(row);
                    row = new ArrayList<>();
                } else if (c != '\r') {
                    value.append((char) c);
                }
                c = next;
            }
        }
        if (value.length() > 0 || !row.isEmpty()) {
            row.add(value.toString());
            rows.add(row);
        }
        return rows;
    }
}
