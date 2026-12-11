import type {
  ColumnSnapshot,
  ForeignKeySnapshot,
  IndexSnapshot,
  SchemaComparison,
  SchemaIssue,
  SchemaSnapshot,
  TableSnapshot,
} from "./types";

function sameArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function columnTypeKey(column: ColumnSnapshot): string {
  return [
    column.udtName,
    column.charMaxLength ?? "-",
    column.numericPrecision ?? "-",
    column.numericScale ?? "-",
    column.datetimePrecision ?? "-",
  ].join("|");
}

function uniqueKey(columns: string[]): string {
  return [...columns].sort().join("|");
}

function foreignKeyKey(fk: ForeignKeySnapshot): string {
  return `${fk.columns.join(",")} -> ${fk.referencedTable}(${fk.referencedColumns.join(",")})`;
}

function indexKey(index: IndexSnapshot): string {
  return [
    index.method,
    index.isUnique ? "unique" : "non-unique",
    index.columns.join(","),
    index.predicate ?? "",
  ].join("|");
}

function checkDefinitionSet(table: TableSnapshot): Set<string> {
  return new Set(table.checks.map((check) => check.definition));
}

function compareColumns(
  tableName: string,
  source: TableSnapshot,
  destination: TableSnapshot,
  errors: SchemaIssue[],
  warnings: SchemaIssue[],
): void {
  const sourceColumns = new Map(source.columns.map((column) => [column.name, column]));
  const destinationColumns = new Map(
    destination.columns.map((column) => [column.name, column]),
  );

  for (const [name, column] of sourceColumns) {
    const other = destinationColumns.get(name);
    if (!other) {
      errors.push({
        severity: "error",
        category: "column",
        table: tableName,
        message: `Column "${name}" exists only in the source (${column.dataType}).`,
      });
      continue;
    }
    const sourceType = columnTypeKey(column);
    const destinationType = columnTypeKey(other);
    if (sourceType !== destinationType) {
      errors.push({
        severity: "error",
        category: "column",
        table: tableName,
        message: `Column "${name}" type differs: source ${columnTypeLabel(column)}, destination ${columnTypeLabel(other)}.`,
        source: sourceType,
        destination: destinationType,
      });
    }
    if (column.nullable !== other.nullable) {
      errors.push({
        severity: "error",
        category: "column",
        table: tableName,
        message: `Column "${name}" nullability differs: source ${column.nullable ? "NULL" : "NOT NULL"}, destination ${other.nullable ? "NULL" : "NOT NULL"}.`,
      });
    }
    if (column.identityGeneration !== other.identityGeneration) {
      errors.push({
        severity: "error",
        category: "column",
        table: tableName,
        message: `Column "${name}" identity differs: source ${column.identityGeneration || "none"}, destination ${other.identityGeneration || "none"}.`,
      });
    }
    if (column.isGenerated !== other.isGenerated) {
      errors.push({
        severity: "error",
        category: "column",
        table: tableName,
        message: `Column "${name}" generated-column setting differs.`,
        source: column.generationExpression,
        destination: other.generationExpression,
      });
    } else if (
      column.isGenerated &&
      (column.generationExpression ?? "") !== (other.generationExpression ?? "")
    ) {
      errors.push({
        severity: "error",
        category: "column",
        table: tableName,
        message: `Column "${name}" generation expression differs.`,
        source: column.generationExpression,
        destination: other.generationExpression,
      });
    }
    if ((column.defaultValue ?? "") !== (other.defaultValue ?? "")) {
      warnings.push({
        severity: "warning",
        category: "column",
        table: tableName,
        message: `Column "${name}" default differs: source ${column.defaultValue ?? "none"}, destination ${other.defaultValue ?? "none"}.`,
        source: column.defaultValue,
        destination: other.defaultValue,
      });
    }
  }

  for (const name of destinationColumns.keys()) {
    if (!sourceColumns.has(name)) {
      errors.push({
        severity: "error",
        category: "column",
        table: tableName,
        message: `Column "${name}" exists only in the destination.`,
      });
    }
  }
}

function columnTypeLabel(column: ColumnSnapshot): string {
  if (column.charMaxLength !== null) return `${column.udtName}(${column.charMaxLength})`;
  if (column.numericPrecision !== null && column.numericScale !== null) {
    return `${column.udtName}(${column.numericPrecision},${column.numericScale})`;
  }
  return column.dataType;
}

function compareIndexes(
  tableName: string,
  source: TableSnapshot,
  destination: TableSnapshot,
  errors: SchemaIssue[],
  warnings: SchemaIssue[],
): void {
  const sourceIndexes = new Map(
    source.indexes
      .filter((index) => !index.constraintBacked)
      .map((index) => [indexKey(index), index]),
  );
  const destinationIndexes = new Map(
    destination.indexes
      .filter((index) => !index.constraintBacked)
      .map((index) => [indexKey(index), index]),
  );

  for (const [key, index] of sourceIndexes) {
    if (destinationIndexes.has(key)) continue;
    const issue: SchemaIssue = {
      severity: index.isUnique ? "error" : "warning",
      category: "index",
      table: tableName,
      message: `Index "${index.name}" on (${index.columns.join(", ")}) is missing in the destination.`,
      source: index,
    };
    (index.isUnique ? errors : warnings).push(issue);
  }
  for (const [key, index] of destinationIndexes) {
    if (sourceIndexes.has(key)) continue;
    const issue: SchemaIssue = {
      severity: index.isUnique ? "error" : "warning",
      category: "index",
      table: tableName,
      message: `Destination has an extra index "${index.name}" on (${index.columns.join(", ")}).`,
      destination: index,
    };
    (index.isUnique ? errors : warnings).push(issue);
  }
}

export function compareSchemas(
  source: SchemaSnapshot,
  destination: SchemaSnapshot,
): SchemaComparison {
  const errors: SchemaIssue[] = [];
  const warnings: SchemaIssue[] = [];
  const sourceTables = new Map(source.tables.map((table) => [table.name, table]));
  const destinationTables = new Map(
    destination.tables.map((table) => [table.name, table]),
  );

  for (const name of sourceTables.keys()) {
    if (!destinationTables.has(name)) {
      errors.push({
        severity: "error",
        category: "table",
        table: name,
        message: `Table "${name}" exists only in the source.`,
      });
    }
  }
  for (const name of destinationTables.keys()) {
    if (!sourceTables.has(name)) {
      errors.push({
        severity: "error",
        category: "table",
        table: name,
        message: `Table "${name}" exists only in the destination.`,
      });
    }
  }

  let matchedTables = 0;

  for (const [name, srcTable] of sourceTables) {
    const dstTable = destinationTables.get(name);
    if (!dstTable) continue;

    const errorsBefore = errors.length;

    compareColumns(name, srcTable, dstTable, errors, warnings);

    if (!sameArray(srcTable.primaryKey, dstTable.primaryKey)) {
      errors.push({
        severity: "error",
        category: "primary-key",
        table: name,
        message: `Primary key differs: source (${srcTable.primaryKey.join(", ")}), destination (${dstTable.primaryKey.join(", ")}).`,
        source: srcTable.primaryKey,
        destination: dstTable.primaryKey,
      });
    }

    const sourceUniques = new Set(
      srcTable.uniqueConstraints.map((constraint) => uniqueKey(constraint.columns)),
    );
    const destinationUniques = new Set(
      dstTable.uniqueConstraints.map((constraint) => uniqueKey(constraint.columns)),
    );
    for (const key of sourceUniques) {
      if (!destinationUniques.has(key)) {
        errors.push({
          severity: "error",
          category: "unique",
          table: name,
          message: `Unique constraint on (${key.split("|").join(", ")}) is missing in the destination.`,
        });
      }
    }
    for (const key of destinationUniques) {
      if (!sourceUniques.has(key)) {
        errors.push({
          severity: "error",
          category: "unique",
          table: name,
          message: `Destination has an extra unique constraint on (${key.split("|").join(", ")}).`,
        });
      }
    }

    const sourceFks = new Map(
      srcTable.foreignKeys.map((fk) => [foreignKeyKey(fk), fk]),
    );
    const destinationFks = new Map(
      dstTable.foreignKeys.map((fk) => [foreignKeyKey(fk), fk]),
    );
    for (const [key, fk] of sourceFks) {
      const other = destinationFks.get(key);
      if (!other) {
        errors.push({
          severity: "error",
          category: "foreign-key",
          table: name,
          message: `Foreign key "${fk.name}" (${fk.columns.join(", ")} -> ${fk.referencedTable}) is missing in the destination.`,
        });
        continue;
      }
      if (
        fk.onUpdate !== other.onUpdate ||
        fk.onDelete !== other.onDelete ||
        fk.deferrable !== other.deferrable
      ) {
        errors.push({
          severity: "error",
          category: "foreign-key",
          table: name,
          message: `Foreign key "${fk.name}" actions differ: source ON UPDATE ${fk.onUpdate} / ON DELETE ${fk.onDelete}, destination ON UPDATE ${other.onUpdate} / ON DELETE ${other.onDelete}.`,
        });
      }
      if (fk.referencedSchema !== source.schema) {
        warnings.push({
          severity: "warning",
          category: "foreign-key",
          table: name,
          message: `Foreign key "${fk.name}" references ${fk.referencedSchema}.${fk.referencedTable}, which is outside the migration schema. Make sure its data exists in the destination.`,
        });
      }
    }
    for (const key of destinationFks.keys()) {
      if (!sourceFks.has(key)) {
        errors.push({
          severity: "error",
          category: "foreign-key",
          table: name,
          message: `Destination has an extra foreign key (${key}).`,
        });
      }
    }

    compareIndexes(name, srcTable, dstTable, errors, warnings);

    const sourceChecks = checkDefinitionSet(srcTable);
    const destinationChecks = checkDefinitionSet(dstTable);
    for (const definition of sourceChecks) {
      if (!destinationChecks.has(definition)) {
        errors.push({
          severity: "error",
          category: "check",
          table: name,
          message: `Check constraint is missing in the destination: ${definition}.`,
        });
      }
    }
    for (const definition of destinationChecks) {
      if (!sourceChecks.has(definition)) {
        errors.push({
          severity: "error",
          category: "check",
          table: name,
          message: `Destination has an extra check constraint: ${definition}.`,
        });
      }
    }

    const sourceTriggerDefinitions = new Set(
      srcTable.triggers.map((trigger) => trigger.definition),
    );
    const destinationTriggerDefinitions = new Set(
      dstTable.triggers.map((trigger) => trigger.definition),
    );
    if (
      srcTable.triggers.length !== dstTable.triggers.length ||
      sourceTriggerDefinitions.size !== destinationTriggerDefinitions.size ||
      [...sourceTriggerDefinitions].some((definition) => !destinationTriggerDefinitions.has(definition))
    ) {
      warnings.push({
        severity: "warning",
        category: "trigger",
        table: name,
        message: `Trigger definitions differ: source ${srcTable.triggers.length}, destination ${dstTable.triggers.length}. Triggers are disabled during the copy and re-enabled afterwards.`,
        source: srcTable.triggers.map((trigger) => trigger.name),
        destination: dstTable.triggers.map((trigger) => trigger.name),
      });
    }

    if (errors.length === errorsBefore) matchedTables++;
  }

  const sourceEnums = new Map(
    source.enums.map((enumDef) => [enumDef.name, enumDef.labels]),
  );
  const destinationEnums = new Map(
    destination.enums.map((enumDef) => [enumDef.name, enumDef.labels]),
  );
  for (const [name, labels] of sourceEnums) {
    const other = destinationEnums.get(name);
    if (!other) {
      errors.push({
        severity: "error",
        category: "enum",
        message: `Enum type "${name}" exists only in the source.`,
      });
      continue;
    }
    if (!sameArray(labels, other)) {
      errors.push({
        severity: "error",
        category: "enum",
        message: `Enum type "${name}" labels differ: source (${labels.join(", ")}), destination (${other.join(", ")}).`,
        source: labels,
        destination: other,
      });
    }
  }
  for (const name of destinationEnums.keys()) {
    if (!sourceEnums.has(name)) {
      errors.push({
        severity: "error",
        category: "enum",
        message: `Enum type "${name}" exists only in the destination.`,
      });
    }
  }

  const sequenceKey = (sequence: {
    dataType: string;
    startValue: string;
    incrementBy: string;
    minValue: string;
    maxValue: string;
    cycle: string;
  }) =>
    [
      sequence.dataType,
      sequence.startValue,
      sequence.incrementBy,
      sequence.minValue,
      sequence.maxValue,
      sequence.cycle,
    ].join("|");

  const sourceSequences = new Map(
    source.sequences.map((sequence) => [sequence.name, sequence]),
  );
  const destinationSequences = new Map(
    destination.sequences.map((sequence) => [sequence.name, sequence]),
  );
  for (const [name, sequence] of sourceSequences) {
    const other = destinationSequences.get(name);
    if (!other) {
      warnings.push({
        severity: "warning",
        category: "sequence",
        message: `Sequence "${name}" exists only in the source.`,
      });
      continue;
    }
    if (sequenceKey(sequence) !== sequenceKey(other)) {
      warnings.push({
        severity: "warning",
        category: "sequence",
        message: `Sequence "${name}" definition differs (type/start/increment/min/max/cycle). Its current value is still synchronized after the copy.`,
        source: sequence,
        destination: other,
      });
    }
  }
  for (const name of destinationSequences.keys()) {
    if (!sourceSequences.has(name)) {
      warnings.push({
        severity: "warning",
        category: "sequence",
        message: `Sequence "${name}" exists only in the destination.`,
      });
    }
  }

  errors.sort(
    (a, b) =>
      (a.table ?? "").localeCompare(b.table ?? "") || a.category.localeCompare(b.category),
  );
  warnings.sort(
    (a, b) =>
      (a.table ?? "").localeCompare(b.table ?? "") || a.category.localeCompare(b.category),
  );

  return {
    match: errors.length === 0,
    blockingIssues: errors,
    warnings,
    tableOrder: source.tableOrder,
    summary: {
      tables: {
        source: source.tables.length,
        destination: destination.tables.length,
        matched: matchedTables,
      },
      columns: {
        source: source.totalColumns,
        destination: destination.totalColumns,
      },
      indexes: {
        source: source.totalIndexes,
        destination: destination.totalIndexes,
      },
      enums: { source: source.enums.length, destination: destination.enums.length },
      sequences: {
        source: source.sequences.length,
        destination: destination.sequences.length,
      },
      rows: { source: source.totalRows, destination: destination.totalRows },
    },
  };
}
