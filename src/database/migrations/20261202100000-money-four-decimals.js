"use strict";

// Montos con 4 decimales por empresa (pedido del usuario, 02-dic: "que a las
// empresas les podamos dejar ingresar y trabajar a 4 decimales, que sea algo
// que se le habilite a la empresa"; alcance elegido: TODO el dinero). Cada
// columna de dinero pasa de 2 a 4 decimales conservando sus cifras enteras
// (DECIMAL(10,2) → DECIMAL(12,4)). Ampliar no cambia ningún valor guardado: una
// empresa sin la funcionalidad sigue escribiendo y redondeando a 2 decimales
// (lo controla el backend con la funcionalidad "four_decimals").
//
// No entra loan.interest_rate: es un porcentaje, no dinero.
// Funciona igual en MySQL 8 (desarrollo) y MariaDB 11 (producción): la
// definición de cada columna (nulo, valor por defecto) se lee de
// information_schema y se repite tal cual.
const MONEY_COLUMNS = {
  cash_adjustment_entry: ["amount"],
  cash_ledger_opening: ["amount", "history_amount"],
  cash_movement: ["amount"],
  cash_period: ["opening_total", "income_total", "expense_total", "adjustment_total", "closing_total"],
  cash_period_balance: ["opening", "income", "expense", "transfers", "adjustments", "closing"],
  cash_transfer: ["amount"],
  customization_technique: ["price_unit", "price_hundred", "price_half_thousand", "price_thousand"],
  employee_debt: ["amount", "paid_amount"],
  employee_debt_payment: ["amount"],
  employee_debt_payment_allocation: ["amount"],
  invoice: ["total"],
  loan: ["principal", "interest_amount", "total_due"],
  loan_payment: ["amount", "principal_part", "interest_part"],
  product: ["price_unit", "price_hundred", "price_half_thousand", "price_thousand"],
  purchase_order_item_purchase: ["amount"],
  quotation: ["subtotal", "total", "total_paid"],
  quotation_expense: ["amount"],
  quotation_item: ["unit_price", "discount_value", "list_unit_price", "subtotal"],
  quotation_payment: ["amount"],
};

const FROM_SCALE = 2;
const TO_SCALE = 4;

const describeColumns = async (queryInterface, table, columns) => {
  const [rows] = await queryInterface.sequelize.query(
    `SELECT COLUMN_NAME AS name, NUMERIC_PRECISION AS numericPrecision, NUMERIC_SCALE AS numericScale,
            IS_NULLABLE AS nullable, COLUMN_DEFAULT AS columnDefault
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME IN (?) AND DATA_TYPE = 'decimal'`,
    { replacements: [table, columns] }
  );
  return rows;
};

// MySQL devuelve NULL (sin default) y MariaDB el texto 'NULL'; un número puede
// venir entre comillas en MariaDB ('0.00').
const defaultClause = (columnDefault) => {
  if (columnDefault === null || columnDefault === undefined) return "";
  const raw = String(columnDefault).trim().replace(/^'(.*)'$/, "$1");
  if (raw.toUpperCase() === "NULL") return "";
  if (!/^-?\d+(\.\d+)?$/.test(raw)) throw new Error(`Valor por defecto inesperado: ${columnDefault}`);
  return ` DEFAULT ${raw}`;
};

// Un solo ALTER por tabla (una sola reconstrucción de la tabla).
const alterScale = async (queryInterface, table, columns, fromScale, toScale, transformValues) => {
  const described = await describeColumns(queryInterface, table, columns);
  const pending = described.filter((column) => Number(column.numericScale) === fromScale);
  if (pending.length === 0) return;

  if (transformValues) {
    const assignments = pending.map((column) => `\`${column.name}\` = ROUND(\`${column.name}\`, ${toScale})`).join(", ");
    await queryInterface.sequelize.query(`UPDATE \`${table}\` SET ${assignments}`);
  }

  const modifications = pending.map((column) => {
    const precision = Number(column.numericPrecision) + (toScale - fromScale);
    const nullability = column.nullable === "YES" ? "NULL" : "NOT NULL";
    return `MODIFY COLUMN \`${column.name}\` DECIMAL(${precision}, ${toScale}) ${nullability}${defaultClause(column.columnDefault)}`;
  });
  await queryInterface.sequelize.query(`ALTER TABLE \`${table}\` ${modifications.join(", ")}`);
};

module.exports = {
  async up(queryInterface) {
    for (const [table, columns] of Object.entries(MONEY_COLUMNS)) {
      await alterScale(queryInterface, table, columns, FROM_SCALE, TO_SCALE, false);
    }
  },

  // Volver atrás redondea lo guardado a 2 decimales (se pierde el 3.º y 4.º
  // decimal de las empresas que los usaron).
  async down(queryInterface) {
    for (const [table, columns] of Object.entries(MONEY_COLUMNS)) {
      await alterScale(queryInterface, table, columns, TO_SCALE, FROM_SCALE, true);
    }
  },
};
