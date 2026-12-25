import java.io.*;
import java.math.*;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.util.*;

/**
 * Lets the extension use any JDBC driver: java -cp driver.jar Bridge.java
 * One request per line on stdin, a command and its base64 arguments separated by tabs.
 * One json object per line on stdout, in the order of the requests. Needs Java 11.
 */
public class Bridge {
    static Connection connection;
    /** Databases without schemas, like MySQL, are listed by catalog. */
    static boolean byCatalog;

    public static void main(String[] args) throws Exception {
        PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), false, "UTF-8");
        System.setOut(System.err); // some drivers print
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null; ) {
            StringBuilder json = new StringBuilder();
            try {
                String[] parts = line.split("\t", -1), arguments = new String[parts.length - 1];
                for (int i = 1; i < parts.length; i++) arguments[i - 1] = new String(Base64.getDecoder().decode(parts[i]), StandardCharsets.UTF_8);
                run(parts[0], arguments, json);
            } catch (Throwable error) {
                Throwable cause = error;
                while (cause.getMessage() == null && cause.getCause() != null) cause = cause.getCause();
                json.setLength(0);
                json.append("{\"error\":");
                text(json, cause.getMessage() == null ? cause.toString() : cause instanceof ClassNotFoundException ? "Driver class not found: " + cause.getMessage() : cause.getMessage());
                json.append('}');
            }
            out.println(json);
            out.flush();
        }
        if (connection != null) connection.close();
        System.exit(0); // drivers may leave threads behind
    }

    static void run(String command, String[] args, StringBuilder json) throws Exception {
        if (command.equals("open")) {
            if (!args[3].isEmpty()) Class.forName(args[3]);
            Properties properties = new Properties();
            if (!args[1].isEmpty()) properties.setProperty("user", args[1]);
            if (!args[2].isEmpty()) properties.setProperty("password", args[2]);
            connection = DriverManager.getConnection(args[0], properties);
            json.append("{}");
            return;
        }
        DatabaseMetaData meta = connection.getMetaData();
        String schema = args.length > 0 ? args[0] : null, catalog = byCatalog ? schema : connection.getCatalog();
        String pattern = byCatalog || schema == null || schema.isEmpty() ? null : escape(meta, schema);
        switch (command) {
            case "sql": sql(args[0], Integer.parseInt(args[1]), Integer.parseInt(args[2]), Integer.parseInt(args[3]), json); return;
            case "use": if (byCatalog) connection.setCatalog(schema); else connection.setSchema(schema); json.append("{}"); return;
            case "begin": connection.setAutoCommit(false); json.append("{}"); return;
            case "commit": connection.commit(); connection.setAutoCommit(true); json.append("{}"); return;
            case "rollback": connection.rollback(); connection.setAutoCommit(true); json.append("{}"); return;
            case "schemas": {
                List<String> names = column(meta.getSchemas(), "TABLE_SCHEM");
                byCatalog = names.isEmpty();
                if (byCatalog) names = column(meta.getCatalogs(), "TABLE_CAT");
                if (names.isEmpty()) names.add("");
                list(json, "schema", new TreeSet<>(names));
                return;
            }
            case "tables": tables(json, meta.getTables(catalog, pattern, "%", null), false); return;
            case "views": tables(json, meta.getTables(catalog, pattern, "%", null), true); return;
            case "procedures": list(json, "ROUTINE_NAME", new TreeSet<>(column(meta.getProcedures(catalog, pattern, "%"), "PROCEDURE_NAME"))); return;
            case "functions": list(json, "ROUTINE_NAME", new TreeSet<>(column(meta.getFunctions(catalog, pattern, "%"), "FUNCTION_NAME"))); return;
            case "columns": {
                Set<String> keys = new HashSet<>();
                try { keys.addAll(column(meta.getPrimaryKeys(catalog, byCatalog ? null : schema, args[1]), "COLUMN_NAME")); } catch (SQLException | AbstractMethodError e) { /* optional */ }
                json.append("{\"rows\":[");
                try (ResultSet rows = meta.getColumns(catalog, pattern, escape(meta, args[1]), "%")) {
                    for (boolean first = true; rows.next(); first = false) {
                        // in this order, some drivers can read a column only once and forwards
                        String name = rows.getString("COLUMN_NAME");
                        int kind = rows.getInt("DATA_TYPE");
                        String type = rows.getString("TYPE_NAME"), size = rows.getString("COLUMN_SIZE"), digits = rows.getString("DECIMAL_DIGITS");
                        String comment = rows.getString("REMARKS"), value = rows.getString("COLUMN_DEF"), nullable = rows.getString("IS_NULLABLE");
                        if (size != null && !type.contains("(")) {
                            if (kind == Types.DECIMAL || kind == Types.NUMERIC) type += "(" + size + (digits == null ? "" : "," + digits) + ")";
                            else if (kind == Types.CHAR || kind == Types.VARCHAR || kind == Types.NCHAR || kind == Types.NVARCHAR) type += "(" + size + ")";
                        }
                        json.append(first ? "{" : ",{");
                        pair(json, "name", name); json.append(',');
                        pair(json, "type", type); json.append(',');
                        pair(json, "nullable", nullable); json.append(',');
                        pair(json, "comment", comment); json.append(',');
                        pair(json, "defaultValue", value); json.append(',');
                        pair(json, "key", keys.contains(name) ? "PRI" : null); json.append('}');
                    }
                }
                json.append("]}");
                return;
            }
            default: throw new IllegalArgumentException(command);
        }
    }

    static void sql(String sql, int start, int limit, int timeout, StringBuilder json) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            try { if (limit > 0) statement.setMaxRows(start + limit); } catch (SQLException e) { /* only a hint */ }
            try { if (timeout > 0) statement.setQueryTimeout(timeout); } catch (SQLException e) { /* not every driver can */ }
            if (!statement.execute(sql)) {
                json.append("{\"updated\":").append(Math.max(0, statement.getUpdateCount())).append('}');
                return;
            }
            try (ResultSet rows = statement.getResultSet()) {
                ResultSetMetaData meta = rows.getMetaData();
                int count = meta.getColumnCount();
                json.append("{\"fields\":[");
                for (int i = 1; i <= count; i++) {
                    json.append(i == 1 ? "{" : ",{");
                    pair(json, "name", meta.getColumnLabel(i)); json.append(',');
                    pair(json, "type", meta.getColumnTypeName(i)); json.append('}');
                }
                json.append("],\"data\":[");
                boolean first = true;
                for (int row = 0; rows.next() && (limit == 0 || row < start + limit); row++) {
                    if (row < start) continue;
                    json.append(first ? "[" : ",[");
                    first = false;
                    for (int i = 1; i <= count; i++) {
                        if (i > 1) json.append(',');
                        value(json, rows, i, meta.getColumnType(i));
                    }
                    json.append(']');
                }
                json.append("]}");
            }
        }
    }

    /** Numbers that javascript may not hold go as {"n": text}. */
    static void value(StringBuilder json, ResultSet rows, int i, int type) throws SQLException {
        if (type == Types.BLOB || type == Types.BINARY || type == Types.VARBINARY || type == Types.LONGVARBINARY) {
            byte[] bytes = rows.getBytes(i);
            if (bytes == null) { json.append("null"); return; }
            StringBuilder hex = new StringBuilder("\"0x");
            for (byte b : bytes) hex.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
            json.append(hex).append('"');
            return;
        }
        if (type == Types.BIT || type == Types.BOOLEAN) {
            boolean flag = rows.getBoolean(i);
            json.append(rows.wasNull() ? "null" : String.valueOf(flag));
            return;
        }
        String string = rows.getString(i);
        boolean number = type == Types.TINYINT || type == Types.SMALLINT || type == Types.INTEGER || type == Types.BIGINT || type == Types.DECIMAL
            || type == Types.NUMERIC || type == Types.REAL || type == Types.FLOAT || type == Types.DOUBLE;
        if (number && string != null) json.append("{\"n\":");
        text(json, string);
        if (number && string != null) json.append('}');
    }

    static void tables(StringBuilder json, ResultSet rows, boolean views) throws SQLException {
        json.append("{\"rows\":[");
        boolean first = true;
        try (rows) {
            while (rows.next()) {
                String name = rows.getString("TABLE_NAME"), type = rows.getString("TABLE_TYPE"), comment = rows.getString("REMARKS");
                if (type != null && (type.contains("INDEX") || type.contains("SEQUENCE") || type.contains("SYNONYM") || type.contains("ALIAS"))) continue;
                if ((type != null && type.contains("VIEW")) != views) continue;
                json.append(first ? "{" : ",{");
                first = false;
                pair(json, "name", name); json.append(',');
                pair(json, "comment", comment); json.append('}');
            }
        }
        json.append("]}");
    }

    static List<String> column(ResultSet rows, String name) throws SQLException {
        List<String> values = new ArrayList<>();
        try (rows) { while (rows.next()) values.add(rows.getString(name)); }
        values.removeIf(Objects::isNull);
        return values;
    }

    static void list(StringBuilder json, String key, Collection<String> names) {
        json.append("{\"rows\":[");
        boolean first = true;
        for (String name : names) {
            json.append(first ? "{" : ",{");
            first = false;
            pair(json, key, name);
            json.append('}');
        }
        json.append("]}");
    }

    static String escape(DatabaseMetaData meta, String name) throws SQLException {
        String escape = meta.getSearchStringEscape();
        return escape == null || escape.isEmpty() ? name : name.replace(escape, escape + escape).replace("_", escape + "_").replace("%", escape + "%");
    }

    static void pair(StringBuilder json, String key, String value) {
        text(json, key);
        json.append(':');
        text(json, value);
    }

    static void text(StringBuilder json, String value) {
        if (value == null) { json.append("null"); return; }
        json.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '"' || c == '\\') json.append('\\').append(c);
            else if (c < ' ' || c == '\u2028' || c == '\u2029' || Character.isSurrogate(c)) json.append(String.format("\\u%04x", (int) c));
            else json.append(c);
        }
        json.append('"');
    }
}
